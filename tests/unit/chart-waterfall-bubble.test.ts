/* eslint-disable @typescript-eslint/no-explicit-any -- ECharts options are untyped records; the tests probe their shape */
import { describe, expect, it } from "vitest";
import { buildEChartsOption } from "@/features/charts/echarts-option";
import { renderChartSvg } from "@/features/charts/svg";
import { FALLBACK_CHART_THEME } from "@/features/charts/theme";
import { chartConfigSchema, chartTable, recommend, runChartQuery, switchKind, type ChartConfig } from "@/lib/charts";
import { buildDataset, readText } from "@/lib/data";

const ds = (csv: string) => buildDataset(readText(csv), {}, () => "d").dataset;
const cfg = (c: Partial<ChartConfig>) => chartConfigSchema.parse(c);
const run = (d: ReturnType<typeof ds>, c: Partial<ChartConfig>) => {
  const r = runChartQuery(d, cfg(c));
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const option = (d: ReturnType<typeof ds>, c: Partial<ChartConfig>) => buildEChartsOption(run(d, c), cfg(c), FALLBACK_CHART_THEME) as Record<string, any>;

describe("waterfall", () => {
  const D = ds("item,amount\nStart,100\nSales,50\nRefunds,-30\nCosts,-45\nBonus,20");
  const base = { kind: "waterfall" as const, x: "item", y: ["amount"] };

  it("builds the running total step by step, ending in a total bar", () => {
    const steps = run(D, base).waterfall!.steps;
    expect(steps.map((s) => [s.name, s.delta, s.start, s.end, s.kind])).toEqual([
      ["Start", 100, 0, 100, "increase"],
      ["Sales", 50, 100, 150, "increase"],
      ["Refunds", -30, 150, 120, "decrease"],
      ["Costs", -45, 120, 75, "decrease"],
      ["Bonus", 20, 75, 95, "increase"],
      ["Total", 95, 0, 95, "total"],
    ]);
  });
  it("the total can be left off", () => {
    const steps = run(D, { ...base, showTotal: false }).waterfall!.steps;
    expect(steps).toHaveLength(5);
    expect(steps.at(-1)!.kind).not.toBe("total");
  });
  it("combines repeated steps and respects the aggregation", () => {
    const rep = ds("k,v\na,10\nb,-4\na,5\nb,-1");
    expect(run(rep, { kind: "waterfall", x: "k", y: ["v"] }).waterfall!.steps.slice(0, 2).map((s) => s.delta)).toEqual([15, -5]);
    expect(run(rep, { kind: "waterfall", x: "k", y: ["v"], aggregation: "count" }).waterfall!.steps.slice(0, 2).map((s) => s.delta)).toEqual([2, 2]);
  });
  it("can run below zero and back, without losing its place", () => {
    const d = ds("k,v\na,-20\nb,50");
    expect(run(d, { kind: "waterfall", x: "k", y: ["v"] }).waterfall!.steps.map((s) => [s.start, s.end])).toEqual([[0, -20], [-20, 30], [0, 30]]);
  });
  it("follows date order for a date column, grouped by month", () => {
    const d = ds("when,v\n2026-03-10,5\n2026-01-05,10\n2026-01-20,-2\n2026-02-01,7");
    const w = run(d, { kind: "waterfall", x: "when", y: ["v"], timeBucket: "month", showTotal: false }).waterfall!.steps;
    expect(w.map((s) => [s.name, s.delta])).toEqual([["2026-01", 8], ["2026-02", 7], ["2026-03", 5]]);
  });
  it("ignores rows with no value, says so, and explains what it needs", () => {
    const d = ds("k,v\na,10\nb,\nc,5");
    expect(run(d, { kind: "waterfall", x: "k", y: ["v"] }).notes.join(" ")).toMatch(/1 row has no value/);
    expect(() => run(D, { kind: "waterfall", y: ["amount"] })).toThrow(/names each step/);
    expect(() => run(D, { kind: "waterfall", x: "item" })).toThrow(/numeric column of changes/);
  });
  it("shows only the first steps when there are too many, and says so", () => {
    const rows = Array.from({ length: 60 }, (_, i) => `s${i},${i % 2 ? -1 : 2}`);
    const d = run(ds(["k,v", ...rows].join("\n")), { kind: "waterfall", x: "k", y: ["v"], showTotal: false });
    expect(d.waterfall!.steps).toHaveLength(40);
    expect(d.notes.join(" ")).toMatch(/first 40 of 60 steps/);
  });
  it("draws one custom series coloured green for gains, red for losses and ink for the total", () => {
    const o = option(D, base);
    expect(o.series).toHaveLength(1);
    expect(o.series[0].type).toBe("custom");
    const colours = o.series[0].data.map((d: any) => d.itemStyle.color);
    expect(colours).toEqual([FALLBACK_CHART_THEME.positive, FALLBACK_CHART_THEME.positive, FALLBACK_CHART_THEME.negative, FALLBACK_CHART_THEME.negative, FALLBACK_CHART_THEME.positive, FALLBACK_CHART_THEME.series[1]]);
    expect([o.legend].flat()[0].show).toBe(false);
  });
  it("each bar spans from where the last ended, with a connector line, and labels on request", () => {
    const o = option(D, { ...base, dataLabels: true });
    const coordSys = { x: 0, y: 0, width: 600, height: 300 };
    const api = (i: number) => ({
      value: (n: number) => o.series[0].data[i].value[n] as number,
      coord: ([x, v]: number[]) => [50 + x! * 100, 300 - v! * 2],
      size: () => [100, 0],
      style: () => ({}),
    });
    const refunds = o.series[0].renderItem({ coordSys }, api(2));
    expect(refunds.type).toBe("group");
    const [rect, line, text] = refunds.children;
    expect(rect.shape.y).toBe(300 - 150 * 2); // top of the bar is where the total was before (150)
    expect(rect.shape.height).toBe(30 * 2); // 30 units tall
    expect(line.shape.y1).toBe(300 - 150 * 2); // the connector runs at the previous end
    expect(text.style.text).toBe("−30");
    const first = o.series[0].renderItem({ coordSys }, api(0));
    expect(first.children).toHaveLength(2); // no connector before the first bar; rect and label
  });
  it("the tooltip gives the change and the running total", () => {
    const o = option(D, base);
    const t = o.tooltip.formatter({ data: o.series[0].data[2] });
    expect(t).toContain("Refunds");
    expect(t).toContain("Change −30");
    expect(t).toContain("Running total 120");
    expect(o.tooltip.formatter({ data: o.series[0].data[5] })).toContain("Total");
  });
  it("exports as well-formed SVG with its step names", () => {
    const { svg } = renderChartSvg(D, cfg({ ...base, title: "Cash" }));
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
    for (const t of ["Cash", "Refunds", "Total"]) expect(svg).toContain(t);
  });
  it("its table lists each change and the running total", () => {
    const t = chartTable(run(D, base));
    expect(t.headers).toEqual(["item", "Change", "Running total"]);
    expect(t.rows[2]).toEqual(["Refunds", -30, 120]);
    expect(t.rows.at(-1)).toEqual(["Total", null, 95]);
  });
  it("is suggested when a measure goes both up and down, and a switch keeps one measure", () => {
    const rows = Array.from({ length: 8 }, (_, i) => `step${i},${i % 2 ? -(i * 3 + 1) : i * 4 + 2}`);
    expect(recommend(ds(["step,change", ...rows].join("\n"))).alternatives.map((a) => a.kind)).toContain("waterfall");
    expect(recommend(ds("step,change\na,1\nb,2\nc,3")).alternatives.map((a) => a.kind)).not.toContain("waterfall");
    expect(switchKind(cfg({ x: "k", y: ["a", "b"], series: "s" }), "waterfall")).toMatchObject({ y: ["a"], series: undefined });
  });
});

describe("bubble", () => {
  const D = ds("grp,x,y,size\nA,1,10,100\nA,2,20,400\nB,3,30,0\nB,4,40,25\nB,5,50,-5\nB,6,,10");
  const base = { kind: "bubble" as const, x: "x", y: ["y", "size"] };

  it("makes a point per valid row with its size, leaving out missing and negative sizes", () => {
    const d = run(D, base);
    expect(d.points!.map((p) => [p.x, p.y, p.size])).toEqual([[1, 10, 100], [2, 20, 400], [3, 30, 0], [4, 40, 25]]);
    expect(d.sizeLabel).toBe("size");
    expect(d.notes.join(" ")).toMatch(/2 rows have a missing or negative value/);
  });
  it("needs X, Y and size to be numbers, and says which is missing", () => {
    expect(() => run(D, { kind: "bubble", x: "grp", y: ["y", "size"] })).toThrow(/numeric column for X/);
    expect(() => run(D, { kind: "bubble", x: "x" })).toThrow(/numeric column for Y/);
    expect(() => run(D, { kind: "bubble", x: "x", y: ["y"] })).toThrow(/bubble size/);
  });
  it("colours by group, one series per group", () => {
    const o = option(D, { ...base, series: "grp" });
    expect(o.series.map((s: any) => s.name)).toEqual(["A", "B"]);
    expect(o.series[0].data).toEqual([[1, 10, 100], [2, 20, 400]]);
  });
  it("bubble AREA follows the value: four times the value is twice the width, zero is the smallest", () => {
    const o = option(D, base);
    const size = o.series[0].symbolSize as (v: number[]) => number;
    expect(size([0, 0, 0])).toBe(8);
    expect(size([0, 0, 400])).toBe(52); // the biggest value
    expect(size([0, 0, 100]) - 8).toBeCloseTo((size([0, 0, 400]) - 8) / 2, 6);
  });
  it("the tooltip names all three values", () => {
    const o = option(D, { ...base, series: "grp" });
    const t = o.tooltip.formatter({ value: [2, 20, 400], seriesName: "A" });
    expect(t).toContain("x: 2");
    expect(t).toContain("y: 20");
    expect(t).toContain("size: 400");
  });
  it("thins out a crowd of bubbles to a readable number, and says so", () => {
    const rows = Array.from({ length: 2000 }, (_, i) => `${i},${i * 2},${i % 50}`);
    const d = run(ds(["x,y,s", ...rows].join("\n")), { kind: "bubble", x: "x", y: ["y", "s"] });
    expect(d.points!.length).toBeLessThanOrEqual(500);
    expect(d.notes.join(" ")).toMatch(/every 4th of 2,000/);
  });
  it("exports as well-formed SVG, and its table has a size column", () => {
    const { svg } = renderChartSvg(D, cfg({ ...base, title: "Spread" }));
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
    expect(svg).toContain("Spread");
    expect(chartTable(run(D, base)).headers).toEqual(["x", "y", "size"]);
  });
  it("is suggested when there are three numbers, and a switch keeps two measures", () => {
    const rows = Array.from({ length: 10 }, (_, i) => `${i * 3},${i * 7 + 1},${(i * 11) % 13 + 2}`);
    expect(recommend(ds(["a,b,c", ...rows].join("\n"))).alternatives.map((a) => a.kind)).toContain("bubble");
    expect(switchKind(cfg({ x: "a", y: ["b", "c", "d"] }), "bubble").y).toEqual(["b", "c"]);
  });
  it("a plain scatter is unchanged by the shared code", () => {
    const d = run(D, { kind: "scatter", x: "x", y: ["y"] });
    expect(d.points!.every((p) => p.size === undefined)).toBe(true);
    expect(d.sizeLabel).toBeUndefined();
  });
});
