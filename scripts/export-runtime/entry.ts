/**
 * The program that runs inside an exported interactive page. It is the app's own chart code
 * (the same query and the same ECharts option builder), bundled with only the ECharts parts the app
 * registers, so a chart in the file draws and behaves exactly as it does in Vizora.
 * Built by scripts/build-export-runtime.mjs into lib/export/runtime/runtime-source.ts.
 */
import { buildEChartsOption } from "../../features/charts/echarts-option";
import { echarts } from "../../features/charts/echarts-setup";
import { FALLBACK_CHART_THEME } from "../../features/charts/theme";
import { runChartQuery, type ChartConfig } from "../../lib/charts";
import type { Dataset } from "../../types/visualisation";

interface Mounted { dispose(): void }

function mountChart(el: HTMLElement, dataset: Dataset, config: ChartConfig): Mounted {
  const result = runChartQuery(dataset, config);
  if (!result.ok) {
    el.textContent = result.error;
    el.style.cssText += ";display:flex;align-items:center;justify-content:center;padding:16px;text-align:center;color:#6b6b6b;font:14px system-ui,sans-serif";
    return { dispose() {} };
  }
  const chart = echarts.init(el, undefined, { renderer: "svg" });
  const draw = () => {
    const size = { width: el.clientWidth || 640, height: el.clientHeight || 360 };
    chart.setOption({ ...buildEChartsOption(result.data, config, FALLBACK_CHART_THEME, { decal: false, animate: true, size }), backgroundColor: FALLBACK_CHART_THEME.surface }, true);
  };
  draw();
  let timer: number | undefined;
  const onResize = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { chart.resize(); draw(); }, 80); };
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : undefined;
  ro?.observe(el);
  window.addEventListener("resize", onResize);
  return { dispose() { ro?.disconnect(); window.removeEventListener("resize", onResize); chart.dispose(); } };
}

(window as unknown as { VizoraRuntime: unknown }).VizoraRuntime = { mountChart };
