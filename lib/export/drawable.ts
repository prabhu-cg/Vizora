import { readDashboard } from "@/lib/charts";
import { isEngineType } from "@/lib/engine/semantics";
import type { VisualisationIR } from "@/types/visualisation";

/** Whether there is anything to draw yet: a diagram, a table or chart with data, a dashboard with charts. */
export const drawable = (d: VisualisationIR): boolean =>
  isEngineType(d.type) || (d.type === "table" && d.data.datasets.some((x) => x.rows.length > 0)) || (d.type === "chart" && d.data.datasets.length > 0) || (d.type === "dashboard" && readDashboard(d.configuration.options).widgets.length > 0);
