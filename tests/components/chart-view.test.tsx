import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chart = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
vi.mock("@/features/charts/echarts-setup", () => ({ echarts: { init: vi.fn(() => chart) } }));
vi.mock("@/hooks/use-theme", () => ({ useTheme: () => ({ theme: "light" }) }));

import { ChartView } from "@/features/charts/chart-view";
import { chartConfigSchema, runChartQuery } from "@/lib/charts";
import { buildDataset, readText } from "@/lib/data";

const ds = buildDataset(readText("g,v\na,1\nb,2"), {}, () => "d").dataset;
const config = chartConfigSchema.parse({ kind: "bar", x: "g", y: ["v"] });
const r = runChartQuery(ds, config);
if (!r.ok) throw new Error(r.error);

let observers: { cb: () => void; target?: Element }[] = [];
beforeEach(() => {
  observers = [];
  Object.values(chart).forEach((f) => f.mockClear());
  vi.stubGlobal("ResizeObserver", class { constructor(public cb: () => void) { observers.push(this as never); } observe(t: Element) { (this as never as { target: Element }).target = t; } disconnect() {} unobserve() {} });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { cb(0); return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
});
afterEach(() => vi.unstubAllGlobals());

const size = (el: HTMLElement, w: number, h: number) => {
  Object.defineProperty(el, "clientWidth", { value: w, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: h, configurable: true });
};

describe("ChartView keeps its drawing the size of its frame", () => {
  it("is laid out by its frame alone: the chart fills an absolutely positioned layer, so the canvas can never hold the frame open", () => {
    const { container } = render(<ChartView data={r.data} config={config} label="Sales" />);
    const frame = container.querySelector("[role=img]") as HTMLElement;
    expect(frame).toHaveAccessibleName("Sales");
    expect(frame.className).toMatch(/overflow-hidden/);
    expect(frame.className).toMatch(/min-w-0/);
    expect((frame.firstElementChild as HTMLElement).className).toMatch(/absolute inset-0/);
  });

  it("watches the frame, not the canvas, and redraws at the frame's exact size when it changes", () => {
    const { container } = render(<ChartView data={r.data} config={config} label="x" />);
    const frame = container.querySelector("[role=img]") as HTMLElement;
    expect(observers[0]!.target).toBe(frame);
    size(frame, 640, 360);
    act(() => observers[0]!.cb());
    expect(chart.resize).toHaveBeenLastCalledWith({ width: 640, height: 360 });
    size(frame, 1800, 900); // full screen
    act(() => observers[0]!.cb());
    expect(chart.resize).toHaveBeenLastCalledWith({ width: 1800, height: 900 });
    size(frame, 700, 400); // and back again
    act(() => observers[0]!.cb());
    expect(chart.resize).toHaveBeenLastCalledWith({ width: 700, height: 400 });
  });

  it("also redraws when the window resizes or full screen changes, in case the frame is slow to report", () => {
    const { container } = render(<ChartView data={r.data} config={config} label="x" />);
    const frame = container.querySelector("[role=img]") as HTMLElement;
    size(frame, 500, 300);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(chart.resize).toHaveBeenLastCalledWith({ width: 500, height: 300 });
    size(frame, 900, 520);
    act(() => { document.dispatchEvent(new Event("fullscreenchange")); });
    expect(chart.resize).toHaveBeenLastCalledWith({ width: 900, height: 520 });
  });

  it("never resizes to nothing (a hidden or collapsed frame), and cleans up after itself", () => {
    const { container, unmount } = render(<ChartView data={r.data} config={config} label="x" />);
    const frame = container.querySelector("[role=img]") as HTMLElement;
    chart.resize.mockClear();
    size(frame, 0, 0);
    act(() => observers[0]!.cb());
    expect(chart.resize).not.toHaveBeenCalled();
    unmount();
    expect(chart.dispose).toHaveBeenCalled();
    chart.resize.mockClear();
    window.dispatchEvent(new Event("resize"));
    expect(chart.resize).not.toHaveBeenCalled(); // the listeners are gone
  });
});
