import { addWidget, chartConfigSchema, emptyDashboard, kpiConfigFor, type ChartConfig } from "@/lib/charts";
import { addDataset } from "@/lib/data/doc-ops";
import { buildDataset } from "@/lib/data/build";
import { readText } from "@/lib/data/read";
import { defaultTableConfig, withTable } from "@/lib/tables";
import { documentFromInterpretation, interpret, type EngineType } from "@/lib/engine";
import { createVisualisation } from "@/lib/visualisation/factory";
import type { VizoraStorage } from "@/lib/storage";
import type { VisualisationIR, VisualisationType } from "@/types/visualisation";

/**
 * Ready-made example projects, so a first visit shows what Vizora does with something real.
 * Everything here is made up, says so, and is built with the same engine and chart code the
 * app uses, so an example is an ordinary project that can be edited, exported or deleted.
 */
export interface Sample {
  id: "launch" | "sales";
  title: string;
  description: string;
  /** What the project contains, for the picker. */
  contains: string[];
  build(): { name: string; description: string; visualisations: VisualisationIR[] };
}

const diagram = (type: EngineType, title: string, text: string): VisualisationIR => {
  const it = interpret(text, { type, title });
  return { ...documentFromInterpretation(text, it), title };
};

const LAUNCH = {
  flowchart: `Idea approved
Write the launch brief
Build the landing page
Does the page pass review?
Yes: Schedule the announcement
No: Fix the issues
Announce the launch`,
  timeline: `Kick-off - 2027-01-11 [Planning]
Brief signed off - 2027-01-25 [Planning]
Landing page built - 2027-02-15 [Build]
Review and fixes - 2027-02-26 [Build]
Press and partner outreach - 2027-03-08 [Marketing]
Launch day - 2027-03-16 [Marketing]
First results review - 2027-04-13 [Planning]`,
  orgchart: `Maya Singh - Head of Product
  Omar Haddad - Engineering lead
    Lena Fischer - Frontend engineer
    Tomas Silva - Backend engineer
  Priya Nair - Design lead
    Chen Wei - Product designer
  Sam Okafor - Marketing lead`,
  mindmap: `Launch ideas
  Audience
    Teams that share data
    Students and teachers
  Message
    Works on your own device
    No account needed
  Channels
    Blog post
    Community forums`,
  sequence: `Customer -> Shop: Place order
Shop -> Payments: Charge card
Payments --> Shop: Payment confirmed
Shop --> Customer: Order confirmation`,
};

// ─── Sales data: 18 months × 4 regions, generated the same way every time ───────────────────
const REGIONS: [string, number][] = [["North", 41_000], ["South", 33_500], ["East", 27_000], ["West", 36_500]];
const SEASON = [0.92, 0.9, 0.97, 1.0, 1.04, 1.06, 1.0, 0.98, 1.05, 1.08, 1.15, 1.25];

export function salesCsv(): string {
  const lines = ["Month,Region,Revenue,Orders"];
  for (let m = 0; m < 18; m++) {
    const year = 2025 + Math.floor(m / 12);
    const month = (m % 12) + 1;
    REGIONS.forEach(([region, base], r) => {
      const growth = 1 + 0.018 * m * (1 + r * 0.15);
      const revenue = Math.round((base * growth * SEASON[m % 12]!) / 100) * 100;
      const orders = Math.round(revenue / (58 + r * 6));
      lines.push(`${year}-${String(month).padStart(2, "0")}-01,${region},${revenue},${orders}`);
    });
  }
  return lines.join("\n");
}

const NOTE = "Example data, made up for this tour.";
const SOURCE = "Vizora example";

