import { datasetOf, readDashboard, resolveChart, GRID_COLUMNS, ROW_PX, type ChartConfig } from "@/lib/charts";
import { getExtras, isEngineType } from "@/lib/engine/semantics";
import { buildTableView, cellText, fraction, readTableConfig } from "@/lib/tables";
import type { Dataset, VisualisationIR } from "@/types/visualisation";
import { embeddableSvg } from "./embed";
import { drawable } from "./drawable";
import { slugify } from "./slug";
import { renderDiagramSvg } from "./svg";
import { EXPORT_THEME as T } from "./svg-theme";
import type { Exporter } from "./types";

/** More rows than this and the page says how many it left out; the file would otherwise grow without limit. */
export const INTERACTIVE_TABLE_MAX_ROWS = 10_000;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** JSON that is safe inside a <script> element: no way to close it early, no line-separator surprises. */
export const scriptJson = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const scriptSafe = (code: string) => code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

const CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:${T.desk};color:${T.ink};font:15px/1.5 ${T.font}}
main{max-width:1280px;margin:0 auto;padding:28px 20px 12px}
h1{font:600 26px/1.2 Georgia,'Times New Roman',serif;margin:0 0 4px}
.desc{margin:0 0 18px;color:${T.body}}
.card{background:${T.paper};border:1px solid ${T.hairline};border-radius:14px}
.chart{width:100%;height:min(68vh,560px);min-height:320px}
footer{max-width:1280px;margin:0 auto;padding:12px 20px 28px;color:${T.muted};font-size:13px}
.grid{display:grid;grid-template-columns:repeat(${GRID_COLUMNS},minmax(0,1fr));gap:14px}
.tile{overflow:hidden;min-height:160px;display:flex;flex-direction:column}
.tile h2{font:600 14px/1.3 ${T.font};margin:0;padding:10px 14px 0;color:${T.body}}
.tile .chart{flex:1;height:auto;min-height:0}
@media(max-width:760px){.grid{display:block}.tile{margin-bottom:14px;height:320px!important}}
.bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
input[type=search]{font:inherit;padding:8px 12px;border:1px solid ${T.control};border-radius:10px;min-width:240px;background:${T.paper};color:${T.ink}}
button{font:inherit;font-weight:600;padding:7px 14px;border:1px solid ${T.control};border-radius:999px;background:${T.paper};color:${T.ink};cursor:pointer}
button:hover:not(:disabled){background:${T.desk}}button:disabled{opacity:.45;cursor:default}
button:focus-visible,input:focus-visible,th button:focus-visible{outline:3px solid ${T.amberDeep};outline-offset:2px}
.scroll{overflow:auto;max-height:72vh}
table{border-collapse:collapse;width:100%}
th,td{padding:7px 12px;border-bottom:1px solid ${T.hairline};text-align:left;white-space:nowrap;position:relative}
th{position:sticky;top:0;background:${T.desk};z-index:1}
th button{all:unset;cursor:pointer;font-weight:600;display:inline-flex;gap:6px;align-items:center}
th.n,td.n{text-align:right}
tbody tr:nth-child(even) td{background:${T.desk}}
td .b{position:absolute;left:3px;top:5px;bottom:5px;border-radius:3px;background:${T.amber};opacity:.5}
td .v{position:relative}
.stage{position:relative;overflow:hidden;height:min(74vh,720px);cursor:grab;touch-action:none}
.stage.drag{cursor:grabbing}
.stage .pan{transform-origin:0 0;position:absolute;left:0;top:0}
.tools{position:absolute;right:12px;top:12px;display:flex;gap:6px;z-index:2}
.tools button{width:36px;height:36px;padding:0;border-radius:10px;font-size:18px;line-height:1}
.tip{position:fixed;z-index:5;pointer-events:none;max-width:280px;background:${T.ink};color:#fff;border-radius:10px;padding:8px 11px;font-size:13px;line-height:1.4;box-shadow:0 4px 14px rgba(0,0,0,.2)}
.tip b{display:block}.tip span{opacity:.85}
[data-node]{cursor:default}[data-node]:hover{filter:drop-shadow(0 0 0 ${T.amberDeep}) brightness(.96)}
.note{margin:10px 2px 0;color:${T.muted};font-size:13px}
.sr{position:absolute;left:-9999px}
`;

const PAGE_FOOTER = `Made with Vizora. This is a snapshot of the data as it was when the file was made. It works offline and makes no network requests.`;

function shell(doc: VisualisationIR, body: string, script: string, runtime?: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Vizora">
<title>${esc(doc.title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>${esc(doc.title)}</h1>
${doc.description.trim() ? `<p class="desc">${esc(doc.description.trim())}</p>` : ""}
${body}
</main>
<footer>${esc(PAGE_FOOTER)}</footer>
<noscript><p style="max-width:1280px;margin:0 auto;padding:0 20px 20px">This page needs JavaScript to be interactive.</p></noscript>
${runtime ? `<script>${scriptSafe(runtime)}</script>\n` : ""}<script>${scriptSafe(script)}</script>
</body>
</html>
`;
}

