import { buildProjectReport, downloadBlob, renderSvgFor, slugify, svgToPng } from "@/lib/export";
import { compareByCustomOrder, type VizoraStorage } from "@/lib/storage";
import type { VisualisationIR } from "@/types/visualisation";

/**
 * Build and download a PDF report of a project: a cover with contents, then a page for each
 * visualisation in the project's own order. Everything happens in this browser.
 */
export async function downloadProjectReport(
  storage: VizoraStorage,
  project: { id: string; name: string; description: string },
  opts: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<{ pages: number; filename: string }> {
  const summaries = (await storage.visualisations.listByProject(project.id)).sort(compareByCustomOrder);
  const docs: VisualisationIR[] = [];
  for (const s of summaries) {
    const rec = await storage.visualisations.get(s.id);
    if (rec) docs.push(rec.document);
  }
  const blob = await buildProjectReport(
    { name: project.name, description: project.description, visualisations: docs },
    { render: renderSvgFor, rasterise: (svg, w, h, scale) => svgToPng(svg, w, h, scale), onProgress: opts.onProgress, signal: opts.signal },
  );
  const filename = `${slugify(project.name, "project")}-report.pdf`;
  downloadBlob(filename, blob);
  return { pages: docs.length, filename };
}
