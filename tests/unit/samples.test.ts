import { describe, expect, it } from "vitest";
import { readChartConfig, readDashboard, runChartQuery } from "@/lib/charts";
import { readWarnings } from "@/lib/engine";
import { installSample, SAMPLES, salesCsv } from "@/lib/samples";
import { buildTableView, readTableConfig } from "@/lib/tables";
import { parseVisualisation } from "@/lib/visualisation/migrations";
import { createTestStorage } from "../helpers";

const build = (id: "launch" | "sales") => SAMPLES.find((s) => s.id === id)!.build();
const byTitle = (id: "launch" | "sales", title: string) => build(id).visualisations.find((v) => v.title === title)!;

describe("example projects", () => {
  it("every document in every example is valid and unique", () => {
    for (const s of SAMPLES) {
      const { visualisations } = s.build();
      expect(visualisations.length).toBeGreaterThan(3);
      for (const v of visualisations) expect(() => parseVisualisation(JSON.parse(JSON.stringify(v)))).not.toThrow();
      expect(new Set(visualisations.map((v) => v.id)).size).toBe(visualisations.length);
    }
  });

  it("they say they are made up", () => {
    for (const s of SAMPLES) expect(s.build().description).toMatch(/made.up/);
    for (const v of build("sales").visualisations.filter((v) => v.type === "chart")) expect(readChartConfig(v.configuration.options)!.note).toMatch(/made.up/);
  });

  describe("product launch", () => {
    it("builds the five kinds without reader warnings", () => {
      const docs = build("launch").visualisations;
      expect(docs.map((d) => d.type)).toEqual(["flowchart", "timeline", "orgchart", "mindmap", "sequence"]);
      for (const d of docs) expect(readWarnings(d).filter((w) => w.severity === "warning")).toEqual([]);
    });

    it("the flowchart has a decision with two ways out that meet again", () => {
      const f = byTitle("launch", "Launch process");
      const decision = f.nodes.find((n) => n.type === "decision")!;
      expect(decision).toBeDefined();
      expect(f.edges.filter((e) => e.source === decision.id)).toHaveLength(2);
      expect(f.edges.filter((e) => e.source === decision.id).map((e) => e.label).sort()).toEqual(["No", "Yes"]);
      const announce = f.nodes.find((n) => n.label === "Announce the launch")!;
      expect(f.edges.filter((e) => e.target === announce.id)).toHaveLength(2); // both outcomes lead here
    });

    it("the team has one head and everyone reports to someone", () => {
      const o = byTitle("launch", "Launch team");
      expect(o.nodes).toHaveLength(7);
      const withParent = new Set(o.edges.map((e) => e.target));
      expect(o.nodes.filter((n) => !withParent.has(n.id)).map((n) => n.label)).toEqual(["Maya Singh"]);
    });

    it("the timeline is in date order with categories", () => {
      const t = byTitle("launch", "Launch timeline");
      expect(t.nodes).toHaveLength(7);
      const dates = t.nodes.map((n) => String((n.data as { date?: string }).date ?? ""));
      expect(dates).toEqual([...dates].sort());
      expect(new Set(t.nodes.map((n) => (n.data as { category?: string }).category)).size).toBeGreaterThanOrEqual(3);
    });

    it("the sequence has four messages and a dashed reply", () => {
      const s = byTitle("launch", "Order flow");
      expect(s.nodes).toHaveLength(3);
      expect(s.edges).toHaveLength(4);
      expect(s.edges.filter((e) => (e.data as { reply?: boolean } | undefined)?.reply)).toHaveLength(2);
    });
  });

  describe("sales review", () => {
    it("generates the same data every time: 18 months of four regions", () => {
      expect(salesCsv()).toBe(salesCsv());
      expect(salesCsv().split("\n")).toHaveLength(1 + 72);
    });

    it("every chart and every dashboard widget draws something", () => {
      const docs = build("sales").visualisations;
      const charts = docs.filter((d) => d.type === "chart");
      expect(charts.length).toBe(3);
      for (const d of charts) {
        const cfg = readChartConfig(d.configuration.options)!;
        const r = runChartQuery(d.data.datasets[0]!, cfg);
        expect(r.ok, d.title).toBe(true);
      }
      const dash = docs.find((d) => d.type === "dashboard")!;
      const widgets = readDashboard(dash.configuration.options).widgets;
      expect(widgets).toHaveLength(4);
      for (const w of widgets) expect(runChartQuery(dash.data.datasets[0]!, w.chart).ok, w.chart.title).toBe(true);
    });

    it("the callout points at the region that really is largest", () => {
      const d = byTitle("sales", "Revenue by region");
      const cfg = readChartConfig(d.configuration.options)!;
      const ds = d.data.datasets[0]!;
      const sums = new Map<string, number>();
      for (const row of ds.rows) sums.set(String(row[cfg.x!]), (sums.get(String(row[cfg.x!])) ?? 0) + Number(row[cfg.y[0]!]));
      const top = [...sums.entries()].sort((a, b) => b[1] - a[1])[0]![0];
      expect(cfg.callouts).toEqual([{ at: top, text: "Largest region" }]);
    });

    it("the table is formatted and shows its rows", () => {
      const t = byTitle("sales", "Sales table");
      const cfg = readTableConfig(t.configuration.options);
      expect(Object.keys(cfg.formats)).toHaveLength(2);
      expect(buildTableView(t.data.datasets[0]!, cfg).total).toBe(72);
    });
  });

  describe("installing", () => {
    it("creates a project holding every visualisation, in order", async () => {
      const s = createTestStorage();
      for (const sample of SAMPLES) {
        const { projectId, created } = await installSample(s, sample.id);
        const list = await s.visualisations.listByProject(projectId);
        expect(list).toHaveLength(created);
        expect(created).toBe(sample.build().visualisations.length);
      }
      expect((await s.projects.list()).map((p) => p.name).sort()).toEqual(["Example: Product launch", "Example: Sales review"]);
    });

    it("installing twice makes two independent projects, never overwriting", async () => {
      const s = createTestStorage();
      await installSample(s, "launch");
      await installSample(s, "launch");
      expect(await s.projects.list()).toHaveLength(2);
      expect(await s.visualisations.listAll()).toHaveLength(10);
    });

    it("leaves nothing behind when it fails part-way", async () => {
      const s = createTestStorage();
      const original = s.visualisations.create;
      let n = 0;
      s.visualisations.create = async (...a) => { if (++n === 3) throw new Error("disk full"); return original(...a); };
      await expect(installSample(s, "launch")).rejects.toThrow("disk full");
      expect(await s.projects.list()).toEqual([]);
      expect(await s.visualisations.listAll()).toEqual([]);
    });

    it("rejects an unknown example", async () => {
      await expect(installSample(createTestStorage(), "nope" as never)).rejects.toThrow(/does not exist/);
    });
  });
});
