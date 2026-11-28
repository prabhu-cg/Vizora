import type { Cell, Dataset, VisualisationIR } from "@/types/visualisation";
import { graphToDocument } from "./build";
import { GraphBuilder } from "./interpret/graph-builder";
import { sortKeyOf } from "./interpret/dates";
import { MAX_ITEMS, type SemanticGraph, type Warning } from "./interpret/types";
import { CATEGORY_CYCLE } from "./semantics";

/**
 * Build a diagram from the rows of a table. Each type reads certain columns:
 *
 *  - org chart:    a name, who they report to, and (optionally) their role
 *  - mind map:     a label and its parent
 *  - timeline:     an event, its date, and (optionally) a description and category
 *  - flowchart:    a step, the step that follows, and (optionally) a label for the arrow
 *  - concept map:  a concept, a related concept, and (optionally) the relationship
 *  - sequence:     a sender, a receiver, and (optionally) the message and whether it is a reply
 *
 * It copies what it reads; the diagram is not linked back to the table.
 */
export const FROM_TABLE_TYPES = ["orgchart", "mindmap", "timeline", "flowchart", "conceptmap", "sequence"] as const;
export type FromTableType = (typeof FROM_TABLE_TYPES)[number];

export interface FieldSpec {
  key: string;
  label: string;
  required: boolean;
  hint: string;
  /** Header words that suggest this column. */
  match: RegExp;
}

export const FROM_TABLE_FIELDS: Record<FromTableType, FieldSpec[]> = {
  orgchart: [
    { key: "name", label: "Name", required: true, hint: "One row per person or team.", match: /^(name|employee|person|member|full ?name|team|staff)$/i },
    { key: "parent", label: "Reports to", required: true, hint: "The name of their manager. Leave blank for the head.", match: /(manager|reports? ?to|supervisor|boss|parent|lead|line ?manager)/i },
    { key: "role", label: "Role or title", required: false, hint: "Shown under the name.", match: /(role|title|position|job|function)/i },
  ],
  mindmap: [
    { key: "label", label: "Label", required: true, hint: "The text of each branch.", match: /^(label|name|topic|item|idea|title|branch|node)$/i },
    { key: "parent", label: "Parent", required: true, hint: "The label it hangs under. Leave blank for the central topic.", match: /(parent|under|belongs|group|category|branch of)/i },
  ],
  timeline: [
    { key: "label", label: "Event", required: true, hint: "What happened.", match: /^(event|title|name|milestone|task|what|label|activity)$/i },
    { key: "date", label: "Date", required: true, hint: "When it happened.", match: /(date|when|start|day|time|deadline|due)/i },
    { key: "description", label: "Description", required: false, hint: "Shown on the card.", match: /(desc|detail|note|summary|comment)/i },
    { key: "category", label: "Category", required: false, hint: "Used to colour events.", match: /(categor|type|team|owner|phase|stream)/i },
  ],
  flowchart: [
    { key: "step", label: "Step", required: true, hint: "A step in the process.", match: /^(step|from|source|stage|activity|task|node|current)$/i },
    { key: "next", label: "Next step", required: true, hint: "The step that follows it. One row per arrow.", match: /(next|to|target|then|follows|destination|goes ?to)/i },
    { key: "label", label: "Arrow label", required: false, hint: "Such as Yes or No.", match: /(label|condition|answer|outcome|when|if)/i },
  ],
  conceptmap: [
    { key: "from", label: "Concept", required: true, hint: "One concept.", match: /^(from|concept|source|subject|a|item|term)$/i },
    { key: "to", label: "Related concept", required: true, hint: "What it connects to.", match: /(^to$|related|target|object|b|connects)/i },
    { key: "relation", label: "Relationship", required: false, hint: "Written on the link, such as “causes”.", match: /(relation|link|label|verb|predicate|how)/i },
  ],
  sequence: [
    { key: "from", label: "Sender", required: true, hint: "Who sends the message.", match: /^(from|sender|source|caller|actor|participant)$/i },
    { key: "to", label: "Receiver", required: true, hint: "Who receives it.", match: /(^to$|receiver|target|callee|recipient|destination)/i },
    { key: "text", label: "Message", required: false, hint: "What is sent.", match: /(message|text|action|call|request|label|what|description)/i },
    { key: "reply", label: "Reply marker", required: false, hint: "A column saying “reply” (or “return”, “response”) for replies.", match: /(type|kind|reply|direction|style)/i },
  ],
};

