/* eslint-disable @typescript-eslint/no-explicit-any -- ECharts options are untyped records; the tests probe their shape */
import { describe, expect, it } from "vitest";
import { buildEChartsOption } from "@/features/charts/echarts-option";
import { renderChartSvg } from "@/features/charts/svg";
import { FALLBACK_CHART_THEME } from "@/features/charts/theme";
import { chartConfigSchema, footerLines, formatDateKey, makeNumberFormatter, runChartQuery, type ChartConfig } from "@/lib/charts";
import { buildDataset, readText } from "@/lib/data";
import { renderTableSvg } from "@/lib/export/table-svg";
import { buildTableView, cellText, tableConfigSchema, withTable } from "@/lib/tables";
import { createVisualisation } from "@/lib/visualisation/factory";

const ds = (csv: string) => buildDataset(readText(csv), {}, () => "d").dataset;
const cfg = (c: Partial<ChartConfig>) => chartConfigSchema.parse(c);
const option = (d: ReturnType<typeof ds>, c: Partial<ChartConfig>) => {
  const config = cfg(c);
  const r = runChartQuery(d, config);
  if (!r.ok) throw new Error(r.error);
  return buildEChartsOption(r.data, config, FALLBACK_CHART_THEME) as Record<string, any>;
};

describe("number formats", () => {
  const f = (spec: object) => makeNumberFormatter({ currency: "USD", kind: "number", ...spec } as never)!;
  it("Automatic means the chart's own default: no formatter at all", () => {
    expect(makeNumberFormatter({ kind: "auto", currency: "USD" })).toBeUndefined();
    expect(makeNumberFormatter(undefined)).toBeUndefined();
  });
  it("numbers get separators and, when asked, a fixed number of decimals", () => {
    expect(f({})(1234567.891)).toBe("1,234,567.89");
    expect(f({ decimals: 0 })(1234.5)).toBe("1,235");
    expect(f({ decimals: 3 })(2)).toBe("2.000");
  });
  it("compact shortens big numbers", () => {
    expect(f({ kind: "compact" })(1234)).toBe("1.2K");
    expect(f({ kind: "compact" })(3_400_000)).toBe("3.4M");
    expect(f({ kind: "compact", decimals: 0 })(1_600_000)).toBe("2M");
  });
  it("percent treats 0.256 as 25.6%, not 0.256%", () => {
    expect(f({ kind: "percent" })(0.256)).toBe("26%");
    expect(f({ kind: "percent", decimals: 1 })(0.256)).toBe("25.6%");
    expect(f({ kind: "percent" })(1.5)).toBe("150%");
  });
  it("currency uses the chosen code and symbol", () => {
    expect(f({ kind: "currency" })(1234.5)).toBe("$1,234.50");
    expect(f({ kind: "currency", currency: "EUR", decimals: 0 })(1234.5)).toBe("€1,235");
    expect(f({ kind: "currency", currency: "GBP" })(-5)).toBe("-£5.00");
  });
  it("never writes NaN or Infinity", () => {
    expect(f({})(NaN)).toBe("–");
    expect(f({})(Infinity)).toBe("–");
  });
  it("only the currencies on offer are accepted", () => {
    expect(chartConfigSchema.safeParse({ format: { kind: "currency", currency: "XXX" } }).success).toBe(false);
    expect(chartConfigSchema.safeParse({ format: { kind: "number", decimals: 9 } }).success).toBe(false);
  });
});

describe("date labels", () => {
  it("writes year, month and day buckets as people read them", () => {
    expect(formatDateKey("2026", "short")).toBe("2026");
    expect(formatDateKey("2026-03", "short")).toBe("Mar 2026");
    expect(formatDateKey("2026-03", "long")).toBe("March 2026");
    expect(formatDateKey("2026-03-09", "short")).toBe("9 Mar 2026");
    expect(formatDateKey("2026-03-09", "long")).toBe("9 March 2026");
  });
  it("leaves the data's own form on request, and anything that is not a date bucket alone", () => {
    expect(formatDateKey("2026-03", "iso")).toBe("2026-03");
    expect(formatDateKey("North", "short")).toBe("North");
    expect(formatDateKey("2026-13", "short")).toBe("2026-13");
  });
  it("a date axis shows friendly labels by default, and the chosen style otherwise", () => {
    const d = ds("when,v\n2026-01-05,1\n2026-02-09,2");
    const base = { kind: "bar" as const, x: "when", y: ["v"], timeBucket: "month" as const };
    const label = (c: Partial<ChartConfig>) => (option(d, { ...base, ...c }).xAxis.axisLabel.formatter as ((v: string) => string) | undefined);
    expect(label({})!("2026-01")).toBe("Jan 2026");
    expect(label({ dateFormat: "long" })!("2026-01")).toBe("January 2026");
    expect(label({ dateFormat: "iso" })).toBeUndefined();
    expect(option(d, base).xAxis.data).toEqual(["2026-01", "2026-02"]); // the data itself is untouched
  });
  it("a text axis is not touched", () => {
    const d = ds("g,v\na,1\nb,2");
    expect(option(d, { kind: "bar", x: "g", y: ["v"] }).xAxis.axisLabel.formatter).toBeUndefined();
  });
});

