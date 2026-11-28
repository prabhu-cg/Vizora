import { toBytes, type Rasterise } from "./pdf";
import { EXPORT_THEME as T } from "./svg-theme";

export type Pdf = InstanceType<typeof import("jspdf").jsPDF>;

/** What the PDF's built-in font can write. Anything else is drawn as a picture of the text instead of garbled. */
const WIN_ANSI = /^[\n -~ -ÿ–—‘’“”•…€]*$/;
export const isWritable = (s: string): boolean => WIN_ANSI.test(s);

export const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");


/** Draws wrapped text at (x, y) and returns the height it used. Text the font cannot write becomes an image of the text. */
export async function put(doc: Pdf, rasterise: Rasterise, text: string, x: number, y: number, o: { size: number; bold?: boolean; colour?: string; width: number; maxLines?: number; lineHeight?: number }): Promise<number> {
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


/** "Page n of N" along the bottom of every page. */
export function addPageNumbers(doc: Pdf): void {
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
    doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...rgb(T.muted));
    doc.text(`Page ${p} of ${total}`, w / 2, h - 18, { align: "center" });
  }
}
