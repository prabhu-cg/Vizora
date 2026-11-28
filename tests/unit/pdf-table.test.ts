import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDataset } from "@/lib/data/doc-ops";
import { buildDataset, readText } from "@/lib/data";
import { buildProjectReport, createPdfExporter, renderSvgFor } from "@/lib/export";
import { TABLE_PDF_MAX_ROWS, planTable } from "@/lib/export/table-pdf";
import { SAMPLES } from "@/lib/samples";
import { defaultTableConfig, withTable } from "@/lib/tables";
import { createVisualisation } from "@/lib/visualisation/factory";
import type { VisualisationIR } from "@/types/visualisation";

type Sharp = (b: Buffer) => { png(): { toBuffer(): Promise<Buffer> } };
const rasterise = async (svg: string) => {
  const sharp = (await import("sharp")).default as unknown as Sharp;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
};
const exporter = createPdfExporter(renderSvgFor, rasterise);
const raw = async (b: Blob) => new TextDecoder("latin1").decode(await b.arrayBuffer());
const pageCount = (s: string) => (s.match(/\/Type\s*\/Page\b/g) ?? []).length;

const tableOf = (csv: string, title = "T", patch?: (d: VisualisationIR) => VisualisationIR): VisualisationIR => {
  const ds = buildDataset(readText(csv), { name: "Data" }, () => "d").dataset;
  const doc = addDataset(createVisualisation({ title, type: "table" }), ds);
  return patch ? patch(doc) : doc;
};
const rowsCsv = (n: number) => ["Name,Region,Amount", ...Array.from({ length: n }, (_, i) => `Person ${i + 1},${["North", "South"][i % 2]},${(i + 1) * 100}`)].join("\n");

/** jsPDF puts its methods on each instance, so the library is wrapped to record what is drawn. */
const drawn = vi.hoisted(() => ({ text: [] as string[], images: 0 }));
vi.mock("jspdf", async (orig) => {
  const mod = await orig<typeof import("jspdf")>();
  class Recording extends mod.jsPDF {
    constructor(...args: ConstructorParameters<typeof mod.jsPDF>) {
      super(...args);
      const text = this.text.bind(this);
      this.text = ((t: unknown, ...rest: unknown[]) => {
        if (Array.isArray(t)) drawn.text.push(...t.map(String)); else drawn.text.push(String(t));
        return (text as (...a: unknown[]) => unknown)(t, ...rest);
      }) as never;
      const addImage = this.addImage.bind(this);
      this.addImage = ((...a: unknown[]) => { drawn.images++; return (addImage as (...x: unknown[]) => unknown)(...a); }) as never;
    }
  }
  return { ...mod, jsPDF: Recording };
});
beforeEach(() => { drawn.text.length = 0; drawn.images = 0; });
const spies = () => ({ text: drawn.text, get img() { return { calls: drawn.images }; }, restore: () => undefined });
let active: ReturnType<typeof spies> | undefined;
afterEach(() => { active = undefined; });

