import { describe, expect, it } from "vitest";
import { buildProjectReport, createPdfExporter, fitOnA4, isWritable, renderSvgFor } from "@/lib/export";
import { SAMPLES } from "@/lib/samples";
import { createVisualisation } from "@/lib/visualisation/factory";
import type { VisualisationIR } from "@/types/visualisation";

type Sharp = (b: Buffer) => { png(): { toBuffer(): Promise<Buffer> } };
const rasterise = async (svg: string) => {
  const sharp = (await import("sharp")).default as unknown as Sharp;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
};
const raw = async (b: Blob) => new TextDecoder("latin1").decode(await b.arrayBuffer());
const pageCount = (s: string) => (s.match(/\/Type\s*\/Page\b/g) ?? []).length;
const boxes = (s: string) => [...s.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
const sample = (id: "launch" | "sales") => SAMPLES.find((s) => s.id === id)!.build();
const NOW = new Date("2027-02-03T10:00:00Z");

describe("PDF of a single visualisation", () => {
  const exporter = createPdfExporter(renderSvgFor, rasterise);

  it("is offered for every kind that can be drawn, and not for an empty one", () => {
    for (const v of [...sample("launch").visualisations, ...sample("sales").visualisations]) expect(exporter.supports!(v), v.title).toBe(true);
    expect(exporter.supports!(createVisualisation({ title: "x", type: "chart" }))).toBe(false);
  });

  it("a diagram becomes one A4 page, the right way up for its shape", async () => {
    const out = await exporter.run(sample("launch").visualisations[0]!); // flowchart
    const text = await raw(out.blob);
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(pageCount(text)).toBe(1);
    const [[w, h]] = boxes(text) as [readonly [number, number]];
    const sorted = [Math.round(w), Math.round(h)].sort((a, b) => a - b);
    expect(sorted).toEqual([595, 842]);
    expect(out.filename).toBe("launch-process.pdf");
    expect(text).toContain("/Title (Launch process)");
  });

  it("a wide picture goes on a landscape page and a tall one on a portrait page", async () => {
    expect(fitOnA4(900, 400)!.landscape).toBe(true);
    expect(fitOnA4(400, 900)!.landscape).toBe(false);
  });

  it("a very tall picture gets one tall page instead of being shrunk until it cannot be read", async () => {
    expect(fitOnA4(600, 6000)).toBeUndefined();
    const table = sample("sales").visualisations.find((v) => v.type === "table")!;
    const out = await exporter.run(table);
    const text = await raw(out.blob);
    expect(pageCount(text)).toBe(1);
    const [[w, h]] = boxes(text) as [readonly [number, number]];
    expect(Math.round(w)).toBe(595);
    expect(h).toBeGreaterThan(842 * 0.6);
  });

  it("small diagrams are not blown up to fill the page", () => {
    const fit = fitOnA4(200, 120)!;
    expect(fit.scale).toBeLessThanOrEqual(1.5);
    expect(fit.w).toBeLessThan(fit.pageW - 72);
  });

  it("a dashboard is still one page as wide as A4 landscape", async () => {
    const dash = sample("sales").visualisations.find((v) => v.type === "dashboard")!;
    const text = await raw((await exporter.run(dash)).blob);
    expect(pageCount(text)).toBe(1);
    expect(boxes(text)[0]![0]).toBeCloseTo(842, 0);
  });
});

describe("project report", () => {
  const build = (visualisations: VisualisationIR[], extra: Partial<Parameters<typeof buildProjectReport>[1]> = {}, name = "Example: Product launch", description = "Made up.") =>
    buildProjectReport({ name, description, visualisations }, { render: renderSvgFor, rasterise, now: NOW, ...extra });

  it("has a cover and one page per visualisation, with numbered pages", async () => {
    const vs = sample("launch").visualisations;
    const text = await raw(await build(vs));
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(pageCount(text)).toBe(1 + vs.length);
    expect(text).toContain("/Title (Example: Product launch: report)");
  });

  it("covers every kind, including data pages", async () => {
    const vs = sample("sales").visualisations;
    expect(pageCount(await raw(await build(vs, {}, "Example: Sales review")))).toBe(1 + vs.length);
  });

  it("an empty visualisation is listed on the cover and given no page", async () => {
    const vs = [...sample("launch").visualisations.slice(0, 2), createVisualisation({ title: "Empty chart", type: "chart" })];
    expect(pageCount(await raw(await build(vs)))).toBe(1 + 2);
  });

  it("an empty project still produces a valid one-page report", async () => {
    const text = await raw(await build([]));
    expect(pageCount(text)).toBe(1);
  });

  it("reports progress once per drawn page, in order", async () => {
    const calls: [number, number][] = [];
    const vs = sample("launch").visualisations;
    await build(vs, { onProgress: (d, t) => calls.push([d, t]) });
    expect(calls[0]).toEqual([0, vs.length]);
    expect(calls.at(-1)).toEqual([vs.length, vs.length]);
    expect(calls).toHaveLength(vs.length + 1);
  });

  it("can be cancelled between pages", async () => {
    const ctl = new AbortController();
    const vs = sample("launch").visualisations;
    await expect(build(vs, { signal: ctl.signal, onProgress: (d) => d === 1 && ctl.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("text the PDF font cannot write is drawn as a picture, not garbled", async () => {
    expect(isWritable("Café — “quoted” €5 …")).toBe(true);
    expect(isWritable("売上レポート")).toBe(false);
    expect(isWritable("Launch 🚀")).toBe(false);
    const v = { ...sample("launch").visualisations[0]!, title: "売上レポート 🚀", description: "説明です" };
    const text = await raw(await build([v], {}, "日本語のプロジェクト", "テスト"));
    expect(pageCount(text)).toBe(2);
    expect(text).not.toContain("売上");
  });

  it("long titles and descriptions do not break the layout", async () => {
    const v = { ...sample("launch").visualisations[0]!, title: "A very long title ".repeat(20), description: "Words and more words. ".repeat(80) };
    expect(pageCount(await raw(await build([v], {}, "Long ".repeat(60), "Desc ".repeat(300))))).toBe(2);
  });

  it("a long contents list does not run off the cover", async () => {
    const one = sample("launch").visualisations[0]!;
    const many = Array.from({ length: 60 }, (_, i) => ({ ...one, id: `id${i}`, title: `Item ${i + 1}` }));
    const text = await raw(await build(many.slice(0, 6).concat(many.slice(6).map((m) => ({ ...m, nodes: [] as never[] })).map((m) => ({ ...m, type: "chart" as const, data: { datasets: [] } })))));
    expect(pageCount(text)).toBe(1 + 6);
  });
});
