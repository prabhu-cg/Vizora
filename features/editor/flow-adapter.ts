import { MarkerType, type Edge, type Node } from "@xyflow/react";
import { connectionSides, rectOf } from "@/lib/engine/edges";
import { laneGeometry, sequenceGeometry, timelineGeometry, withLanePositions, SEQ } from "@/lib/engine";
import { hiddenNodeIds } from "@/lib/engine/ops";
import { mindTree } from "@/lib/engine/mindmap-tree";
import { COLOR_VAR, getColor, isDirected, isEngineType, isTreeType } from "@/lib/engine/semantics";
import type { VisualisationIR } from "@/types/visualisation";
import type { Selection } from "./context";
import { MESSAGE_MARKER } from "./message-edge";

export interface ItemData extends Record<string, unknown> {
  /** Only present for timeline cards. */
  side?: "before" | "after";
  /** Mind map: outward direction and number of children. */
  outward?: "left" | "right";
  childCount?: number;
  isRoot?: boolean;
  /** Sequence diagrams: where each message meets this participant's lifeline. */
  handles?: SeqHandle[];
}

export interface AxisData extends Record<string, unknown> {
  length: number;
  horizontal: boolean;
}

export interface SeqHandle {
  id: string;
  type: "source" | "target";
  /** Distance down from the top of the participant. */
  y: number;
}

export interface LaneData extends Record<string, unknown> {
  name: string;
  index: number;
  horizontal: boolean;
}

export const AXIS_ID = "__axis";
export const LANE_PREFIX = "__lane:";
/** Background decorations (the timeline axis, swimlane bands): drawn, never selected, edited or connected. */
export const isDecoration = (id: string) => id === AXIS_ID || id.startsWith(LANE_PREFIX);

const kindLabel = (n: { type: string; label: string }) => `${n.type}: ${n.label}`;

/**
 * IR → React Flow view model. Pure: React Flow never owns document state, it is
 * a projection of the IR plus transient drag positions and selection.
 */
