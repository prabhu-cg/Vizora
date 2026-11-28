import type { VisualisationIR, VisualisationType } from "@/types/visualisation";
import { A4, fitOnA4, MARGIN, toBytes, type Rasterise } from "./pdf";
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

export interface ReportOptions {
  render: (doc: VisualisationIR) => Promise<SvgResult>;
  rasterise: Rasterise;
  /** Called after each visualisation is drawn: how many are done of how many will be. */
  onProgress?: (done: number, total: number) => void;
  /** Injected so a report is reproducible in tests. */
  now?: Date;
  signal?: AbortSignal;
}

type Pdf = InstanceType<typeof import("jspdf").jsPDF>;

/** What the PDF's built-in font can write. Anything else is drawn as a picture of the text instead of garbled. */
const WIN_ANSI = /^[\n -~ -ÿ–—‘’“”•…€]*$/;
export const isWritable = (s: string): boolean => WIN_ANSI.test(s);

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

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

/** Draws wrapped text at (x, y) and returns the height it used. Text the font cannot write becomes an image of the text. */
async function put(doc: Pdf, rasterise: Rasterise, text: string, x: number, y: number, o: { size: number; bold?: boolean; colour?: string; width: number; maxLines?: number; lineHeight?: number }): Promise<number> {
  const lh = o.size * (o.lineHeight ?? 1.3);
  const colour = rgb(o.colour ?? T.ink);
  if (isWritable(text)) {
    doc.setFont("helvetica", o.bold ? "bold" : "normal").setFontSize(o.size).setTextColor(colour[0], colour[1], colour[2]);
    let lines: string[] = doc.splitTextToSize(text, o.width);
    if (o.maxLines && lines.length > o.maxLines) {
      lines = lines.slice(0, o.maxLines);
      lines[lines.length - 1] = lines[lines.length - 1]!.replace(/\s*\S{0,3}$/, "") + "…";
    }
    lines.forEach((line, i) => doc.text(line, x, y + i * lh, { baseline: "top" }));
    return lines.length * lh;
  }
  // Wrap by an estimate of width: this is the rare path (other scripts, emoji), so approximate is fine.
  const per = Math.max(8, Math.floor(o.width / (o.size * 0.58)));
  const words = text.split(/\s+/);
  let lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > per && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  if (o.maxLines && lines.length > o.maxLines) { lines = lines.slice(0, o.maxLines); lines[lines.length - 1] += "…"; }
  const h = lines.length * lh;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${Math.ceil(h)}" viewBox="0 0 ${o.width} ${Math.ceil(h)}">${lines.map((l, i) => `<text x="0" y="${i * lh + o.size}" font-size="${o.size}" font-weight="${o.bold ? 700 : 400}" fill="${o.colour ?? T.ink}" font-family="${esc(T.font)}">${esc(l)}</text>`).join("")}</svg>`;
  const png = await toBytes(await rasterise(svg, o.width, Math.ceil(h), 3));
  doc.addImage(png, "PNG", x, y, o.width, h);
  return h;
}

/**
 * A multi-page PDF report of a project: a cover with the project's name, description and contents
 * (with page numbers), then one page per visualisation with its title, kind, description and picture.
 * Visualisations with nothing to draw yet are listed on the cover and given no page.
 * Pictures are images, so only the headings and descriptions are selectable text.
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

  // ── Cover ───────────────────────────────────────────────────────────────
  let y = 96;
  doc.setFillColor(...rgb(T.amber));
  doc.rect(MARGIN, 64, 48, 5, "F");
  y += await put(doc, rasterise, project.name, MARGIN, y, { size: 30, bold: true, width: innerW, maxLines: 3, lineHeight: 1.2 }) + 10;
  if (project.description.trim()) y += await put(doc, rasterise, project.description.trim(), MARGIN, y, { size: 12, colour: T.body, width: innerW, maxLines: 6, lineHeight: 1.45 }) + 10;
  const count = project.visualisations.length;
  y += await put(doc, rasterise, `${count} visualisation${count === 1 ? "" : "s"} · Prepared ${longDate(now)}`, MARGIN, y, { size: 10, colour: T.muted, width: innerW }) + 28;

  if (pages.length + empty.length > 0) {
    y += await put(doc, rasterise, "Contents", MARGIN, y, { size: 14, bold: true, width: innerW }) + 8;
    const rowH = 20;
    const limit = A4.h - MARGIN - 24;
    const entries = [
      ...pages.map((v, i) => ({ v, page: i + 2 })),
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

  // ── One page per visualisation ──────────────────────────────────────────
  onProgress?.(0, pages.length);
  for (let i = 0; i < pages.length; i++) {
    if (signal?.aborted) throw new DOMException("The report was cancelled.", "AbortError");
    const v = pages[i]!;
    const svg = await render(withoutTitle(v));
    const bytes = await toBytes(await rasterise(svg.svg, svg.width, svg.height, 2));

    // Heading height depends on the text, and the picture goes under it: measure first on a scratch pass.
    const headTop = MARGIN;
    const landscape = svg.width >= svg.height;
    const textW = (landscape ? A4.h : A4.w) - 2 * MARGIN;
    const headH = 26 + (v.description.trim() ? 8 + Math.min(3, Math.ceil(v.description.trim().length / (textW / 5.8))) * 15 : 0) + 18;
    const fit = fitOnA4(svg.width, svg.height, headTop + headH);

    let pageW: number, pageH: number, ix: number, iy: number, iw: number, ih: number;
    if (fit) {
      ({ pageW, pageH, x: ix, y: iy, w: iw, h: ih } = fit);
      doc.addPage("a4", fit.landscape ? "landscape" : "portrait");
    } else {
      pageW = A4.w;
      const scale = Math.min(innerW / svg.width, (14_000 - headTop - headH - MARGIN) / svg.height);
      iw = svg.width * scale; ih = svg.height * scale; ix = (pageW - iw) / 2; iy = headTop + headH;
      pageH = iy + ih + MARGIN;
      doc.addPage([pageW, pageH], "portrait");
    }
    const tw = pageW - 2 * MARGIN;
    let ty = headTop;
    ty += await put(doc, rasterise, v.title, MARGIN, ty, { size: 17, bold: true, width: tw, maxLines: 1, lineHeight: 1.25 }) + 2;
    ty += await put(doc, rasterise, `${TYPE_LABEL[v.type]} · ${describeSize(v)}`, MARGIN, ty, { size: 9.5, colour: T.muted, width: tw }) + 4;
    if (v.description.trim()) await put(doc, rasterise, v.description.trim(), MARGIN, ty + 4, { size: 10.5, colour: T.body, width: tw, maxLines: 3, lineHeight: 1.4 });
    doc.addImage(bytes, "PNG", ix, iy, iw, ih);
    onProgress?.(i + 1, pages.length);
  }

  // ── Page numbers ────────────────────────────────────────────────────────
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
    doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...rgb(T.muted));
    doc.text(`Page ${p} of ${total}`, w / 2, h - 18, { align: "center" });
  }
  return doc.output("blob");
}