export type Mapping = Record<string, string | undefined>;

export interface FromTablePlan {
  doc?: VisualisationIR;
  warnings: Warning[];
  /** One plain sentence on what was built, such as "An org chart of 12 people". */
  summary: string;
  /** Rows used for the diagram, out of all rows. */
  rowsUsed: number;
}

const MAX_ROWS = 5000;
// A Yes/No column arrives as true/false; written back as Yes and No, which is what the person typed.
const clean = (c: Cell | undefined): string => (c === null || c === undefined ? "" : typeof c === "boolean" ? (c ? "Yes" : "No") : String(c).replace(/\s+/g, " ").trim());
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Which columns look like each field of a diagram type, by header. Each column is used once. */
export function suggestMapping(dataset: Pick<Dataset, "columns">, type: FromTableType): Mapping {
  const used = new Set<string>();
  const out: Mapping = {};
  for (const f of FROM_TABLE_FIELDS[type]) {
    const hit = dataset.columns.find((c) => !used.has(c.key) && (f.match.test(c.label) || f.match.test(c.key)));
    if (hit) {
      used.add(hit.key);
      out[f.key] = hit.key;
    }
  }
  // A required field with no header match falls back to the first unused column, so there is always a starting point.
  for (const f of FROM_TABLE_FIELDS[type]) {
    if (f.required && !out[f.key]) {
      const next = dataset.columns.find((c) => !used.has(c.key));
      if (next) {
        used.add(next.key);
        out[f.key] = next.key;
      }
    }
  }
  return out;
}

/** The diagram types this table looks suited to, best first, each with the reason. */
export function suggestTypes(dataset: Pick<Dataset, "columns" | "rows">): { type: FromTableType; reason: string }[] {
  const has = (type: FromTableType, key: string) => dataset.columns.some((c) => FROM_TABLE_FIELDS[type].find((f) => f.key === key)!.match.test(c.label));
  const out: { type: FromTableType; score: number; reason: string }[] = [];
  if (has("orgchart", "parent") && has("orgchart", "name")) out.push({ type: "orgchart", score: 3, reason: "It has a name column and a “reports to” column." });
  if (dataset.columns.some((c) => c.type === "date") && dataset.columns.some((c) => c.type === "string")) out.push({ type: "timeline", score: 2, reason: "It has dates next to text." });
  if (has("sequence", "from") && has("sequence", "to") && has("sequence", "text")) out.push({ type: "sequence", score: 2.5, reason: "It has a sender, a receiver and a message." });
  if (has("flowchart", "step") && has("flowchart", "next")) out.push({ type: "flowchart", score: 1.5, reason: "It has a step column and a “next” column." });
  if (has("mindmap", "parent") && has("mindmap", "label")) out.push({ type: "mindmap", score: 1.2, reason: "It has labels and a parent for each." });
  if (has("conceptmap", "from") && has("conceptmap", "to")) out.push({ type: "conceptmap", score: 1, reason: "It has two columns of related things." });
  const ranked = out.sort((a, b) => b.score - a.score).map(({ type, reason }) => ({ type, reason }));
  const listed = new Set(ranked.map((r) => r.type));
  return [...ranked, ...FROM_TABLE_TYPES.filter((t) => !listed.has(t)).map((type) => ({ type, reason: "" }))];
}

export const missingFields = (type: FromTableType, mapping: Mapping): string[] =>
  FROM_TABLE_FIELDS[type].filter((f) => f.required && !mapping[f.key]).map((f) => f.label);

