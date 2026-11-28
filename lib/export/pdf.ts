import { drawable } from "./drawable";
import type { Exporter } from "./types";
import { slugify } from "./slug";
import type { SvgResult } from "./svg";
import type { VisualisationIR } from "@/types/visualisation";

export type Rasterise = (svg: string, width: number, height: number, scale?: number) => Promise<Blob | Uint8Array>;

export const A4 = { w: 595.28, h: 841.89 };
export const MARGIN = 36;
const DASHBOARD_WIDTH_PT = 842; // A4 landscape width
const MAX_PAGE_PT = 14_000; // PDF viewers are reliable up to ~14,400 units
/** Below this, fitting a tall picture onto one A4 page would make it too small to read. */
const MIN_READABLE_SCALE = 0.4;
/** Small diagrams are not blown up to fill the page. */
const MAX_UPSCALE = 1.5;

export const toBytes = async (png: Blob | Uint8Array): Promise<Uint8Array> => (png instanceof Uint8Array ? png : new Uint8Array(await png.arrayBuffer()));

/**
 * A one-page PDF from a rendered SVG, as wide as A4 landscape and as tall as the content needs, so
 * nothing is cropped or split mid-chart. Used for dashboards. Charts are embedded as 2× images.
 */
export async function svgToPdf(svg: SvgResult, title: string, rasterise: Rasterise): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const bytes = await toBytes(await rasterise(svg.svg, svg.width, svg.height, 2));
  let scale = DASHBOARD_WIDTH_PT / svg.width;
  if (svg.height * scale > MAX_PAGE_PT) scale = MAX_PAGE_PT / svg.height;
  const w = svg.width * scale, h = svg.height * scale;
  const doc = new jsPDF({ orientation: w >= h ? "landscape" : "portrait", unit: "pt", format: [w, h], compress: true });
  doc.setProperties({ title, creator: "Vizora" });
  doc.addImage(bytes, "PNG", 0, 0, w, h);
  return doc.output("blob");
}

/** How a picture of this size sits on an A4 page: which way up, how big, and where. */
export function fitOnA4(width: number, height: number, top = MARGIN): { landscape: boolean; scale: number; x: number; y: number; w: number; h: number; pageW: number; pageH: number } | undefined {
  const landscape = width >= height;
  const pageW = landscape ? A4.h : A4.w, pageH = landscape ? A4.w : A4.h;
  const scale = Math.min((pageW - 2 * MARGIN) / width, (pageH - top - MARGIN) / height, MAX_UPSCALE);
  if (scale < MIN_READABLE_SCALE) return undefined;
  const w = width * scale, h = height * scale;
  return { landscape, scale, x: (pageW - w) / 2, y: top, w, h, pageW, pageH };
}

/**
 * A printable PDF of one visualisation: an A4 page (landscape or portrait to suit the picture) with
 * the picture centred under a margin. A very tall picture, such as a long table, gets one tall page
 * instead of being shrunk until it cannot be read. The picture is an image, so its text is not selectable.
 */
export async function svgToDocumentPdf(svg: SvgResult, title: string, rasterise: Rasterise): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const bytes = await toBytes(await rasterise(svg.svg, svg.width, svg.height, 2));
  const fit = fitOnA4(svg.width, svg.height);
  let doc: InstanceType<typeof jsPDF>;
  if (fit) {
    doc = new jsPDF({ orientation: fit.landscape ? "landscape" : "portrait", unit: "pt", format: "a4", compress: true });
    doc.setProperties({ title, creator: "Vizora" });
    doc.addImage(bytes, "PNG", fit.x, fit.y, fit.w, fit.h);
  } else {
    const w = A4.w;
    const scale = Math.min((w - 2 * MARGIN) / svg.width, (MAX_PAGE_PT - 2 * MARGIN) / svg.height);
    const iw = svg.width * scale, ih = svg.height * scale;
    doc = new jsPDF({ orientation: "portrait", unit: "pt", format: [w, ih + 2 * MARGIN], compress: true });
    doc.setProperties({ title, creator: "Vizora" });
    doc.addImage(bytes, "PNG", (w - iw) / 2, MARGIN, iw, ih);
  }
  return doc.output("blob");
}

export function createPdfExporter(render: (doc: VisualisationIR) => Promise<SvgResult>, rasterise: Rasterise): Exporter {
  return {
    id: "pdf",
    label: "PDF document",
    description: "A printable page. A table runs over as many pages as it needs, as text; a dashboard is one page.",
    feature: "export.pdf",
    supports: drawable,
    async run(doc) {
      if (doc.type === "table") {
        // A table is drawn as text over as many pages as it needs, not as a picture of its first rows.
        const { tableToPdf } = await import("./table-pdf");
        return { filename: `${slugify(doc.title, "table")}.pdf`, blob: await tableToPdf(doc, rasterise) };
      }
      const svg = await render(doc);
      const blob = doc.type === "dashboard" ? await svgToPdf(svg, doc.title, rasterise) : await svgToDocumentPdf(svg, doc.title, rasterise);
      return { filename: `${slugify(doc.title, doc.type === "dashboard" ? "dashboard" : "visualisation")}.pdf`, blob };
    },
  };
}