/** The chart's own title is dropped when it only repeats the page heading. */
const withPageTitle = (config: ChartConfig, doc: VisualisationIR): ChartConfig => (config.title === doc.title ? { ...config, title: "" } : config);

function chartPage(doc: VisualisationIR, runtime: string): string {
  const resolved = resolveChart(doc);
  if (!resolved) throw new Error("There is no data to chart yet. Add a dataset first.");
  const data = { dataset: resolved.dataset, config: withPageTitle(resolved.config, doc) };
  const body = `<div class="card"><div id="chart" class="chart" role="img" aria-label="${esc(doc.title)}"></div></div>\n<p class="note">Hover or tap the chart for values. Click a legend entry to hide or show it.</p>\n<script type="application/json" id="vz-data">${scriptJson(data)}</script>`;
  const script = `var d=JSON.parse(document.getElementById('vz-data').textContent);VizoraRuntime.mountChart(document.getElementById('chart'),d.dataset,d.config);`;
  return shell(doc, body, script, runtime);
}

function dashboardPage(doc: VisualisationIR, runtime: string): string {
  const dash = readDashboard(doc.configuration.options);
  if (dash.widgets.length === 0) throw new Error("There are no charts on this dashboard yet. Add one first.");
  const datasets: Record<string, Dataset> = {};
  const widgets = dash.widgets.map((w) => {
    const ds = datasetOf(doc, w.chart.datasetId);
    if (ds) datasets[ds.id] = ds;
    return { id: w.id, dataset: ds?.id ?? null, config: w.chart, title: w.chart.title };
  });
  const tiles = dash.widgets
    .map((w, i) => {
      const style = `grid-column:${w.x + 1} / span ${w.w};grid-row:${w.y + 1} / span ${w.h};height:${w.h * ROW_PX - 14}px`;
      const heading = w.chart.title && w.chart.kind !== "kpi" ? `<h2>${esc(w.chart.title)}</h2>` : "";
      return `<section class="card tile" style="${style}" aria-label="${esc(w.chart.title || `Chart ${i + 1}`)}">${heading}<div class="chart" data-widget="${i}"></div></section>`;
    })
    .join("\n");
  const body = `<div class="grid">\n${tiles}\n</div>\n<p class="note">Hover or tap a chart for values.</p>\n<script type="application/json" id="vz-data">${scriptJson({ datasets, widgets })}</script>`;
  const script = `var d=JSON.parse(document.getElementById('vz-data').textContent);
document.querySelectorAll('[data-widget]').forEach(function(el){var w=d.widgets[+el.getAttribute('data-widget')];var ds=w.dataset&&d.datasets[w.dataset];
if(!ds){el.textContent="This chart's data is missing.";return}
var c=Object.assign({},w.config);if(w.title&&c.kind!=='kpi')c.title='';
VizoraRuntime.mountChart(el,ds,c)});`;
  return shell(doc, body, script, runtime);
}