/** Parent → child hierarchy from rows, shared by org charts and mind maps. */
function buildTree(rows: Record<string, Cell>[], m: Mapping, kind: "orgchart" | "mindmap", g: GraphBuilder, nameKey: string, parentKey: string, roleKey?: string, descKey?: string) {
  const ids = new Map<string, string>(); // lower-case name → node id
  const labels = new Map<string, string>(); // lower-case name → name as typed
  const parentOf = new Map<string, string>();
  const roles = new Map<string, string>();
  let repeated = 0, selfReports = 0, unnamed = 0;
  for (const r of rows) {
    const name = clean(r[nameKey]);
    if (!name) { unnamed++; continue; }
    const k = name.toLowerCase();
    if (labels.has(k)) { repeated++; continue; }
    labels.set(k, name);
    const parent = clean(r[parentKey]);
    if (parent && parent.toLowerCase() !== k) parentOf.set(k, parent.toLowerCase());
    else if (parent) selfReports++;
    const role = clean(r[roleKey ?? ""] ?? null) || clean(r[descKey ?? ""] ?? null);
    if (role) roles.set(k, role);
  }
  if (unnamed) g.warn("blank-name", `${plural(unnamed, "row")} had no name and ${unnamed === 1 ? "was" : "were"} skipped.`);
  if (repeated) g.warn("repeated-name", `${plural(repeated, "name appears", "names appear")} more than once. Only the first row for each is used.`);
  if (selfReports) g.warn("self-report", `${plural(selfReports, "row")} named the person themselves as their manager, so ${selfReports === 1 ? "it was" : "they were"} treated as the top.`);

  // A manager who is not listed as a person is added, so nobody is dropped.
  let missing = 0;
  for (const p of [...parentOf.values()]) {
    if (!labels.has(p)) {
      labels.set(p, p.replace(/\b\w/g, (c) => c.toUpperCase()));
      missing++;
    }
  }
  if (missing) g.warn("missing-manager", `${missing === 1 ? "A manager is" : `${missing.toLocaleString()} managers are`} named in the table but ${missing === 1 ? "has" : "have"} no row of their own, so ${missing === 1 ? "a box was" : "boxes were"} added for ${missing === 1 ? "them" : "them"}.`);

  // Break loops: follow each chain up; if it returns to itself, cut the link that closes it.
  let loops = 0;
  for (const start of labels.keys()) {
    const seen = new Set<string>([start]);
    let cur = start;
    for (let p = parentOf.get(cur); p; p = parentOf.get(cur)) {
      if (seen.has(p)) {
        parentOf.delete(cur);
        loops++;
        break;
      }
      seen.add(p);
      cur = p;
    }
  }
  if (loops) g.warn("loop", `${plural(loops, "reporting loop")} (people who report to each other, directly or through others) ${loops === 1 ? "was" : "were"} broken, so ${loops === 1 ? "one person is" : "some people are"} shown at the top.`);

  const roots = [...labels.keys()].filter((k) => !parentOf.has(k));
  let top: string | undefined;
  if (roots.length > 1) {
    top = g.add({ kind: "topic", label: kind === "orgchart" ? "Organisation" : "Topics", structural: true }).id;
    g.warn("no-head", kind === "orgchart" ? `${plural(roots.length, "person", "people")} have no manager, so a box called “Organisation” was added above them. Rename it, or fill in who they report to.` : `${plural(roots.length, "item")} have no parent, so a box called “Topics” was added above them. Rename it, or fill in their parents.`);
  }
  const order = [...labels.keys()];
  // Mind maps: each top-level branch gets its own colour, and everything beneath it follows. (Memoised: rows may list a child before its parent.)
  let nextBranch = 0;
  const branchColour = new Map<string, number>();
  const colourIndex = (k: string): number | undefined => {
    const hit = branchColour.get(k);
    if (hit !== undefined) return hit;
    const p = parentOf.get(k);
    let idx: number | undefined;
    if (!p) idx = top ? nextBranch++ : undefined;
    else if (!parentOf.has(p) && !top) idx = nextBranch++;
    else idx = colourIndex(p);
    if (idx !== undefined) branchColour.set(k, idx);
    return idx;
  };
  for (const k of order) {
    if (g.items.length >= MAX_ITEMS) { g.warn("truncated", `Only the first ${MAX_ITEMS} rows were used.`); break; }
    const isRoot = !parentOf.has(k);
    const item = g.add({
      kind: roots.length === 1 && isRoot ? "topic" : "branch",
      label: labels.get(k)!,
      ...(roles.has(k) ? { description: roles.get(k) } : {}),
    });
    ids.set(k, item.id);
    if (kind === "mindmap") {
      const c = colourIndex(k);
      if (c !== undefined) item.color = CATEGORY_CYCLE[c % CATEGORY_CYCLE.length]!;
    }
  }
  for (const k of order) {
    const id = ids.get(k);
    if (!id) continue;
    const p = parentOf.get(k);
    if (p && ids.get(p)) g.link(ids.get(p)!, id, undefined, false);
    else if (top && isRootId(k, parentOf)) g.link(top, id, undefined, false);
  }
  void m;
}
const isRootId = (k: string, parentOf: Map<string, string>) => !parentOf.has(k);

