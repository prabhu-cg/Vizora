import { datasetOf } from "@/lib/charts";
import { buildTableView, cellText, fraction, readTableConfig, type TableView } from "@/lib/tables";
import type { Column, VisualisationIR } from "@/types/visualisation";
import { A4, MARGIN, toBytes, type Rasterise } from "./pdf";
import { addPageNumbers, put } from "./pdf-text";
import { EXPORT_THEME as T } from "./svg-theme";

type Pdf = InstanceType<typeof import("jspdf").jsPDF>;

/** A table this long as a PDF would run to hundreds of pages; past it the PDF says how many rows it left out. */
export const TABLE_PDF_MAX_ROWS = 5000;
const ROW_H = 18, HEAD_H = 24, NUM_W = 30, MIN_W = 48, MAX_W = 200, PAD_X = 7;
const FONT = 9;
const WIN_ANSI = /^[ -~ -ÿ–—‘’“”•…€]*$/;
const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/** A colour at a given strength over white: used for colour scales and data bars, which a PDF cannot do with CSS opacity. */
const over = (hex: string, alpha: number): [number, number, number] => rgb(hex).map((c) => Math.round(255 - (255 - c) * alpha)) as [number, number, number];

export interface TablePlan {
  view: TableView;
  config: ReturnType<typeof readTableConfig>;
  /** Columns split into groups that each fit across a page; the first column repeats in every group. */
  groups: Column[][];
  widths: Record<string, number>;
  landscape: boolean;
  rows: TableView["rows"];
  omittedRows: number;
  title: string;
  /** Text of every cell as the table shows it, by row then column key. */
  text: (row: number, col: Column) => string;
}

/** Work out how a table sits on A4: which way up, how its columns split, and which rows are included. */
export async function planTable(doc: VisualisationIR): Promise<TablePlan> {
  const { jsPDF } = await import("jspdf");
  const config = readTableConfig(doc.configuration.options);
  const dataset = datasetOf(doc, config.datasetId);
  if (!dataset || dataset.rows.length === 0) throw new Error("There is no data to show in the table yet. Add a dataset first.");
  const view = buildTableView(dataset, config);
  const rows = view.rows.slice(0, TABLE_PDF_MAX_ROWS);
  const scratch = new jsPDF({ unit: "pt", format: "a4" });
  scratch.setFont("helvetica", "normal").setFontSize(FONT);
  const text = (r: number, c: Column) => cellText(rows[r]![c.key] ?? null, c, config);

  const widths: Record<string, number> = {};
  for (const c of view.columns) {
    scratch.setFont("helvetica", "bold");
    let w = scratch.getTextWidth(c.label);
    scratch.setFont("helvetica", "normal");
    for (let r = 0; r < Math.min(rows.length, 200); r++) {
      const t = text(r, c);
      w = Math.max(w, WIN_ANSI.test(t) ? scratch.getTextWidth(t) : t.length * FONT * 0.9);
    }
    widths[c.key] = Math.min(MAX_W, Math.max(MIN_W, w + PAD_X * 2));
  }

  const total = NUM_W + view.columns.reduce((a, c) => a + widths[c.key]!, 0);
  const portraitInner = A4.w - 2 * MARGIN, landscapeInner = A4.h - 2 * MARGIN;
  const landscape = total > portraitInner;
  let groups: Column[][];
  if (total <= landscapeInner) groups = [view.columns];
  else {
    const first = view.columns[0]!;
    const room = landscapeInner - NUM_W;
    groups = [];
    let cur: Column[] = [];
    let used = 0;
    for (const c of view.columns) {
      const w = widths[c.key]!;
      if (cur.length > 0 && used + w > room) {
        groups.push(cur);
        cur = [first]; // the first column (often a name) repeats so every page of columns can be read on its own
        used = widths[first.key]!;
      }
      cur.push(c);
      used += w;
    }
    if (cur.length) groups.push(cur);
  }
  return { view, config, groups, widths, landscape, rows, omittedRows: view.rows.length - rows.length, title: doc.title || dataset.name, text };
}

/**
 * Draw a planned table into `pdf`, starting on its current page. Every row is included, running onto new pages
 * with the header repeated; a table too wide for one page continues in column groups (the first column repeats).
 * Text is real text. Only a cell the PDF font cannot write (other scripts, emoji) becomes a picture of the text.
 * `heading` draws whatever goes above the table on its first page and returns where the table starts.
 */