describe("formats on charts", () => {
  const D = ds("g,rate\na,0.25\nb,0.5");
  const base = { kind: "bar" as const, x: "g", y: ["rate"], aggregation: "sum" as const };
  it("by default nothing is added, so existing charts look exactly as before", () => {
    const o = option(D, base);
    expect(o.yAxis.axisLabel.formatter).toBeUndefined();
    expect(o.tooltip.valueFormatter).toBeUndefined();
  });
  it("a chosen format applies to the value axis, data labels and tooltips", () => {
    const o = option(D, { ...base, format: { kind: "percent", currency: "USD" }, dataLabels: true });
    expect(o.yAxis.axisLabel.formatter(0.25)).toBe("25%");
    expect(o.series[0].label.formatter({ value: 0.5 })).toBe("50%");
    expect(o.tooltip.valueFormatter(0.25)).toBe("25%");
    expect(o.tooltip.valueFormatter("text")).toBe("text");
  });
  it("a horizontal bar formats its value axis too, and counts stay whole numbers", () => {
    expect(option(D, { ...base, kind: "hbar", format: { kind: "currency", currency: "EUR" } }).xAxis.axisLabel.formatter(2)).toBe("€2.00");
    const counts = option(D, { kind: "bar", x: "g", aggregation: "count", format: { kind: "percent", currency: "USD" } });
    expect(counts.yAxis.axisLabel.formatter).toBeUndefined();
  });
  it("number tiles use the format, with their own text before and after", () => {
    const d = ds("v\n1234.5");
    const o = option(d, { kind: "kpi", y: ["v"], format: { kind: "currency", currency: "USD", decimals: 0 }, suffix: " total" });
    expect(o.graphic.elements[1].style.text).toBe("$1,235 total");
  });
  it("waterfall steps and totals follow the format", () => {
    const d = ds("k,v\na,1500\nb,-500");
    const o = option(d, { kind: "waterfall", x: "k", y: ["v"], format: { kind: "compact", currency: "USD" } });
    expect(o.tooltip.formatter({ data: o.series[0].data[1] })).toContain("Change −500");
    expect(o.tooltip.formatter({ data: o.series[0].data[0] })).toContain("Running total 1.5K");
  });
});

describe("note and source under a chart", () => {
  it("wraps a long note and adds a source line", () => {
    const lines = footerLines("Excludes returns processed after the quarter ended, and any order marked as a test by the finance team before invoicing, plus anything refunded in full.", "Finance export, 3 March");
    expect(lines).toHaveLength(3);
    expect(lines.at(-1)).toBe("Source: Finance export, 3 March");
    expect(footerLines("", "")).toEqual([]);
    expect(footerLines("  ", "x")).toEqual(["Source: x"]);
  });
  it("cuts runaway text with an ellipsis rather than growing forever", () => {
    expect(footerLines("word ".repeat(200), "").length).toBeLessThanOrEqual(2);
    expect(footerLines("word ".repeat(200), "").at(-1)).toMatch(/…$/);
  });
  it("is drawn at the bottom and the plot makes room for it", () => {
    const D = ds("g,v\na,1\nb,2");
    const plain = option(D, { kind: "bar", x: "g", y: ["v"] });
    const noted = option(D, { kind: "bar", x: "g", y: ["v"], note: "Provisional figures", source: "Ops team" });
    expect(plain.graphic).toBeUndefined();
    expect(noted.graphic.elements.map((e: any) => e.style.text)).toEqual(["Provisional figures", "Source: Ops team"]);
    expect(noted.grid.bottom).toBeGreaterThan(plain.grid.bottom);
    expect(noted.graphic.elements[1].bottom).toBeLessThan(noted.graphic.elements[0].bottom); // the source sits lowest
  });
  it("appears in exported images", () => {
    const D = ds("g,v\na,1\nb,2");
    const { svg } = renderChartSvg(D, cfg({ kind: "bar", x: "g", y: ["v"], note: "Provisional", source: "Ops team <b>" }));
    expect(svg).toContain("Provisional");
    expect(svg).toContain("Source: Ops team");
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
    expect(svg).not.toContain("<b>");
  });
  it("works for charts that do not use a grid: pie, treemap and Sankey keep clear of it", () => {
    const D = ds("g,h,v\na,x,1\nb,y,2");
    for (const c of [{ kind: "pie" as const, x: "g", y: ["v"] }, { kind: "treemap" as const, x: "g", y: ["v"] }, { kind: "sankey" as const, x: "g", series: "h", y: ["v"] }]) {
      expect(option(D, { ...c, source: "Ops" }).graphic.elements).toHaveLength(1);
    }
  });
});