function salesDocs(): VisualisationIR[] {
  const dataset = buildDataset(readText(salesCsv(), { name: "Sales" }), { name: "Sales" }).dataset;
  const withData = (type: VisualisationType, title: string) => addDataset(createVisualisation({ type, title }), dataset);
  const cfg = (c: Partial<ChartConfig>): ChartConfig => chartConfigSchema.parse({ datasetId: dataset.id, note: NOTE, source: SOURCE, format: { kind: "currency", currency: "USD", decimals: 0 }, ...c });
  const chart = (title: string, c: Partial<ChartConfig>): VisualisationIR => {
    const doc = withData("chart", title);
    return { ...doc, configuration: { options: { ...doc.configuration.options, chart: cfg({ title, ...c }) } } };
  };

  const totals = new Map<string, number>();
  const regionKey = dataset.columns[1]!.key;
  const revenueKey = dataset.columns[2]!.key;
  const monthKey = dataset.columns[0]!.key;
  const ordersKey = dataset.columns[3]!.key;
  for (const row of dataset.rows) totals.set(String(row[regionKey]), (totals.get(String(row[regionKey])) ?? 0) + Number(row[revenueKey]));
  const biggest = [...totals.entries()].sort((a, b) => b[1] - a[1])[0]![0];

  const line = chart("Revenue by month", { kind: "line", x: monthKey, y: [revenueKey], timeBucket: "month", format: { kind: "currency", currency: "USD", decimals: 0 } });
  const byRegion = chart("Revenue by region", { kind: "bar", x: regionKey, y: [revenueKey], sort: { by: "value", dir: "desc" }, callouts: [{ at: biggest, text: "Largest region" }] });
  const stacked = chart("Where each month's revenue came from", { kind: "stacked-bar", x: monthKey, y: [revenueKey], series: regionKey, timeBucket: "month", format: { kind: "currency", currency: "USD", decimals: 0 } });

  const table = withTable(withData("table", "Sales table"), {
    ...defaultTableConfig(),
    datasetId: dataset.id,
    sort: { key: monthKey, dir: "desc" },
    numberFormats: { [revenueKey]: { kind: "currency", currency: "USD", decimals: 0 }, [ordersKey]: { kind: "number", decimals: 0, currency: "USD" } },
    formats: { [revenueKey]: "scale", [ordersKey]: "bars" },
  });

  let dash = addWidget(emptyDashboard(), { ...kpiConfigFor(dataset), title: "Total revenue", format: { kind: "currency", currency: "USD", decimals: 0 }, note: "", source: SOURCE }, { w: 3, h: 2 }).dashboard;
  dash = addWidget(dash, { ...cfg({ kind: "line", x: monthKey, y: [revenueKey], timeBucket: "month", title: "Revenue by month" }), note: "" }, { w: 9, h: 4 }).dashboard;
  dash = addWidget(dash, { ...cfg({ kind: "bar", x: regionKey, y: [revenueKey], sort: { by: "value", dir: "desc" }, title: "By region" }), note: "" }, { w: 6, h: 4 }).dashboard;
  dash = addWidget(dash, { ...cfg({ kind: "stacked-bar", x: monthKey, y: [revenueKey], series: regionKey, timeBucket: "month", title: "Monthly mix" }), note: "" }, { w: 6, h: 4 }).dashboard;
  const base = withData("dashboard", "Sales dashboard");
  const dashboard: VisualisationIR = { ...base, configuration: { options: { ...base.configuration.options, dashboard: dash } } };

  return [dashboard, line, byRegion, stacked, table];
}

export const SAMPLES: Sample[] = [
  {
    id: "launch",
    title: "Product launch plan",
    description: "A small launch, shown five ways: the process, the dates, the team, the ideas and an order flow.",
    contains: ["Flowchart with a decision", "Timeline", "Org chart", "Mind map", "Sequence diagram"],
    build: () => ({
      name: "Example: Product launch",
      description: "An example project. Everything in it is made up. Edit it, export it or delete it.",
      visualisations: [
        diagram("flowchart", "Launch process", LAUNCH.flowchart),
        diagram("timeline", "Launch timeline", LAUNCH.timeline),
        diagram("orgchart", "Launch team", LAUNCH.orgchart),
        diagram("mindmap", "Launch ideas", LAUNCH.mindmap),
        diagram("sequence", "Order flow", LAUNCH.sequence),
      ],
    }),
  },
  {
    id: "sales",
    title: "Sales review",
    description: "Eighteen months of made-up sales across four regions, as charts, a table and a dashboard.",
    contains: ["Dashboard", "Line, bar and stacked charts", "Table with colour scale and data bars"],
    build: () => ({
      name: "Example: Sales review",
      description: "An example project with made-up sales data. Edit it, export it or delete it.",
      visualisations: salesDocs(),
    }),
  },
];

/** Create the example as a new project in this browser. Returns where to go next. */
export async function installSample(storage: VizoraStorage, id: Sample["id"]): Promise<{ projectId: string; name: string; created: number }> {
  const sample = SAMPLES.find((s) => s.id === id);
  if (!sample) throw new Error("That example does not exist.");
  const { name, description, visualisations } = sample.build();
  const project = await storage.projects.create({ name, description });
  try {
    for (const doc of visualisations) await storage.visualisations.create(project.id, doc);
  } catch (error) {
    // Never leave half an example behind.
    await storage.projects.delete(project.id).catch(() => undefined);
    throw error;
  }
  return { projectId: project.id, name, created: visualisations.length };
}