export async function drawTable(pdf: Pdf, plan: TablePlan, opts: { rasterise: Rasterise; heading: (pdf: Pdf, width: number) => Promise<number> }): Promise<void> {
  const { rasterise } = opts;
  const pageW = plan.landscape ? A4.h : A4.w;
  const pageH = plan.landscape ? A4.w : A4.h;
  const bottom = pageH - MARGIN - 10;
  let firstPage = true;

  const cellText = async (t: string, x: number, y: number, w: number, right: boolean, bold = false, colour: string = T.body) => {
    if (!t) return;
    const inner = w - PAD_X * 2;
    if (WIN_ANSI.test(t)) {
      pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(FONT).setTextColor(...rgb(colour));
      let s = t;
      while (s.length > 1 && pdf.getTextWidth(s) > inner) s = s.slice(0, -2) + "…";
      pdf.text(s, right ? x + w - PAD_X : x + PAD_X, y + ROW_H / 2, { align: right ? "right" : "left", baseline: "middle" });
      return;
    }
    const cap = Math.max(2, Math.floor(inner / (FONT * 0.9)));
    const s = t.length > cap ? `${t.slice(0, cap - 1)}…` : t;
    const svgW = Math.ceil(inner), svgH = Math.ceil(ROW_H);
    const esc = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}"><text x="${right ? svgW : 0}" y="${svgH / 2 + 3}" font-size="${FONT}" font-weight="${bold ? 700 : 400}" fill="${colour}" text-anchor="${right ? "end" : "start"}" font-family="${T.font.replace(/"/g, "'")}">${esc}</text></svg>`;
    pdf.addImage(await toBytes(await rasterise(svg, svgW, svgH, 4)), "PNG", x + PAD_X, y, svgW, svgH);
  };

  const startPage = async (groupNo: number, continued: boolean): Promise<number> => {
    if (!firstPage) pdf.addPage("a4", plan.landscape ? "landscape" : "portrait");
    let y: number;
    if (firstPage) y = await opts.heading(pdf, pageW);
    else {
      pdf.setFont("helvetica", "bold").setFontSize(11).setTextColor(...rgb(T.muted));
      const notes = [continued ? "continued" : "", plan.groups.length > 1 ? `columns ${groupNo + 1} of ${plan.groups.length}` : ""].filter(Boolean);
      pdf.text(`${plan.title}${notes.length ? ` (${notes.join(", ")})` : ""}`, MARGIN, MARGIN, { baseline: "top" });
      y = MARGIN + 24;
    }
    firstPage = false;
    return y;
  };

  for (let g = 0; g < plan.groups.length; g++) {
    const cols = plan.groups[g]!;
    const tableW = NUM_W + cols.reduce((a, c) => a + plan.widths[c.key]!, 0);
    const x0 = MARGIN;
    let y = await startPage(g, false);
    let r = 0;
    // Each group of columns begins on a fresh page, even when the one before ended part-way down a page.
    const header = async () => {
      pdf.setFillColor(...rgb(T.desk)).setDrawColor(...rgb(T.hairline)).setLineWidth(0.5).rect(x0, y, tableW, HEAD_H, "FD");
      let x = x0 + NUM_W;
      for (const c of cols) {
        const w = plan.widths[c.key]!;
        await cellText(c.label, x, y + (HEAD_H - ROW_H) / 2, w, c.type === "number", true, T.ink);
        x += w;
      }
      y += HEAD_H;
    };
    await header();
    while (r < plan.rows.length) {
      if (y + ROW_H > bottom) {
        y = await startPage(g, true);
        await header();
      }
      const row = plan.rows[r]!;
      pdf.setFillColor(...rgb(r % 2 ? T.desk : T.paper)).setDrawColor(...rgb(T.hairline)).setLineWidth(0.3).rect(x0, y, tableW, ROW_H, "FD");
      pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(...rgb(T.muted));
      pdf.text(String(r + 1), x0 + NUM_W - 6, y + ROW_H / 2, { align: "right", baseline: "middle" });
      let x = x0 + NUM_W;
      for (const c of cols) {
        const w = plan.widths[c.key]!;
        const f = plan.config.formats[c.key];
        const frac = f ? fraction(row[c.key] ?? null, plan.view.ranges[c.key]) : undefined;
        if (frac !== undefined) {
          if (f === "bars") pdf.setFillColor(...over(T.amber, 0.5)).roundedRect(x + 2, y + 3, Math.max(1, (w - 4) * frac), ROW_H - 6, 2, 2, "F");
          else pdf.setFillColor(...over(T.amber, 0.08 + frac * 0.4)).rect(x, y, w, ROW_H, "F");
        }
        await cellText(plan.text(r, c), x, y, w, c.type === "number");
        x += w;
      }
      y += ROW_H;
      r++;
    }
    if (g === plan.groups.length - 1 && (plan.omittedRows > 0 || plan.groups.length > 1)) {
      if (y + 22 > bottom) y = await startPage(g, true);
      pdf.setFont("helvetica", "normal").setFontSize(9).setTextColor(...rgb(T.muted));
      const note = [plan.omittedRows > 0 ? `Showing the first ${plan.rows.length.toLocaleString("en")} of ${plan.view.rows.length.toLocaleString("en")} rows.` : "", plan.groups.length > 1 ? "This table is wider than a page, so its columns are split across pages, with the first column repeated on each." : ""].filter(Boolean).join(" ");
      pdf.text(pdf.splitTextToSize(note, pageW - 2 * MARGIN), x0, y + 8, { baseline: "top" });
    }
  }
}

/** A PDF of one table: a heading, then every row across as many A4 pages as it needs, as selectable text. */
export async function tableToPdf(doc: VisualisationIR, rasterise: Rasterise): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const plan = await planTable(doc);
  const pdf = new jsPDF({ orientation: plan.landscape ? "landscape" : "portrait", unit: "pt", format: "a4", compress: true });
  pdf.setProperties({ title: plan.title, creator: "Vizora" });
  await drawTable(pdf, plan, {
    rasterise,
    heading: async (_pdf, pageW) => {
      const tw = pageW - 2 * MARGIN;
      let y = MARGIN;
      y += (await put(pdf, rasterise, plan.title, MARGIN, y, { size: 17, bold: true, width: tw, maxLines: 1, lineHeight: 1.25 })) + 2;
      const rows = plan.view.rows.length;
      y += (await put(pdf, rasterise, `${rows.toLocaleString("en")} row${rows === 1 ? "" : "s"}, ${plan.view.columns.length} column${plan.view.columns.length === 1 ? "" : "s"}`, MARGIN, y, { size: 9.5, colour: T.muted, width: tw })) + 12;
      return y;
    },
  });
  addPageNumbers(pdf);
  return pdf.output("blob");
}
