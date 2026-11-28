import { createId } from "@/lib/utils/id";
import type { IREdge, IRNode, VisualisationIR } from "@/types/visualisation";

/**
 * Sequence diagrams: participants across the top, each with a lifeline, and
 * messages between them from top to bottom in time order.
 *
 * Participants are the nodes (their order is their order on the page); messages
 * are the edges (their order is time order). Everything else is derived, so a
 * message can never be drawn out of order or off its lifeline.
 */
export const SEQ = {
  HEAD: 52,
  ROW: 56,
  TOP_PAD: 34,
  BOTTOM_PAD: 36,
  MIN_GAP: 170,
  /** A message to oneself loops out to the right and back, this far apart vertically. */
  SELF_DROP: 24,
  SELF_OUT: 44,
  CHAR_W: 6.8,
} as const;

export const MAX_MESSAGES = 300;

const widthOf = (n: IRNode) => n.size?.width ?? 140;

export interface SeqMessage {
  edgeId: string;
  /** Position in time, from 0. */
  index: number;
  from: number;
  to: number;
  self: boolean;
  reply: boolean;
  label: string;
  /** Where its line sits down the page. */
  y: number;
}

export interface SeqGeometry {
  participants: { id: string; x: number; width: number }[];
  messages: SeqMessage[];
  /** Height of every participant's box and lifeline together. */
  height: number;
  width: number;
}

export const isReply = (e: IREdge) => e.data?.reply === true;

export function sequenceGeometry(doc: Pick<VisualisationIR, "nodes" | "edges">): SeqGeometry {
  const ps = doc.nodes;
  const at = new Map(ps.map((n, i) => [n.id, i]));
  const valid = doc.edges.filter((e) => at.has(e.source) && at.has(e.target));
  // Space each pair of neighbours needs: for the boxes, and for the longest message label crossing the gap.
  const gap = ps.slice(1).map((n, i) => Math.max(SEQ.MIN_GAP, widthOf(ps[i]!) / 2 + widthOf(n) / 2 + 40));
  for (const e of valid) {
    const a = at.get(e.source)!, b = at.get(e.target)!;
    const need = (e.label?.length ?? 0) * SEQ.CHAR_W + 48;
    if (a === b) {
      if (gap[a] !== undefined) gap[a] = Math.max(gap[a]!, SEQ.SELF_OUT + need);
      continue;
    }
    const lo = Math.min(a, b), hi = Math.max(a, b);
    for (let g = lo; g < hi; g++) gap[g] = Math.max(gap[g]!, need / (hi - lo));
  }
  const participants: SeqGeometry["participants"] = [];
  let x = widthOf(ps[0] ?? { size: undefined } as IRNode) / 2;
  ps.forEach((n, i) => {
    participants.push({ id: n.id, x, width: widthOf(n) });
    x += gap[i] ?? 0;
  });
  const top = SEQ.HEAD + SEQ.TOP_PAD;
  // Each message gets a row; a message to oneself loops downwards, so the row after it starts lower.
  let y = top;
  const messages = valid.map<SeqMessage>((e, index) => {
    const from = at.get(e.source)!, to = at.get(e.target)!;
    const m: SeqMessage = { edgeId: e.id, index, from, to, self: from === to, reply: isReply(e), label: e.label ?? "", y };
    y += SEQ.ROW + (m.self ? SEQ.SELF_DROP : 0);
    return m;
  });
  const height = Math.max(y, top + SEQ.ROW) + SEQ.BOTTOM_PAD - SEQ.ROW / 2;
  const last = participants[participants.length - 1];
  const rightPad = last && messages.some((m) => m.self && m.from === participants.length - 1) ? SEQ.SELF_OUT + 140 : 0;
  return { participants, messages, height, width: last ? last.x + last.width / 2 + rightPad : 0 };
}

/** Add a message at the end. A message from a participant to itself is allowed. */
export function addMessage(doc: VisualisationIR, opts: { from: string; to: string; label?: string; reply?: boolean }): { doc: VisualisationIR; id: string } {
  if (doc.type !== "sequence" || doc.edges.length >= MAX_MESSAGES) return { doc, id: "" };
  const ids = new Set(doc.nodes.map((n) => n.id));
  if (!ids.has(opts.from) || !ids.has(opts.to)) return { doc, id: "" };
  const id = createId();
  const edge: IREdge = { id, source: opts.from, target: opts.to, label: (opts.label?.trim() || "Message").slice(0, 500), ...(opts.reply ? { data: { reply: true } } : {}) };
  return { doc: { ...doc, edges: [...doc.edges, edge] }, id };
}

/** Move a message earlier or later in time. */
export function moveMessage(doc: VisualisationIR, id: string, delta: -1 | 1): VisualisationIR {
  const i = doc.edges.findIndex((e) => e.id === id), j = i + delta;
  if (doc.type !== "sequence" || i === -1 || j < 0 || j >= doc.edges.length) return doc;
  const edges = [...doc.edges];
  [edges[i], edges[j]] = [edges[j]!, edges[i]!];
  return { ...doc, edges };
}

/** Show a message as a reply (dashed line) or a call (solid). */
export function setReply(doc: VisualisationIR, id: string, reply: boolean): VisualisationIR {
  if (doc.type !== "sequence") return doc;
  let changed = false;
  const edges = doc.edges.map((e) => {
    if (e.id !== id || isReply(e) === reply) return e;
    changed = true;
    const data = { ...(e.data ?? {}) };
    if (reply) data.reply = true;
    else delete data.reply;
    return { ...e, data: Object.keys(data).length ? data : undefined };
  });
  return changed ? { ...doc, edges } : doc;
}

/** Change who sends and who receives a message. */
export function setMessageEnds(doc: VisualisationIR, id: string, ends: { from?: string; to?: string }): VisualisationIR {
  if (doc.type !== "sequence") return doc;
  const ids = new Set(doc.nodes.map((n) => n.id));
  let changed = false;
  const edges = doc.edges.map((e) => {
    if (e.id !== id) return e;
    const source = ends.from && ids.has(ends.from) ? ends.from : e.source;
    const target = ends.to && ids.has(ends.to) ? ends.to : e.target;
    if (source === e.source && target === e.target) return e;
    changed = true;
    return { ...e, source, target };
  });
  return changed ? { ...doc, edges } : doc;
}

/** Move a participant left or right on the page. */
export function moveParticipant(doc: VisualisationIR, id: string, delta: -1 | 1): VisualisationIR {
  const i = doc.nodes.findIndex((n) => n.id === id), j = i + delta;
  if (doc.type !== "sequence" || i === -1 || j < 0 || j >= doc.nodes.length) return doc;
  const nodes = [...doc.nodes];
  [nodes[i], nodes[j]] = [nodes[j]!, nodes[i]!];
  return { ...doc, nodes };
}

export function canMoveParticipant(doc: VisualisationIR, id: string, delta: -1 | 1): boolean {
  const i = doc.nodes.findIndex((n) => n.id === id);
  return doc.type === "sequence" && i !== -1 && i + delta >= 0 && i + delta < doc.nodes.length;
}
