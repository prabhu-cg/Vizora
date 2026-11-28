import { afterEach, describe, expect, it, vi } from "vitest";
import { ConflictError, MAX_VERSIONS, VERSION_GAP_MS } from "@/lib/storage";
import { createTestStorage, sampleDoc } from "../helpers";

afterEach(() => vi.useRealTimers());

/** Only Date is faked, so IndexedDB (which relies on timers) keeps working. */
const clock = () => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-01T09:00:00Z") });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

async function setup() {
  clock();
  const s = createTestStorage();
  const p = await s.projects.create({ name: "P" });
  const rec = await s.visualisations.create(p.id, sampleDoc("v1"));
  let revision = rec.revision;
  const edit = async (title: string) => {
    const cur = (await s.visualisations.get(rec.id))!;
    const out = await s.visualisations.save(rec.id, { ...cur.document, title }, { expectedRevision: revision });
    revision = out.revision;
    return out;
  };
  return { s, p, id: rec.id, edit, getRevision: () => revision };
}

describe("version history", () => {
  it("a new visualisation has no versions, and the first save keeps the state it replaced", async () => {
    const { s, id, edit } = await setup();
    expect(await s.versions.list(id)).toEqual([]);
    later(60_000);
    await edit("v2");
    const list = await s.versions.list(id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "v1", reason: "auto", visualisationId: id });
  });

  it("saves within five minutes do not add versions; a save after the gap does", async () => {
    const { s, id, edit } = await setup();
    later(60_000); await edit("v2");
    later(60_000); await edit("v3");
    later(60_000); await edit("v4");
    expect(await s.versions.list(id)).toHaveLength(1);
    later(VERSION_GAP_MS + 1000); await edit("v5");
    const list = await s.versions.list(id);
    expect(list).toHaveLength(2);
    // The newest version is what the document looked like just before this save.
    expect(list[0]!.title).toBe("v4");
    expect(list[1]!.title).toBe("v1");
  });

  it("get returns the stored document, validated", async () => {
    const { s, id, edit } = await setup();
    later(60_000); await edit("v2");
    const [meta] = await s.versions.list(id);
    const got = await s.versions.get(meta!.id);
    expect(got?.document.title).toBe("v1");
    expect(got?.meta.id).toBe(meta!.id);
    expect(await s.versions.get("missing")).toBeUndefined();
  });

  it("keeps only the newest versions", async () => {
    const { s, id, edit } = await setup();
    for (let i = 0; i < MAX_VERSIONS + 6; i++) {
      later(VERSION_GAP_MS + 1000);
      await edit(`edit ${i}`);
    }
    const list = await s.versions.list(id);
    expect(list).toHaveLength(MAX_VERSIONS);
    expect(list[0]!.title).toBe(`edit ${MAX_VERSIONS + 4}`);
  });

  it("snapshot keeps the current state on demand, even within five minutes", async () => {
    const { s, id, edit } = await setup();
    later(60_000); await edit("v2");
    later(1000);
    const meta = await s.versions.snapshot(id, "manual");
    expect(meta).toMatchObject({ title: "v2", reason: "manual" });
    expect(await s.versions.list(id)).toHaveLength(2);
    // Asking again with nothing changed does not duplicate it.
    await s.versions.snapshot(id, "manual");
    expect(await s.versions.list(id)).toHaveLength(2);
  });

  it("overriding a conflict keeps the state that was overwritten", async () => {
    const { s, id, edit, getRevision } = await setup();
    later(60_000); await edit("theirs");
    const cur = (await s.visualisations.get(id))!;
    await expect(s.visualisations.save(id, { ...cur.document, title: "mine" }, { expectedRevision: getRevision() - 1 })).rejects.toBeInstanceOf(ConflictError);
    later(1000);
    await s.visualisations.save(id, { ...cur.document, title: "mine" }, { expectedRevision: 0, overwrite: true });
    const titles = (await s.versions.list(id)).map((v) => v.title);
    expect(titles).toContain("theirs");
  });

  it("deleting a version, a visualisation or a project removes its versions", async () => {
    const { s, p, id, edit } = await setup();
    later(60_000); await edit("v2");
    later(VERSION_GAP_MS + 1000); await edit("v3");
    const [first] = await s.versions.list(id);
    await s.versions.delete(first!.id);
    expect(await s.versions.list(id)).toHaveLength(1);
    await s.visualisations.delete(id);
    expect(await s.versions.list(id)).toEqual([]);

    const other = await s.visualisations.create(p.id, sampleDoc("o1"));
    later(60_000);
    await s.visualisations.save(other.id, { ...other.document, title: "o2" }, { expectedRevision: other.revision });
    expect(await s.versions.list(other.id)).toHaveLength(1);
    await s.projects.delete(p.id);
    expect(await s.versions.list(other.id)).toEqual([]);
  });

  it("clearing all data clears versions, and stats count them", async () => {
    const { s, id, edit } = await setup();
    later(60_000); await edit("v2");
    const stats = await s.data.stats();
    expect(stats.versions).toBe(1);
    expect(stats.versionBytes).toBeGreaterThan(0);
    await s.data.clearAll();
    expect(await s.versions.list(id)).toEqual([]);
    expect((await s.data.stats()).versions).toBe(0);
  });

  it("versions are not part of a backup", async () => {
    const { s, edit } = await setup();
    later(60_000); await edit("v2");
    expect(JSON.stringify(await s.backup.export())).not.toContain('"v1"');
  });
});