function tablePage(doc: VisualisationIR): string {
  const config = readTableConfig(doc.configuration.options);
  const dataset = datasetOf(doc, config.datasetId);
  if (!dataset || dataset.rows.length === 0) throw new Error("There is no data to show in the table yet. Add a dataset first.");
  const view = buildTableView(dataset, config);
  const rows = view.rows.slice(0, INTERACTIVE_TABLE_MAX_ROWS);
  const cols = view.columns.map((c) => ({ key: c.key, label: c.label, n: c.type === "number", fmt: config.formats[c.key] ?? null }));
  const data = {
    cols,
    // For each row and column: the text as the table shows it, the value to sort by, and (for colour scales and bars) how far along its column it falls.
    rows: rows.map((r) => view.columns.map((c) => {
      const v = r[c.key] ?? null;
      const f = config.formats[c.key];
      const frac = f ? fraction(v, view.ranges[c.key]) : undefined;
      return [cellText(v, c, config), v === null || v === "" ? null : typeof v === "number" ? v : String(v), frac === undefined ? null : Math.round(frac * 1000) / 1000];
    })),
    omitted: Math.max(0, view.rows.length - rows.length),
    total: view.rows.length,
  };
  const body = `<div class="card" style="padding:14px">
<div class="bar"><label class="sr" for="q">Search rows</label><input id="q" type="search" placeholder="Search rows"><span id="count" aria-live="polite" class="note" style="margin:0"></span></div>
<div class="scroll" tabindex="0" role="region" aria-label="Table, scrollable"><table><thead><tr id="head"></tr></thead><tbody id="body"></tbody></table></div>
<div class="bar" style="margin:12px 0 0"><button id="prev" type="button">Previous</button><span id="page" class="note" style="margin:0"></span><button id="next" type="button">Next</button></div>
</div>
<script type="application/json" id="vz-data">${scriptJson(data)}</script>`;
  const script = `var d=JSON.parse(document.getElementById('vz-data').textContent);
var PAGE=25,q='',sk=null,dir=1,pg=0;
var hay=d.rows.map(function(r){return r.map(function(c){return c[0]}).join(' ').toLowerCase()});
var idx=d.rows.map(function(_,i){return i});
var head=document.getElementById('head'),body=document.getElementById('body');
d.cols.forEach(function(c,i){var th=document.createElement('th');th.scope='col';if(c.n)th.className='n';th.setAttribute('aria-sort','none');
var b=document.createElement('button');b.type='button';b.textContent=c.label;var ar=document.createElement('span');ar.setAttribute('aria-hidden','true');b.appendChild(ar);
b.onclick=function(){if(sk===i)dir=-dir;else{sk=i;dir=1}pg=0;draw()};th.appendChild(b);head.appendChild(th)});
function cmp(a,b,i){var x=d.rows[a][i][1],y=d.rows[b][i][1];var ex=x===null,ey=y===null;if(ex||ey)return ex===ey?a-b:ex?1:-1;
var r=typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),undefined,{numeric:true,sensitivity:'base'});return r*dir||a-b}
function draw(){var t=q.trim().toLowerCase();var rows=idx.filter(function(i){return !t||hay[i].indexOf(t)>-1});
if(sk!==null)rows.sort(function(a,b){return cmp(a,b,sk)});
var pages=Math.max(1,Math.ceil(rows.length/PAGE));if(pg>=pages)pg=pages-1;
body.textContent='';rows.slice(pg*PAGE,pg*PAGE+PAGE).forEach(function(i){var tr=document.createElement('tr');
d.cols.forEach(function(c,j){var cell=d.rows[i][j];var td=document.createElement('td');if(c.n)td.className='n';
if(cell[2]!==null){if(c.fmt==='bars'){var b=document.createElement('span');b.className='b';b.style.width='calc('+(cell[2]*100)+'% - 6px)';td.appendChild(b)}else td.style.background='rgba(232,185,35,'+(0.08+cell[2]*0.4).toFixed(2)+')'}
var v=document.createElement('span');v.className='v';v.textContent=cell[0];td.appendChild(v);tr.appendChild(td)});body.appendChild(tr)});
Array.prototype.forEach.call(head.children,function(th,i){th.setAttribute('aria-sort',sk===i?(dir>0?'ascending':'descending'):'none');th.firstChild.lastChild.textContent=sk===i?(dir>0?'\\u2191':'\\u2193'):''});
document.getElementById('count').textContent=rows.length.toLocaleString()+' of '+d.total.toLocaleString()+' rows'+(d.omitted?' (the file holds the first '+(d.total-d.omitted).toLocaleString()+')':'');
document.getElementById('page').textContent='Page '+(pg+1)+' of '+pages;
document.getElementById('prev').disabled=pg===0;document.getElementById('next').disabled=pg>=pages-1}
document.getElementById('q').oninput=function(e){q=e.target.value;pg=0;draw()};
document.getElementById('prev').onclick=function(){pg--;draw()};document.getElementById('next').onclick=function(){pg++;draw()};
draw();`;
  return shell(doc, body, script);
}