export function toFlow(
  doc: VisualisationIR,
  selection: Selection,
  overrides: Readonly<Record<string, { x: number; y: number }>> = {},
): { nodes: Node<ItemData | AxisData | LaneData>[]; edges: Edge[] } {
  if (!isEngineType(doc.type)) return { nodes: [], edges: [] };
  const lanes = laneGeometry(doc);
  // With swimlanes a step's cross-axis position comes from its lane; only its place along the flow is its own.
  if (lanes) doc = withLanePositions(doc);
  const hidden = hiddenNodeIds(doc);
  const selectedNodes = new Set(selection.nodes);
  const selectedEdges = new Set(selection.edges);
  const tree = isTreeType(doc.type) ? mindTree(doc) : undefined;
  const geo = doc.type === "timeline" ? timelineGeometry(doc) : undefined;
  const seq = doc.type === "sequence" ? sequenceGeometry(doc) : undefined;
  const rootRect = tree?.rootId ? rectOf(tree.byId.get(tree.rootId)!) : undefined;
  const draggable = doc.type === "flowchart" || doc.type === "conceptmap";

  const nodes: Node<ItemData | AxisData | LaneData>[] = [];
  if (lanes) {
    const length = lanes.along.end - lanes.along.start;
    for (const b of lanes.bands) {
      nodes.push({
        id: `${LANE_PREFIX}${b.index}`,
        type: "lane",
        position: lanes.horizontal ? { x: lanes.along.start, y: b.start } : { x: b.start, y: lanes.along.start },
        width: lanes.horizontal ? length : b.size,
        height: lanes.horizontal ? b.size : length,
        data: { name: b.name, index: b.index, horizontal: lanes.horizontal },
        draggable: false,
        selectable: false,
        focusable: false,
        connectable: false,
        zIndex: -2,
      });
    }
  }
  if (geo) {
    const horizontal = doc.layout.direction !== "TB" && doc.layout.direction !== "BT";
    const { x1, y1, x2, y2 } = geo.axis;
    nodes.push({
      id: AXIS_ID,
      type: "axis",
      position: { x: Math.min(x1, x2), y: Math.min(y1, y2) },
      data: { length: horizontal ? Math.abs(x2 - x1) : Math.abs(y2 - y1), horizontal },
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: -1,
    });
  }

  for (const n of doc.nodes) {
    if (hidden.has(n.id)) continue;
    const r = rectOf(n);
    const data: ItemData = {};
    if (geo) data.side = geo.sides.get(n.id);
    if (seq) {
      const i = seq.participants.findIndex((p) => p.id === n.id);
      data.handles = seq.messages.flatMap((m): SeqHandle[] => [
        ...(m.from === i ? [{ id: `s${m.index}`, type: "source" as const, y: m.y }] : []),
        ...(m.to === i ? [{ id: `t${m.index}`, type: "target" as const, y: m.self ? m.y + SEQ.SELF_DROP : m.y }] : []),
      ]);
    }
    if (tree) {
      data.childCount = tree.children.get(n.id)?.length ?? 0;
      data.isRoot = n.id === tree.rootId;
      data.outward = rootRect && r.x + r.width / 2 < rootRect.x + rootRect.width / 2 ? "left" : "right";
    }
    nodes.push({
      id: n.id,
      type: "item",
      position: overrides[n.id] ?? n.position,
      width: r.width,
      height: r.height,
      data: { ...data, node: n } as ItemData,
      selected: selectedNodes.has(n.id),
      draggable,
      connectable: draggable,
      ariaLabel: kindLabel(n),
    });
  }

  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const edges: Edge[] = [];
  if (seq) {
    const ids = seq.participants.map((p) => p.id);
    for (const m of seq.messages) {
      const a = byId.get(ids[m.from]!), b = byId.get(ids[m.to]!);
      edges.push({
        id: m.edgeId,
        source: ids[m.from]!,
        target: ids[m.to]!,
        sourceHandle: `s${m.index}`,
        targetHandle: `t${m.index}`,
        type: "message",
        label: m.label,
        data: { reply: m.reply, self: m.self },
        selected: selectedEdges.has(m.edgeId),
        markerEnd: MESSAGE_MARKER("var(--foreground)"),
        ariaLabel: `${m.reply ? "Reply" : "Message"} ${m.index + 1}: ${a?.label ?? "?"} to ${b?.label ?? "?"}${m.label ? `: ${m.label}` : ""}`,
        interactionWidth: 24,
      });
    }
  } else if (doc.type !== "timeline") {
    for (const e of doc.edges) {
      const a = byId.get(e.source), b = byId.get(e.target);
      if (!a || !b || hidden.has(a.id) || hidden.has(b.id)) continue;
      const ra = { ...rectOf(a), ...(overrides[a.id] ?? {}) };
      const rb = { ...rectOf(b), ...(overrides[b.id] ?? {}) };
      const sides = connectionSides(ra, rb);
      const org = doc.type === "orgchart";
      // In swimlanes the flow runs one way, so connect side to side (or top to bottom) with elbows instead of arcs across lanes.
      const laneFlow = lanes && (lanes.horizontal ? rb.x >= ra.x + ra.width : rb.y >= ra.y + ra.height);
      const colourKey = doc.type === "mindmap" ? getColor(b) : "default";
      const colour = doc.type === "mindmap" ? COLOR_VAR[colourKey === "default" ? "grey" : colourKey] : org ? "var(--input)" : "var(--muted-foreground)";
      edges.push({
        id: e.id,
        source: e.source,
        target: e.target,
        // Reporting lines run from the bottom of a manager to the top of each report, with rounded elbows.
        ...(org ? { type: "smoothstep", sourceHandle: "bottom", targetHandle: "top", pathOptions: { borderRadius: 12 } } : laneFlow ? { type: "smoothstep", sourceHandle: lanes!.horizontal ? "right" : "bottom", targetHandle: lanes!.horizontal ? "left" : "top", pathOptions: { borderRadius: 10 } } : { sourceHandle: sides.source, targetHandle: sides.target }),
        label: e.label,
        selected: selectedEdges.has(e.id),
        ariaLabel: `${e.label ? `${e.label}: ` : ""}${a.label} to ${b.label}`,
        style: { stroke: colour, strokeWidth: doc.type === "mindmap" ? 2.2 : 1.6 },
        ...(isDirected(e, doc.type) ? { markerEnd: { type: MarkerType.ArrowClosed, color: colour, width: 18, height: 18 } } : {}),
        labelStyle: { fill: "var(--body)", fontSize: 12, fontFamily: "var(--font-sans)" },
        labelBgStyle: { fill: "var(--card)", stroke: "var(--border-strong)" },
        labelBgPadding: [8, 4],
        labelBgBorderRadius: 11,
        interactionWidth: 24,
      });
    }
  }
  return { nodes, edges };
}
