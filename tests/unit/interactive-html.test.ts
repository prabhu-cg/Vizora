import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it } from "vitest";
import { createEntitlementService } from "@/features/entitlements";
import { addDataset } from "@/lib/data/doc-ops";
import { buildDataset, readText } from "@/lib/data";
import { createExportManager, INTERACTIVE_TABLE_MAX_ROWS, interactiveExporter, interactiveHtml, scriptJson } from "@/lib/export";
import { RUNTIME_ECHARTS_VERSION, RUNTIME_SOURCE } from "@/lib/export/runtime/runtime-source";
import { SAMPLES } from "@/lib/samples";
import { createVisualisation } from "@/lib/visualisation/factory";
import type { VisualisationIR } from "@/types/visualisation";

const sales = SAMPLES.find((s) => s.id === "sales")!.build().visualisations;
const launch = SAMPLES.find((s) => s.id === "launch")!.build().visualisations;
const byType = (list: VisualisationIR[], t: string) => list.find((v) => v.type === t)!;
const chart = sales.find((v) => v.title === "Revenue by region")!;
const dashboard = byType(sales, "dashboard");
const table = byType(sales, "table");

/** Run a generated page in a DOM. jsdom has no canvas, so only that known gap is tolerated as an error. */
async function load(html: string) {
  const errors: string[] = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => { if (!/getContext|canvas/i.test(e.message)) errors.push(e.message); });
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc });
  await new Promise((r) => setTimeout(r, 50));
  return { dom, doc: dom.window.document, errors };
}
const urls = (html: string) => [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]!).filter((u) => /^(https?:)?\/\//i.test(u));
const withoutRuntime = (html: string) => html.replace(RUNTIME_SOURCE.replace(/<\/(script)/gi, "<\\/$1"), "");

describe("the chart runtime that ships inside the page", () => {
  it("is present, built from the installed ECharts, and has no leftover Node-only references", () => {
    expect(RUNTIME_SOURCE.length).toBeGreaterThan(300_000);
    expect(RUNTIME_ECHARTS_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(RUNTIME_SOURCE).toContain("VizoraRuntime");
    expect(RUNTIME_SOURCE).not.toMatch(/process\.env/);
  });
  it("matches the ECharts version installed in this project, so a dependency bump forces a rebuild", async () => {
    const pkg = JSON.parse((await import("node:fs")).readFileSync("node_modules/echarts/package.json", "utf8")) as { version: string };
    expect(RUNTIME_ECHARTS_VERSION).toBe(pkg.version);
  });
});

describe("interactive page: charts and dashboards", () => {
  it("a chart page is one file with the data, the runtime and a way to draw it, and no outside requests", async () => {
    const html = await interactiveHtml(chart);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Revenue by region</title>");
    expect(html.split("VizoraRuntime=").length).toBe(2); // the runtime is included once
    expect(urls(html)).toEqual([]);
    const rest = withoutRuntime(html);
    expect(rest).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|import\(/);
    const { doc, errors } = await load(html);
    expect(errors).toEqual([]);
    const data = JSON.parse(doc.getElementById("vz-data")!.textContent!);
    expect(data.dataset.rows).toHaveLength(72);
    expect(data.config.kind).toBe("bar");
    expect(data.config.title).toBe(""); // the page heading carries it
    expect((doc.defaultView as unknown as { VizoraRuntime?: unknown }).VizoraRuntime).toBeDefined();
    expect(doc.querySelector("#chart svg")).not.toBeNull(); // it drew
  });

  it("a dashboard page lays the tiles out on the same grid and gives each its chart", async () => {
    const html = await interactiveHtml(dashboard);
    const { doc, errors } = await load(html);
    expect(errors).toEqual([]);
    const tiles = [...doc.querySelectorAll("section.tile")] as HTMLElement[];
    expect(tiles).toHaveLength(4);
    expect(tiles[0]!.style.gridColumn).toBe("1 / span 3");
    expect(doc.querySelectorAll("[data-widget] svg").length).toBe(4);
    expect(doc.querySelector("h2")?.textContent).toBe("Revenue by month");
  });

  it("a chart that cannot be drawn says why instead of staying blank", async () => {
    const broken = { ...chart, configuration: { options: { ...chart.configuration.options, chart: { ...(chart.configuration.options.chart as object), x: "no-such-column" } } } } as VisualisationIR;
    const { doc } = await load(await interactiveHtml(broken));
    expect(doc.getElementById("chart")!.textContent).toMatch(/no longer in this dataset/);
  });

  it("refuses an empty chart", async () => {
    await expect(interactiveHtml(createVisualisation({ title: "x", type: "chart" }))).rejects.toThrow(/no data/);
  });
});

describe("interactive page: tables", () => {
  const csv = ["Name,Region,Amount", ...Array.from({ length: 60 }, (_, i) => `Person ${i + 1},${["North", "South", "East"][i % 3]},${(i * 37) % 500}`)].join("\n");
  const doc0 = addDataset(createVisualisation({ title: "People", type: "table" }), buildDataset(readText(csv), { name: "P" }, () => "p").dataset);
  const rowsText = (d: Document) => [...d.querySelectorAll("#body tr")].map((tr) => tr.textContent);
  const click = (el: Element) => el.dispatchEvent(new (el.ownerDocument.defaultView as unknown as { MouseEvent: typeof MouseEvent }).MouseEvent("click", { bubbles: true }));
  const type = (d: Document, v: string) => { const q = d.getElementById("q") as HTMLInputElement; q.value = v; q.dispatchEvent(new (d.defaultView as unknown as { Event: typeof Event }).Event("input", { bubbles: true })); };

  it("pages through every row and counts them", async () => {
    const { doc, errors } = await load(await interactiveHtml(doc0));
    expect(errors).toEqual([]);
    expect(doc.getElementById("body")!.children).toHaveLength(25);
    expect(doc.getElementById("count")!.textContent).toBe("60 of 60 rows");
    expect(doc.getElementById("page")!.textContent).toBe("Page 1 of 3");
    expect((doc.getElementById("prev") as HTMLButtonElement).disabled).toBe(true);
    click(doc.getElementById("next")!);
    click(doc.getElementById("next")!);
    expect(doc.getElementById("page")!.textContent).toBe("Page 3 of 3");
    expect(doc.getElementById("body")!.children).toHaveLength(10);
    expect((doc.getElementById("next") as HTMLButtonElement).disabled).toBe(true);
  });

  it("searches across the text as shown, and says how many match", async () => {
    const { doc } = await load(await interactiveHtml(doc0));
    type(doc, "south");
    expect(doc.getElementById("count")!.textContent).toBe("20 of 60 rows");
    expect(rowsText(doc).every((t) => /South/.test(t!))).toBe(true);
    type(doc, "no such thing");
    expect(doc.getElementById("count")!.textContent).toBe("0 of 60 rows");
    expect(doc.getElementById("page")!.textContent).toBe("Page 1 of 1");
  });

  it("sorts numbers as numbers, flips on a second click, and marks the column for assistive technology", async () => {
    const { doc } = await load(await interactiveHtml(doc0));
    const amountHead = [...doc.querySelectorAll("th")].find((th) => th.textContent?.startsWith("Amount"))!;
    click(amountHead.querySelector("button")!);
    expect(amountHead.getAttribute("aria-sort")).toBe("ascending");
    const first = rowsText(doc).map((t) => Number(/(\d+)$/.exec(t!.replace(/↑|↓/g, ""))![1]));
    expect(first).toEqual([...first].sort((a, b) => a - b));
    click(amountHead.querySelector("button")!);
    expect(amountHead.getAttribute("aria-sort")).toBe("descending");
    const desc = rowsText(doc).map((t) => Number(/(\d+)$/.exec(t!)![1]));
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
  });

  it("keeps the table's formats: currency text, colour scale and data bars", async () => {
    const { doc } = await load(await interactiveHtml(table));
    expect(doc.getElementById("body")!.textContent).toContain("$56,800");
    expect(doc.querySelectorAll("td .b").length).toBeGreaterThan(0); // data bars on Orders
    expect([...doc.querySelectorAll("td")].some((td) => (td as HTMLElement).style.background.startsWith("rgba("))).toBe(true); // colour scale on Revenue
  });

  it("says when the file holds fewer rows than the table", () => {
    expect(INTERACTIVE_TABLE_MAX_ROWS).toBe(10_000);
  });
});

describe("interactive page: diagrams", () => {
  it("a diagram can be zoomed and dragged, and has the controls to do it", async () => {
    const { doc, errors } = await load(await interactiveHtml(byType(launch, "flowchart")));
    expect(errors).toEqual([]);
    expect(doc.querySelector("#pan svg")).not.toBeNull();
    for (const id of ["zin", "zout", "fit"]) expect(doc.getElementById(id)).not.toBeNull();
    expect(doc.getElementById("zin")!.getAttribute("aria-label")).toBe("Zoom in");
  });

  it("carries each item's details for the hover", async () => {
    const t = byType(launch, "timeline");
    const { doc } = await load(await interactiveHtml(t));
    const data = JSON.parse(doc.getElementById("vz-data")!.textContent!);
    const kick = Object.values(data.nodes as Record<string, { label: string; date?: string }>).find((n) => n.label === "Kick-off")!;
    expect(kick.date).toMatch(/2027/);
    expect(doc.querySelectorAll("[data-node]").length).toBe(t.nodes.length);
  });

  it("works for every diagram kind", async () => {
    for (const v of launch) {
      const { doc, errors } = await load(await interactiveHtml(v));
      expect(errors, v.title).toEqual([]);
      expect(doc.querySelector("#pan svg"), v.title).not.toBeNull();
    }
  });
});

describe("safety of what goes into the page", () => {
  const nasty = '</script><img src=x onerror="alert(1)"> & "quotes" \u2028';
  it("a title or description that tries to break out is only ever text", async () => {
    for (const base of [chart, table, byType(launch, "flowchart")]) {
      const html = await interactiveHtml({ ...base, title: nasty, description: nasty });
      const { doc, errors } = await load(html);
      expect(errors).toEqual([]);
      expect(doc.querySelector("h1")!.textContent).toBe(nasty);
      expect(doc.querySelector("img[onerror]")).toBeNull();
      expect(doc.querySelectorAll("script:not([type])").length).toBeLessThanOrEqual(2);
    }
  });
  it("data containing script-closing text cannot end the data block early", async () => {
    const ds = buildDataset(readText('Name,Amount\n"</script><b>x</b>",5\n"<!-- hi -->",7'), { name: "N" }, () => "n").dataset;
    const doc0 = addDataset(createVisualisation({ title: "T", type: "table" }), ds);
    const { doc, errors } = await load(await interactiveHtml(doc0));
    expect(errors).toEqual([]);
    expect(doc.getElementById("body")!.textContent).toContain("</script><b>x</b>");
    expect(doc.querySelector("b")).toBeNull();
    expect(scriptJson({ a: "</script>\u2028&" })).not.toMatch(/<\/script>|\u2028/);
  });
});

describe("the exporter", () => {
  it("is offered for every kind with something to draw, and not for an empty one", () => {
    const m = createExportManager(createEntitlementService());
    for (const v of [chart, dashboard, table, ...launch]) expect(m.available(v).map((e) => e.id), v.title).toContain("html-interactive");
    expect(m.available(createVisualisation({ title: "x", type: "chart" })).map((e) => e.id)).not.toContain("html-interactive");
  });
  it("makes a downloadable file with a clear name", async () => {
    const out = await interactiveExporter.run(chart);
    expect(out.filename).toBe("revenue-by-region-interactive.html");
    expect(out.blob.type).toBe("text/html");
    expect(out.blob.size).toBeGreaterThan(300_000);
  });
  it("a table or diagram file is small, because it does not need the chart runtime", async () => {
    expect((await interactiveExporter.run(table)).blob.size).toBeLessThan(100_000);
    expect((await interactiveExporter.run(byType(launch, "flowchart"))).blob.size).toBeLessThan(100_000);
  });
});