function diagramPage(doc: VisualisationIR): string {
  const { svg, width } = renderDiagramSvg(doc);
  const inner = embeddableSvg(svg, width, "vz").replace(/style="[^"]*"/, 'style="display:block"');
  const nodes: Record<string, { label: string; description?: string; date?: string }> = {};
  for (const n of doc.nodes) {
    const x = getExtras(n);
    const date = x.dateLabel ?? x.date;
    nodes[n.id] = { label: n.label, ...(x.description ? { description: x.description } : {}), ...(date ? { date } : {}) };
  }
  const body = `<div class="card stage" id="stage" aria-label="${esc(doc.title)}, a diagram you can zoom and drag">
<div class="tools"><button type="button" id="zin" aria-label="Zoom in">+</button><button type="button" id="zout" aria-label="Zoom out">\u2212</button><button type="button" id="fit" aria-label="Fit to window" style="width:auto;padding:0 12px;font-size:13px">Fit</button></div>
<div class="pan" id="pan">${inner}</div></div>
<p class="note">Scroll or pinch to zoom, drag to move, hover an item for its details.</p>
<div class="tip" id="tip" hidden></div>
<script type="application/json" id="vz-data">${scriptJson({ nodes, w: width })}</script>`;
  const script = `var d=JSON.parse(document.getElementById('vz-data').textContent);
var stage=document.getElementById('stage'),pan=document.getElementById('pan'),tip=document.getElementById('tip');
var svg=pan.querySelector('svg');var W=svg.viewBox.baseVal.width,H=svg.viewBox.baseVal.height;svg.setAttribute('width',W);svg.setAttribute('height',H);
var s=1,x=0,y=0;function ap(){pan.style.transform='translate('+x+'px,'+y+'px) scale('+s+')'}
function fit(){var r=stage.getBoundingClientRect();s=Math.min(r.width/W,r.height/H,1.5);x=(r.width-W*s)/2;y=(r.height-H*s)/2;ap()}
function zoom(f,cx,cy){var r=stage.getBoundingClientRect();cx=cx==null?r.width/2:cx;cy=cy==null?r.height/2:cy;var n=Math.max(.1,Math.min(6,s*f));x=cx-(cx-x)*(n/s);y=cy-(cy-y)*(n/s);s=n;ap()}
fit();addEventListener('resize',fit);
document.getElementById('zin').onclick=function(){zoom(1.25)};document.getElementById('zout').onclick=function(){zoom(.8)};document.getElementById('fit').onclick=fit;
stage.addEventListener('wheel',function(e){e.preventDefault();var r=stage.getBoundingClientRect();zoom(e.deltaY<0?1.1:.91,e.clientX-r.left,e.clientY-r.top)},{passive:false});
var drag=null;stage.addEventListener('pointerdown',function(e){if(e.target.closest('.tools'))return;drag={x:e.clientX-x,y:e.clientY-y};stage.setPointerCapture(e.pointerId);stage.classList.add('drag');tip.hidden=true});
stage.addEventListener('pointermove',function(e){if(drag){x=e.clientX-drag.x;y=e.clientY-drag.y;ap();return}
var g=e.target.closest&&e.target.closest('[data-node]');var n=g&&d.nodes[g.getAttribute('data-node')];
if(!n||(!n.description&&!n.date)){tip.hidden=true;return}
tip.textContent='';var b=document.createElement('b');b.textContent=n.label;tip.appendChild(b);
[n.date,n.description].forEach(function(t){if(t){var p=document.createElement('span');p.textContent=t;p.style.display='block';tip.appendChild(p)}});
tip.hidden=false;tip.style.left=Math.min(e.clientX+14,innerWidth-300)+'px';tip.style.top=(e.clientY+14)+'px'});
stage.addEventListener('pointerup',function(){drag=null;stage.classList.remove('drag')});
stage.addEventListener('pointerleave',function(){tip.hidden=true});
stage.addEventListener('keydown',function(e){if(e.key==='+'||e.key==='=')zoom(1.25);else if(e.key==='-')zoom(.8);else if(e.key==='0')fit()});stage.tabIndex=0;`;
  return shell(doc, body, script);
}

/** The chart runtime is large, so it is loaded only when an interactive page is actually made. */
async function loadRuntime(): Promise<string> {
  return (await import("./runtime/runtime-source")).RUNTIME_SOURCE;
}

/** A single self-contained HTML page: the visualisation with hover, zoom, search or sort, whichever suits its kind. */
export async function interactiveHtml(doc: VisualisationIR): Promise<string> {
  if (doc.type === "chart") return chartPage(doc, await loadRuntime());
  if (doc.type === "dashboard") return dashboardPage(doc, await loadRuntime());
  if (doc.type === "table") return tablePage(doc);
  if (isEngineType(doc.type)) return diagramPage(doc);
  throw new Error("This kind of visualisation cannot be exported as an interactive page.");
}

export const interactiveExporter: Exporter = {
  id: "html-interactive",
  label: "Interactive HTML page",
  description: "One file that opens in any browser, offline, with hover, zoom or search. A snapshot; larger than the picture exports.",
  feature: "export.interactive",
  supports: drawable,
  async run(doc) {
    return { filename: `${slugify(doc.title)}-interactive.html`, blob: new Blob([await interactiveHtml(doc)], { type: "text/html" }) };
  },
};
