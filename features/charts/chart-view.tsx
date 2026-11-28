"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "@/hooks/use-theme";
import type { ChartConfig } from "@/lib/charts";
import type { ChartData } from "@/lib/charts/query";
import { buildEChartsOption } from "./echarts-option";
import { echarts } from "./echarts-setup";
import { readChartTheme } from "./theme";

/** Draws one chart with Apache ECharts. Used by the chart editor and by every dashboard tile. */
export function ChartView({ data, config, label, className }: { data: ChartData; config: ChartConfig; label: string; className?: string }) {
  // `frame` is sized only by the page layout; the chart is drawn into `host`, which fills it absolutely. A chart that sized its own
  // container (a canvas has fixed pixel dimensions) could hold the container at its old width after the window shrank, for example
  // after leaving full screen, and nothing would tell it to redraw smaller.
  const frame = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  // Number tiles size their text to the box, so they (and only they) rebuild when it changes.
  const [size, setSize] = useState<{ width: number; height: number }>();
  const sized = config.kind === "kpi";
  const option = useMemo(() => {
    // `theme` is a dependency on purpose: colours are resolved from CSS tokens when the option is built.
    void theme;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    return buildEChartsOption(data, config, readChartTheme(), { decal: true, animate: !reduce, size: sized ? size : undefined });
  }, [data, config, theme, sized, size]);

  useEffect(() => {
    const el = host.current, outer = frame.current;
    if (!el || !outer) return;
    const chart = echarts.init(el);
    chart.setOption(option, true);
    let raf = 0;
    const fit = () => {
      // Measure the frame, never the canvas, and redraw at exactly that size.
      const w = Math.floor(outer.clientWidth), h = Math.floor(outer.clientHeight);
      if (w > 0 && h > 0) chart.resize({ width: w, height: h });
    };
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
      if (sized) setSize((prev) => { const r = outer.getBoundingClientRect(); const next = { width: Math.round(r.width), height: Math.round(r.height) }; return prev && Math.abs(prev.width - next.width) < 4 && Math.abs(prev.height - next.height) < 4 ? prev : next; });
    });
    observer.observe(outer);
    // Belt and braces: the window and the Fullscreen API can change the layout without the frame itself reporting it in time.
    window.addEventListener("resize", fit);
    document.addEventListener("fullscreenchange", fit);
    fit();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fit);
      document.removeEventListener("fullscreenchange", fit);
      observer.disconnect();
      chart.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sized` only decides whether to track size
  }, [option]);

  return (
    <div ref={frame} role="img" aria-label={label} className={`relative min-h-0 min-w-0 overflow-hidden ${className ?? "size-full"}`}>
      <div ref={host} aria-hidden="true" className="absolute inset-0" />
    </div>
  );
}