describe("a table as a PDF", () => {
  it("is real text, with every row, and no picture", async () => {
    active = spies();
    const out = await exporter.run(tableOf(rowsCsv(120), "People"));
    const text = await raw(out.blob);
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(out.filename).toBe("people.pdf");
    for (const want of ["People", "Name", "Region", "Amount", "Person 1", "Person 60", "Person 120", "12,000"]) expect(active.text, want).toContain(want);
    expect(active.img.calls).toBe(0);
    expect(pageCount(text)).toBeGreaterThan(2);
  });

  it("repeats the header on each page and numbers the rows 1 to N", async () => {
    active = spies();
    const out = await exporter.run(tableOf(rowsCsv(120)));
    const pages = pageCount(await raw(out.blob));
    expect(active.text.filter((t) => t === "Region").length).toBe(pages); // one header per page
    for (const n of ["1", "60", "120"]) expect(active.text).toContain(n);
    expect(active.text.filter((t) => /^Page \d+ of \d+$/.test(t))).toHaveLength(pages);
    expect(active.text).toContain(`Page ${pages} of ${pages}`);
  });

  it("follows the table's filters, sort and number formats", async () => {
    active = spies();
    const doc = tableOf(rowsCsv(40), "Sorted", (d) => {
      const id = d.data.datasets[0]!.id;
      const amount = d.data.datasets[0]!.columns[2]!.key;
      const region = d.data.datasets[0]!.columns[1]!.key;
      return withTable(d, { ...defaultTableConfig(), datasetId: id, sort: { key: amount, dir: "desc" }, filters: [{ column: region, op: "eq", value: "North" }], numberFormats: { [amount]: { kind: "currency", currency: "USD", decimals: 0 } } });
    });
    await exporter.run(doc);
    expect(active.text).toContain("$3,900"); // Person 39 is North and the largest
    expect(active.text).not.toContain("Person 40"); // South, filtered out
    expect(active.text.indexOf("$3,900")).toBeLessThan(active.text.indexOf("$100"));
  });

  it("a table too wide for a page continues in column groups, repeating the first column", async () => {
    active = spies();
    const wideCsv = [Array.from({ length: 24 }, (_, i) => (i === 0 ? "Name" : `Measure number ${i}`)).join(","), ...Array.from({ length: 5 }, (_, r) => Array.from({ length: 24 }, (_, c) => (c === 0 ? `Row ${r + 1}` : String(r * 1000 + c * 7))).join(","))].join("\n");
    const plan = await planTable(tableOf(wideCsv));
    expect(plan.landscape).toBe(true);
    expect(plan.groups.length).toBeGreaterThan(1);
    expect(plan.groups.every((g) => g[0]!.label === "Name")).toBe(true);
    const covered = new Set(plan.groups.flat().map((c) => c.label));
    expect(covered.size).toBe(24); // every column appears somewhere
    await exporter.run(tableOf(wideCsv));
    expect(active.text.filter((t) => t === "Row 1").length).toBe(plan.groups.length);
    expect(active.text.some((t) => /columns are split across pages/.test(t))).toBe(true);
    expect(active.text.some((t) => /^T \(columns 2 of \d+\)$/.test(t))).toBe(true); // a new group of columns is not "continued"
  });

  it("a narrow table is portrait and a medium one landscape", async () => {
    expect((await planTable(tableOf(rowsCsv(3)))).landscape).toBe(false);
    const medium = ["A".repeat(30), "B".repeat(30), "C".repeat(30), "D".repeat(30), "E".repeat(30)].join(",") + "\n" + ["x".repeat(30), "y".repeat(30), "z".repeat(30), "w".repeat(30), "v".repeat(30)].join(",");
    expect((await planTable(tableOf(medium))).landscape).toBe(true);
  });

  it("past the row limit it says how many rows it left out", async () => {
    active = spies();
    const big = tableOf(rowsCsv(TABLE_PDF_MAX_ROWS + 250));
    const plan = await planTable(big);
    expect(plan.rows).toHaveLength(TABLE_PDF_MAX_ROWS);
    expect(plan.omittedRows).toBe(250);
  }, 60000);

  it("text the PDF font cannot write becomes a picture of that cell only", async () => {
    active = spies();
    await exporter.run(tableOf("Name,City\nAda,東京\nBo,Paris"));
    expect(active.img.calls).toBe(1);
    expect(active.text).toContain("Paris");
    expect(active.text).toContain("Ada");
  });

  it("an empty table cannot be exported", async () => {
    expect(exporter.supports!(createVisualisation({ title: "x", type: "table" }))).toBe(false);
  });
});

describe("a table inside a project report", () => {
  const sales = SAMPLES.find((s) => s.id === "sales")!.build();

  it("its text is real, all 72 rows are there, and the contents give the right page numbers", async () => {
    active = spies();
    const after = SAMPLES.find((s) => s.id === "launch")!.build().visualisations[0]!;
    const table = sales.visualisations.find((v) => v.type === "table")!;
    const blob = await buildProjectReport({ name: "Mixed", description: "", visualisations: [table, after] }, { render: renderSvgFor, rasterise, now: new Date("2027-01-01T00:00:00Z") });
    const pages = pageCount(await raw(blob));
    const tablePages = pages - 1 /* cover */ - 1 /* the diagram after it */;
    expect(tablePages).toBeGreaterThanOrEqual(2);
    expect(active.text).toContain("Sales table");
    expect(active.text.filter((t) => /^\d+$/.test(t) && Number(t) <= 72).length).toBeGreaterThanOrEqual(72);
    // The diagram after the table starts after all of the table's pages.
    expect(active.text).toContain(String(1 + tablePages + 1));
    expect(active.text.some((t) => /Sales table \(continued\)/.test(t))).toBe(true);
  });
});