export function planFromTable(dataset: Dataset, type: FromTableType, mapping: Mapping, title?: string): FromTablePlan {
  const g = new GraphBuilder();
  const rows = dataset.rows.slice(0, MAX_ROWS);
  const absent = missingFields(type, mapping);
  if (absent.length) return { warnings: [], summary: `Choose a column for ${absent.join(" and ")} to see the diagram.`, rowsUsed: 0 };
  if (dataset.rows.length > MAX_ROWS) g.warn("rows", `Only the first ${MAX_ROWS.toLocaleString()} rows were read.`);
  const col = (k: string): string => mapping[k] ?? "";
  const cell = (r: Record<string, Cell>, k: string) => clean(r[col(k)] ?? null);
  const name = title?.trim() || `${dataset.name} (${{ orgchart: "org chart", mindmap: "mind map", timeline: "timeline", flowchart: "flowchart", conceptmap: "concept map", sequence: "sequence diagram" }[type]})`;
  let layoutHint: SemanticGraph["layoutHint"];
  let summary = "";

  if (type === "orgchart" || type === "mindmap") {
    buildTree(rows, mapping, type, g, col(type === "orgchart" ? "name" : "label"), col("parent"), type === "orgchart" ? col("role") : undefined);
    const people = g.items.filter((i) => !i.structural).length;
    summary = type === "orgchart" ? `An org chart of ${plural(people, "person", "people")}.` : `A mind map of ${plural(people, "item")}.`;
    layoutHint = type === "orgchart" ? { algorithm: "tree", direction: "TB" } : { algorithm: "tree", direction: "LR" };
  } else if (type === "timeline") {
    const events: { label: string; date?: string; sort?: number; description?: string; category?: string; i: number }[] = [];
    let undated = 0, blank = 0;
    rows.forEach((r, i) => {
      const label = cell(r, "label");
      if (!label) { blank++; return; }
      // Date columns arrive as ISO text (2026-03-10, 2026-03 or 2026); anything else cannot be placed in time.
      const iso = /^(\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|\d{4})(?!\d)/.exec(cell(r, "date"))?.[1];
      const sort = iso ? sortKeyOf(iso) : undefined;
      if (sort === undefined) undated++;
      events.push({ label, date: sort === undefined ? undefined : iso, sort, description: mapping.description ? cell(r, "description") : undefined, category: mapping.category ? cell(r, "category") : undefined, i });
    });
    if (blank) g.warn("blank-event", `${plural(blank, "row")} had no event name and ${blank === 1 ? "was" : "were"} skipped.`);
    if (undated) g.warn("undated", `${plural(undated, "event")} had no readable date, so ${undated === 1 ? "it was" : "they were"} placed at the end in the order given.`);
    events.sort((a, b) => (a.sort ?? Infinity) - (b.sort ?? Infinity) || a.i - b.i);
    const cats = [...new Set(events.map((e) => e.category).filter(Boolean))] as string[];
    for (const e of events) {
      if (g.items.length >= MAX_ITEMS) { g.warn("truncated", `Only the first ${MAX_ITEMS} events were used.`); break; }
      g.add({ kind: "event", label: e.label, ...(e.date ? { date: e.date } : {}), ...(e.description ? { description: e.description } : {}), ...(e.category ? { category: e.category, color: CATEGORY_CYCLE[cats.indexOf(e.category) % CATEGORY_CYCLE.length] } : {}) });
    }
    summary = `A timeline of ${plural(g.items.length, "event")}.`;
    layoutHint = { algorithm: "linear", direction: "LR" };
  } else if (type === "flowchart" || type === "conceptmap") {
    const [aKey, bKey, lKey] = type === "flowchart" ? ["step", "next", "label"] : ["from", "to", "relation"];
    const ids = new Map<string, string>();
    const node = (label: string) => {
      const k = label.toLowerCase();
      let id = ids.get(k);
      if (!id) {
        if (g.items.length >= MAX_ITEMS) return undefined;
        id = g.add({ kind: type === "flowchart" ? "process" : "concept", label }).id;
        ids.set(k, id);
      }
      return id;
    };
    let blank = 0, self = 0;
    for (const r of rows) {
      const a = cell(r, aKey), b = cell(r, bKey);
      if (!a) { blank++; continue; }
      const from = node(a);
      if (b) {
        const to = node(b);
        if (from && to && from === to) { self++; continue; }
        if (from && to) g.link(from, to, mapping[lKey] ? cell(r, lKey) || undefined : undefined);
      }
    }
    if (blank) g.warn("blank-step", `${plural(blank, "row")} had no ${type === "flowchart" ? "step" : "concept"} and ${blank === 1 ? "was" : "were"} skipped.`);
    if (self) g.warn("self-link", `${plural(self, "row")} pointed at ${self === 1 ? "itself" : "themselves"} and ${self === 1 ? "was" : "were"} skipped.`);
    if (g.items.length >= MAX_ITEMS) g.warn("truncated", `Only the first ${MAX_ITEMS} items were used.`);
    if (type === "flowchart") {
      // Shapes from structure: a step that branches asks a question, a lone entry is the start, dead ends are ends.
      const out = new Map<string, number>(), inn = new Map<string, number>();
      for (const l of g.links) { out.set(l.from, (out.get(l.from) ?? 0) + 1); inn.set(l.to, (inn.get(l.to) ?? 0) + 1); }
      const entries = g.items.filter((i) => !inn.has(i.id)), exits = g.items.filter((i) => !out.has(i.id));
      for (const i of g.items) if ((out.get(i.id) ?? 0) >= 2) i.kind = "decision";
      if (entries.length === 1 && entries[0]!.kind !== "decision") entries[0]!.kind = "start";
      if (exits.length === 1 && exits[0]!.kind !== "decision") exits[0]!.kind = "end";
      const decisions = g.items.filter((i) => i.kind === "decision").length;
      summary = `A flowchart of ${plural(g.items.length, "step")} and ${plural(g.links.length, "arrow")}${decisions ? `, with ${plural(decisions, "decision")} where a step leads to more than one next step` : ""}.`;
      layoutHint = { algorithm: "layered", direction: "TB" };
    } else {
      summary = `A concept map of ${plural(g.items.length, "concept")} and ${plural(g.links.length, "link")}.`;
      layoutHint = { algorithm: "layered", direction: "TB" };
    }
  } else {
    // sequence
    const ids = new Map<string, string>();
    const participant = (label: string) => {
      const k = label.toLowerCase();
      let id = ids.get(k);
      if (!id) {
        id = g.add({ kind: "participant", label }).id;
        ids.set(k, id);
      }
      return id;
    };
    let blank = 0, count = 0;
    for (const r of rows) {
      const a = cell(r, "from"), b = cell(r, "to");
      if (!a || !b) { blank++; continue; }
      if (count >= 300) { g.warn("truncated", "Only the first 300 messages were used."); break; }
      const reply = mapping.reply ? /^(reply|return|response|respond|answer|back)/i.test(cell(r, "reply")) : false;
      g.links.push({ from: participant(a), to: participant(b), ...(mapping.text && cell(r, "text") ? { label: cell(r, "text") } : {}), ...(reply ? { reply: true } : {}) });
      count++;
    }
    if (blank) g.warn("blank-message", `${plural(blank, "row")} had no sender or receiver and ${blank === 1 ? "was" : "were"} skipped.`);
    summary = `A sequence diagram of ${plural(count, "message")} between ${plural(g.items.length, "participant")}, in row order.`;
    layoutHint = { algorithm: "linear", direction: "TB" };
  }

  if (g.items.length === 0) return { warnings: g.warnings, summary: "No rows could be turned into a diagram with these columns.", rowsUsed: 0 };
  const graph: SemanticGraph = g.graph(type, name, layoutHint);
  const doc = graphToDocument(graph);
  const withOrigin: VisualisationIR = {
    ...doc,
    configuration: { options: { ...doc.configuration.options, derivedFrom: { dataset: dataset.name, rows: dataset.rows.length, columns: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)) as Record<string, string> } } },
  };
  return { doc: withOrigin, warnings: g.warnings, summary, rowsUsed: rows.length };
}