describe("number formats in tables", () => {
  const D = ds("name,rate,amount\nAda,0.256,1234.5\nBo,0.5,99");
  const cfgT = (t: object) => tableConfigSchema.parse(t);
  it("a column shows in its chosen format, others as they are", () => {
    const c = cfgT({ numberFormats: { rate: { kind: "percent", decimals: 1 }, amount: { kind: "currency", currency: "GBP" } } });
    const col = (k: string) => D.columns.find((x) => x.key === k)!;
    expect(cellText(0.256, col("rate"), c)).toBe("25.6%");
    expect(cellText(1234.5, col("amount"), c)).toBe("£1,234.50");
    expect(cellText("Ada", col("name"), c)).toBe("Ada");
    expect(cellText(0.256, col("rate"), cfgT({}))).toBe("0.256");
    expect(cellText(null, col("rate"), c)).toBe("");
  });
  it("sorting and shading still use the real numbers, not the formatted text", () => {
    const v = buildTableView(D, cfgT({ numberFormats: { rate: { kind: "percent" } }, sort: { key: "rate", dir: "desc" }, formats: { rate: "bars" } }));
    expect(v.rows.map((r) => r.name)).toEqual(["Bo", "Ada"]);
    expect(v.ranges.rate).toEqual({ min: 0.256, max: 0.5 });
  });
  it("the table image uses the formats", () => {
    const doc = withTable({ ...createVisualisation({ title: "T", type: "table" }), data: { datasets: [D] } }, cfgT({ numberFormats: { rate: { kind: "percent" } } }));
    expect(renderTableSvg(doc).svg).toContain("26%");
  });
});

describe("callouts", () => {
  const D = ds("month,sales\nJan,10\nFeb,30\nMar,20");
  const base = { kind: "bar" as const, x: "month", y: ["sales"] };
  it("points a labelled bubble at the chosen category, at that bar's value", () => {
    const o = option(D, { ...base, callouts: [{ at: "Feb", text: "Launch month" }] });
    const pt = o.series[0].markPoint.data[0];
    expect(pt.coord).toEqual(["Feb", 30]);
    expect(pt.label.formatter).toBe("Launch month");
    expect(o.series[0].markPoint.silent).toBe(true);
  });
  it("draws several, ignoring ones with no text or whose category is gone", () => {
    const o = option(D, { ...base, callouts: [{ at: "Jan", text: "Start" }, { at: "Mar", text: "  " }, { at: "Dec", text: "Gone" }] });
    expect(o.series[0].markPoint.data.map((p: any) => p.name)).toEqual(["Start"]);
  });
  it("sits to the right of a horizontal bar, above everything else", () => {
    expect(option(D, { ...base, kind: "hbar", callouts: [{ at: "Jan", text: "x" }] }).series[0].markPoint.data[0].label.position).toBe("right");
    expect(option(D, { ...base, callouts: [{ at: "Jan", text: "x" }] }).series[0].markPoint.data[0].label.position).toBe("top");
  });
  it("is only on the first series, and absent when there are none", () => {
    const two = ds("month,a,b\nJan,1,2\nFeb,3,4");
    const o = option(two, { kind: "grouped-bar", x: "month", y: ["a", "b"], callouts: [{ at: "Jan", text: "x" }] });
    expect(o.series[0].markPoint).toBeDefined();
    expect(o.series[1].markPoint).toBeUndefined();
    expect(option(D, base).series[0].markPoint).toBeUndefined();
  });
  it("shows in exported images, escaped", () => {
    const { svg } = renderChartSvg(D, cfg({ ...base, callouts: [{ at: "Feb", text: "Launch <i>month</i>" }] }));
    expect(svg).toContain("Launch");
    expect(svg).not.toContain("<i>");
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
  });
  it("is limited to six, with short text", () => {
    expect(chartConfigSchema.safeParse({ callouts: Array.from({ length: 7 }, () => ({ at: "a", text: "b" })) }).success).toBe(false);
    expect(chartConfigSchema.safeParse({ callouts: [{ at: "a", text: "x".repeat(81) }] }).success).toBe(false);
  });
});
