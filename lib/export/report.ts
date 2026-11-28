import type { VisualisationIR, VisualisationType } from "@/types/visualisation";
import { A4, fitOnA4, MARGIN, toBytes, type Rasterise } from "./pdf";
import { addPageNumbers, isWritable, put, rgb } from "./pdf-text";
import { drawTable, planTable } from "./table-pdf";
import { drawable } from "./drawable";
import type { SvgResult } from "./svg";
import { EXPORT_THEME as T } from "./svg-theme";

export const TYPE_LABEL: Record<VisualisationType, string> = {
  flowchart: "Flowchart", mindmap: "Mind map", orgchart: "Org chart", sequence: "Sequence diagram", conceptmap: "Concept map",
  timeline: "Timeline", chart: "Chart", dashboard: "Dashboard", table: "Table",
};

export interface ReportProject {
  name: string;
  description: string;
  visualisations: VisualisationIR[];
}

export { isWritable };

export interface ReportOptions {
  render: (doc: VisualisationIR) => Promise<SvgResult>;
  rasterise: Rasterise;
  /** Called after each visualisation is drawn: how many are done of how many will be. */
  onProgress?: (done: number, total: number) => void;
  /** Injected so a report is reproducible in tests. */
  now?: Date;
  signal?: AbortSignal;
}

const describeSize = (d: VisualisationIR): string => {
  const rows = d.data.datasets.reduce((n, x) => n + x.rows.length, 0);
  if (d.type === "table" || d.type === "chart" || d.type === "dashboard") return rows > 0 ? `${rows.toLocaleString("en")} row${rows === 1 ? "" : "s"}` : "no data";
  return d.nodes.length > 0 ? `${d.nodes.length} item${d.nodes.length === 1 ? "" : "s"}` : "empty";
};

/**
 * The page heading already carries the title, so the picture is drawn without its own, and a chart title
 * that only repeats the visualisation's title is left out.
 */
export function withoutTitle(doc: VisualisationIR): VisualisationIR {
  const chart = doc.configuration.options.chart as { title?: string } | undefined;
  const options = chart && chart.title === doc.title ? { ...doc.configuration.options, chart: { ...chart, title: "" } } : doc.configuration.options;
  return { ...doc, title: "", configuration: { options } };
}

const longDate = (d: Date) => d.toLocaleDateString("en", { year: "numeric", month: "long", day: "numeric" });

/**
 * A multi-page PDF report of a project: a cover with the project's name, description and contents
 * (with page numbers), then the visualisations in order, each starting on its own page with its title,
 * kind and description. Diagrams and charts are pictures; a table is drawn as real text and runs over as
 * many pages as it needs, so every row is there. Visualisations with nothing to draw yet are listed on the
 * cover and given no page.
 */
