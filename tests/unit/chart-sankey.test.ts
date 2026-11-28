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
const base = { kind: "sankey" as const, x: "from", series: "to", y: ["n"] };
const flows = (d: ReturnType<typeof run>) => d.sankey!.links.map((l) => `${l.source}>${l.target}:${l.value}`).sort();

describe("sankey flows", () => {
  const D = ds("from,to,n\nVisit,Sign up,40\nVisit,Leave,60\nSign up,Pay,25\nSign up,Leave,15\nVisit,Sign up,10");
  it("adds up repeated flows between the same two stages", () => {
    expect(flows(run(D, base))).toEqual(["Sign up>Leave:15", "Sign up>Pay:25", "Visit>Leave:60", "Visit>Sign up:50"]);
  });
  it("a stage that is a destination in one row and a source in another is one stage", () => {
    const d = run(D, base);
    expect(d.sankey!.nodes.map((n) => n.name).sort()).toEqual(["Leave", "Pay", "Sign up", "Visit"]);
  });
  it("counts rows when there is no size column", () => {
    const rows = ds("from,to\nA,B\nA,B\nA,C");
    expect(flows(run(rows, { kind: "sankey", x: "from", series: "to", aggregation: "count" }))).toEqual(["A>B:2", "A>C:1"]);
  });
  it("honours the aggregation", () => {
    expect(flows(run(D, { ...base, aggregation: "max" }))).toContain("Visit>Sign up:40");
  });
  it("drops flows that loop back to an earlier stage, smallest first, and says so", () => {
    const loopy = ds("from,to,n\nA,B,50\nB,C,40\nC,A,5\nC,D,30");
    const d = run(loopy, base);
    expect(flows(d)).toEqual(["A>B:50", "B>C:40", "C>D:30"]);
    expect(d.notes.join(" ")).toMatch(/1 flow goes back to an earlier stage and is not drawn, because a Sankey flows one way/);
  });
  it("when two flows would form a loop the larger one wins", () => {
    const d = run(ds("from,to,n\nA,B,5\nB,A,50"), base);
    expect(flows(d)).toEqual(["B>A:50"]);
  });
  it("leaves out stages flowing into themselves, zero or negative sizes, and rows with a blank end, reporting each", () => {
    const messy = ds("from,to,n\nA,A,10\nA,B,0\nA,C,-3\n,D,5\nE,,5\nA,F,7");
    const d = run(messy, base);
    expect(flows(d)).toEqual(["A>F:7"]);
    expect(d.notes.join(" ")).toMatch(/2 rows are missing a From or To/);
    expect(d.notes.join(" ")).toMatch(/3 flows are zero, negative or from a stage to itself/);
  });
  it("explains what it needs", () => {
    expect(() => run(D, { kind: "sankey", series: "to", y: ["n"] })).toThrow(/flows start from/);
    expect(() => run(D, { kind: "sankey", x: "from", y: ["n"] })).toThrow(/flows go to/);
    expect(() => run(D, { kind: "sankey", x: "from", series: "from", y: ["n"] })).toThrow(/same column/);
    expect(() => run(D, { kind: "sankey", x: "from", series: "to" })).toThrow(/numeric column for the size/);
    expect(() => run(ds("from,to,n\nA,A,1"), base)).toThrow(/no flows to draw/);
  });
  it("shows only the largest flows when there are too many, and says so", () => {
    const rows = Array.from({ length: 200 }, (_, i) => `s${i},t${i},${i + 1}`);
    const d = run(ds(["from,to,n", ...rows].join("\n")), base);
    expect(d.sankey!.links).toHaveLength(120);
    expect(Math.min(...d.sankey!.links.map((l) => l.value))).toBe(81);
    expect(d.notes.join(" ")).toMatch(/largest 120 of 200 flows/);
  });
  it("is deterministic however the rows are ordered", () => {
    const reversed = ds("from,to,n\nVisit,Sign up,10\nSign up,Leave,15\nSign up,Pay,25\nVisit,Leave,60\nVisit,Sign up,40");
    expect(flows(run(reversed, base))).toEqual(flows(run(D, base)));
  });
  it("filters apply before the flows are built", () => {
    const d = run(D, { ...base, filters: [{ column: "from", op: "eq", value: "Visit" }] });
    expect(flows(d)).toEqual(["Visit>Leave:60", "Visit>Sign up:50"]);
  });
  it("its table lists each flow", () => {
    const t = chartTable(run(D, base));
    expect(t.headers).toEqual(["from", "To", "Sum of n"]);
    expect(t.rows[0]).toEqual(["Visit", "Leave", 60]);
  });
});

describe("sankey drawing", () => {
  const D = ds("from,to,n\nVisit,Sign up,50\nVisit,Leave,60\nSign up,Pay,25");
  it("draws one sankey series with every stage and flow, coloured per stage, with no legend", () => {
    const config = cfg(base);
    const o = buildEChartsOption(run(D, base), config, FALLBACK_CHART_THEME) as Record<string, any>;
    expect(o.series[0].type).toBe("sankey");
    expect(o.series[0].data.map((n: any) => n.name)).toEqual(["Visit", "Leave", "Sign up", "Pay"]);
    expect(o.series[0].links).toHaveLength(3);
    expect(o.series[0].data.every((n: any) => typeof n.itemStyle.color === "string")).toBe(true);
    expect(o.series[0].draggable).toBe(false);
    expect([o.legend].flat()[0].show).toBe(false);
  });
  it("exports as well-formed SVG with the stage names", () => {
    const { svg } = renderChartSvg(D, cfg({ ...base, title: "Journey" }));
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
    for (const t of ["Journey", "Visit", "Pay"]) expect(svg).toContain(t);
  });
});

describe("sankey suggestions", () => {
  it("is the recommendation when the columns are named like a source and a target", () => {
    const rec = recommend(ds("Source,Target,Users\nHome,Pricing,120\nHome,Docs,80\nPricing,Signup,45\nDocs,Signup,20"));
    expect(rec.kind).toBe("sankey");
    expect(rec.config).toMatchObject({ x: "Source", series: "Target", y: ["Users"] });
    expect(rec.reason).toMatch(/Sankey shows the flow/);
  });
  it("without a size column it counts rows", () => {
    const rec = recommend(ds("from,to\nA,B\nA,C\nB,C"));
    expect(rec.kind).toBe("sankey");
    expect(rec.config.aggregation).toBe("count");
  });
  it("is offered as an alternative for two categories and a measure, and a switch keeps one measure", () => {
    const rows = Array.from({ length: 24 }, (_, i) => `${["N", "S", "E", "W"][i % 4]},${["web", "shop", "app"][i % 3]},${(i + 1) * 7}`);
    expect(recommend(ds(["region,channel,units", ...rows].join("\n"))).alternatives.map((a) => a.kind)).toContain("sankey");
    expect(switchKind(cfg({ x: "a", y: ["m", "n"], series: "b" }), "sankey")).toMatchObject({ y: ["m"], series: "b" });
  });
  it("does not take over ordinary data", () => {
    expect(recommend(ds("name,score\nAda,90\nBo,45\nCy,70")).kind).not.toBe("sankey");
  });
});
