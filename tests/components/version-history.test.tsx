import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VersionHistoryDrawer } from "@/features/version-history/version-history-drawer";
import { StorageProvider } from "@/hooks/use-storage";
import { createTestStorage, sampleDoc } from "../helpers";

afterEach(() => vi.useRealTimers());

async function open() {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-01T09:00:00Z") });
  const storage = createTestStorage();
  const project = await storage.projects.create({ name: "P" });
  const rec = await storage.visualisations.create(project.id, sampleDoc("First draft"));
  vi.setSystemTime(Date.now() + 10 * 60_000);
  const second = await storage.visualisations.save(rec.id, { ...rec.document, title: "Second draft" }, { expectedRevision: rec.revision });
  vi.setSystemTime(Date.now() + 10 * 60_000);
  await storage.visualisations.save(rec.id, { ...second.document, title: "Third draft" }, { expectedRevision: second.revision });
  const onRestore = vi.fn();
  const saveNow = vi.fn(async () => undefined);
  render(
    <StorageProvider storage={storage}>
      <VersionHistoryDrawer open onOpenChange={() => undefined} visualisationId={rec.id} saveNow={saveNow} onRestore={onRestore} />
    </StorageProvider>,
  );
  return { storage, id: rec.id, onRestore, saveNow, dialog: await screen.findByRole("dialog", { name: "Version history" }) };
}

describe("Version history drawer", () => {
  it("lists earlier versions newest first and says where they live", async () => {
    const { dialog } = await open();
    const list = await within(dialog).findByRole("list", { name: "Versions, newest first" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Second draft");
    expect(items[0]).toHaveTextContent("Newest");
    expect(items[1]).toHaveTextContent("First draft");
    expect(dialog).toHaveTextContent(/kept in this browser only/);
    expect(dialog).toHaveTextContent(/not part of a backup/);
  });

  it("saves pending changes before it lists", async () => {
    const { saveNow, dialog } = await open();
    await within(dialog).findByRole("list", { name: "Versions, newest first" });
    expect(saveNow).toHaveBeenCalled();
  });

  it("restoring asks first, keeps the current state, and hands the old document back", async () => {
    const { dialog, onRestore, storage, id } = await open();
    await within(dialog).findByRole("list", { name: "Versions, newest first" });
    const [restoreFirst] = within(dialog).getAllByRole("button", { name: /^Restore the version from/ });
    await userEvent.click(restoreFirst!);
    expect(onRestore).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/Your current one is kept first/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(onRestore).toHaveBeenCalledTimes(1));
    expect(onRestore.mock.calls[0]![0].title).toBe("Second draft");
    const kept = await storage.versions.list(id);
    expect(kept.some((v) => v.reason === "before-restore" && v.title === "Third draft")).toBe(true);
  });

  it("cancelling a restore changes nothing", async () => {
    const { dialog, onRestore } = await open();
    await within(dialog).findByRole("list", { name: "Versions, newest first" });
    await userEvent.click(within(dialog).getAllByRole("button", { name: /^Restore the version from/ })[0]!);
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onRestore).not.toHaveBeenCalled();
    expect(within(dialog).queryByText(/Your current one is kept first/)).toBeNull();
  });

  it("keeps a version on demand", async () => {
    const { dialog, storage, id } = await open();
    await within(dialog).findByRole("list", { name: "Versions, newest first" });
    await userEvent.click(within(dialog).getByRole("button", { name: /Keep a version now/ }));
    await waitFor(async () => expect((await storage.versions.list(id)).some((v) => v.reason === "manual" && v.title === "Third draft")).toBe(true));
  });

  it("says so when there is nothing yet", async () => {
    const storage = createTestStorage();
    const project = await storage.projects.create({ name: "P" });
    const rec = await storage.visualisations.create(project.id, sampleDoc("New"));
    render(
      <StorageProvider storage={storage}>
        <VersionHistoryDrawer open onOpenChange={() => undefined} visualisationId={rec.id} saveNow={async () => undefined} onRestore={() => undefined} />
      </StorageProvider>,
    );
    expect(await screen.findByText(/No earlier versions yet/)).toBeInTheDocument();
  });
});