export async function buildProjectReport(project: ReportProject, opts: ReportOptions): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const { render, rasterise, onProgress, signal } = opts;
  const now = opts.now ?? new Date();
  const pages = project.visualisations.filter(drawable);
  const empty = project.visualisations.filter((v) => !drawable(v));

  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4", compress: true });
  doc.setProperties({ title: `${project.name}: report`, creator: "Vizora" });
  const innerW = A4.w - 2 * MARGIN;

  // ── Cover (the contents are added at the end, when every page number is known) ──
  let y = 96;
  doc.setFillColor(...rgb(T.amber));
  doc.rect(MARGIN, 64, 48, 5, "F");
  y += await put(doc, rasterise, project.name, MARGIN, y, { size: 30, bold: true, width: innerW, maxLines: 3, lineHeight: 1.2 }) + 10;
  if (project.description.trim()) y += await put(doc, rasterise, project.description.trim(), MARGIN, y, { size: 12, colour: T.body, width: innerW, maxLines: 6, lineHeight: 1.45 }) + 10;
  const count = project.visualisations.length;
  y += await put(doc, rasterise, `${count} visualisation${count === 1 ? "" : "s"} · Prepared ${longDate(now)}`, MARGIN, y, { size: 10, colour: T.muted, width: innerW }) + 28;
  const contentsTop = y;

  /** Title, kind and description at the top of a visualisation's first page. Returns where the content can start. */
  const heading = async (v: VisualisationIR, pageW: number): Promise<number> => {
    const tw = pageW - 2 * MARGIN;
    let ty = MARGIN;
    ty += await put(doc, rasterise, v.title, MARGIN, ty, { size: 17, bold: true, width: tw, maxLines: 1, lineHeight: 1.25 }) + 2;
    ty += await put(doc, rasterise, `${TYPE_LABEL[v.type]} · ${describeSize(v)}`, MARGIN, ty, { size: 9.5, colour: T.muted, width: tw }) + 4;
    if (v.description.trim()) ty += (await put(doc, rasterise, v.description.trim(), MARGIN, ty + 4, { size: 10.5, colour: T.body, width: tw, maxLines: 3, lineHeight: 1.4 })) + 4;
    return ty + 12;
  };

  // ── The visualisations ──────────────────────────────────────────────────
  const pageOf = new Map<string, number>();
  onProgress?.(0, pages.length);
  for (let i = 0; i < pages.length; i++) {
    if (signal?.aborted) throw new DOMException("The report was cancelled.", "AbortError");
    const v = pages[i]!;

    if (v.type === "table") {
      const plan = await planTable(v);
      doc.addPage("a4", plan.landscape ? "landscape" : "portrait");
      pageOf.set(v.id, doc.getNumberOfPages());
      await drawTable(doc, plan, { rasterise, heading: (_pdf, pageW) => heading(v, pageW) });
      onProgress?.(i + 1, pages.length);
      continue;
    }

    const svg = await render(withoutTitle(v));
    const bytes = await toBytes(await rasterise(svg.svg, svg.width, svg.height, 2));
    // The picture goes under the heading, so the heading's height is estimated to choose the page.
    const landscape = svg.width >= svg.height;
    const textW = (landscape ? A4.h : A4.w) - 2 * MARGIN;
    const headH = 26 + (v.description.trim() ? 8 + Math.min(3, Math.ceil(v.description.trim().length / (textW / 5.8))) * 15 : 0) + 18;
    const fit = fitOnA4(svg.width, svg.height, MARGIN + headH);

    let pageW: number, ix: number, iy: number, iw: number, ih: number;
    if (fit) {
      ({ pageW, x: ix, y: iy, w: iw, h: ih } = fit);
      doc.addPage("a4", fit.landscape ? "landscape" : "portrait");
    } else {
      pageW = A4.w;
      const scale = Math.min(innerW / svg.width, (14_000 - MARGIN - headH - MARGIN) / svg.height);
      iw = svg.width * scale; ih = svg.height * scale; ix = (pageW - iw) / 2; iy = MARGIN + headH;
      doc.addPage([pageW, iy + ih + MARGIN], "portrait");
    }
    pageOf.set(v.id, doc.getNumberOfPages());
    await heading(v, pageW);
    doc.addImage(bytes, "PNG", ix, iy, iw, ih);
    onProgress?.(i + 1, pages.length);
  }

  // ── Contents, back on the cover ─────────────────────────────────────────
  doc.setPage(1);
  y = contentsTop;
  if (pages.length + empty.length > 0) {
    y += await put(doc, rasterise, "Contents", MARGIN, y, { size: 14, bold: true, width: innerW }) + 8;
    const rowH = 20;
    const limit = A4.h - MARGIN - 24;
    const entries = [
      ...pages.map((v) => ({ v, page: pageOf.get(v.id) })),
      ...empty.map((v) => ({ v, page: undefined as number | undefined })),
    ];
    let shown = 0;
    for (const e of entries) {
      if (y + rowH > limit) break;
      const label = `${e.v.title}  ·  ${TYPE_LABEL[e.v.type]}${e.page === undefined ? "  ·  nothing to show yet" : ""}`;
      await put(doc, rasterise, label, MARGIN, y, { size: 10.5, colour: e.page === undefined ? T.muted : T.ink, width: innerW - 40, maxLines: 1 });
      if (e.page !== undefined) {
        doc.setFont("helvetica", "normal").setFontSize(10.5).setTextColor(...rgb(T.muted));
        doc.text(String(e.page), A4.w - MARGIN, y, { align: "right", baseline: "top" });
      }
      doc.setDrawColor(...rgb(T.hairline)).setLineWidth(0.4).line(MARGIN, y + rowH - 4, A4.w - MARGIN, y + rowH - 4);
      y += rowH;
      shown++;
    }
    if (shown < entries.length) await put(doc, rasterise, `…and ${entries.length - shown} more, on the pages that follow.`, MARGIN, y + 4, { size: 10, colour: T.muted, width: innerW });
  } else {
    await put(doc, rasterise, "This project has no visualisations yet.", MARGIN, y, { size: 12, colour: T.muted, width: innerW });
  }

  addPageNumbers(doc);
  return doc.output("blob");
}
