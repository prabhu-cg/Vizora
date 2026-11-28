"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addMessage as addMessageOp, addNode, applyLayout, assignLane, canDelete, isReply, isTreeType, moveMessage as moveMessageOp, moveParticipant as moveParticipantOp, setReply, deleteEdges, deleteNodes, duplicateNodes, moveNodes, connect, toggleCollapse, updateNode } from "@/lib/engine";
import { mindTree } from "@/lib/engine/mindmap-tree";
import type { UpdateOptions } from "@/features/visualisation/use-visualisation-editor";
import type { IRViewport, VisualisationIR } from "@/types/visualisation";
import { EMPTY_SELECTION, liveSelection, type EditorContextValue, type Selection } from "./context";

type Update = (updater: (d: VisualisationIR) => VisualisationIR, options?: UpdateOptions) => void;

/**
 * Selection, in-place editing and the add/remove/duplicate commands, shared by
 * the canvas, toolbar, inspector and keyboard shortcuts so they cannot drift.
 */
export function useEditorSession(doc: VisualisationIR, update: Update) {
  const [rawSelection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  const [editingId, setEditingId] = useState<string>();
  const selection = useMemo(() => liveSelection(doc, rawSelection), [doc, rawSelection]);
  const docRef = useRef(doc);
  const selRef = useRef(selection);
  // Commands read the latest committed values, so they stay stable between renders.
  useEffect(() => {
    docRef.current = doc;
    selRef.current = selection;
  });

  /** Messages change how much room participants need, so lay the diagram out again. */
  const settleSequence = (d: VisualisationIR) => applyLayout(d);

  const only = () => (selRef.current.nodes.length === 1 && selRef.current.edges.length === 0 ? selRef.current.nodes[0] : undefined);

  const focusNew = useCallback((id: string) => {
    if (!id) return;
    setSelection({ nodes: [id], edges: [] });
    setEditingId(id);
  }, []);

  const apply = useCallback(
    (next: VisualisationIR, options?: UpdateOptions) => {
      update(() => next, options);
    },
    [update],
  );

  const add = useCallback(
    (kind?: string, from?: string, position?: { x: number; y: number }) => {
      const r = addNode(docRef.current, { kind, from: from ?? (position ? undefined : only()), position });
      if (r.doc !== docRef.current) {
        apply(r.doc);
        focusNew(r.id);
      }
    },
    [apply, focusNew],
  );

  /** A message from the selected participant (or the last one) to the next, or to itself if it is the only one. */
  const addMessage = useCallback(
    (from?: string, to?: string) => {
      const d = docRef.current;
      if (d.type !== "sequence" || d.nodes.length === 0) return;
      const ids = d.nodes.map((n) => n.id);
      const a = from ?? only() ?? ids[ids.length - 1]!;
      const i = ids.indexOf(a);
      const b = to ?? ids[(i + 1) % ids.length]!;
      const r = addMessageOp(d, { from: a, to: b });
      if (r.doc !== d) {
        apply(settleSequence(r.doc));
        setSelection({ nodes: [], edges: [r.id] });
      }
    },
    [apply],
  );

  const addFirst = useCallback(() => add(isTreeType(docRef.current.type) ? "topic" : undefined, undefined), [add]);
  const addChildOf = useCallback((id: string) => add(undefined, id), [add]);

  const addSibling = useCallback(() => {
    const id = only();
    const d = docRef.current;
    if (!id || !isTreeType(d.type)) return;
    const parent = mindTree(d).parent.get(id);
    if (parent) add(undefined, parent);
  }, [add]);

  const remove = useCallback(() => {
    const d = docRef.current;
    const s = selRef.current;
    let next = d;
    if (s.edges.length) next = deleteEdges(next, s.edges);
    if (s.nodes.length && canDelete(next, s.nodes)) next = deleteNodes(next, s.nodes);
    if (next !== d) {
      apply(next);
      setSelection(EMPTY_SELECTION);
      setEditingId(undefined);
    }
  }, [apply]);

  const duplicate = useCallback(() => {
    const s = selRef.current;
    if (!s.nodes.length) return;
    const r = duplicateNodes(docRef.current, s.nodes);
    if (r.ids.length) {
      apply(r.doc);
      setSelection({ nodes: r.ids, edges: [] });
    }
  }, [apply]);

  const selectAll = useCallback(() => setSelection({ nodes: docRef.current.nodes.map((n) => n.id), edges: [] }), []);

  const ctx: EditorContextValue = {
    doc,
    selection,
    editingId,
    setSelection,
    startEdit: (id) => {
      setSelection({ nodes: [id], edges: [] });
      setEditingId(id);
    },
    commitLabel: (id, label) => {
      setEditingId(undefined);
      update((d) => updateNode(d, id, { label }), { coalesceKey: `label:${id}` });
    },
    cancelEdit: () => setEditingId(undefined),
    toggleCollapse: (id) => update((d) => toggleCollapse(d, id)),
    addChildOf,
    addFirst,
    addItem: ({ kind, from, position }) => add(kind, from, position),
    addSibling,
    addMessage,
    moveMessage: (id, delta) => update((d) => applyLayout(moveMessageOp(d, id, delta))),
    toggleReply: (id) => update((d) => { const e = d.edges.find((x) => x.id === id); return e ? setReply(d, id, !isReply(e)) : d; }),
    moveParticipant: (id, delta) => update((d) => applyLayout(moveParticipantOp(d, id, delta))),
    duplicateSelection: duplicate,
    removeSelection: remove,
    selectAll,
    assignLane: (lane) => update((d) => assignLane(d, selRef.current.nodes, lane)),
    moveNodes: (positions) => update((d) => moveNodes(d, positions)),
    connect: (source, target) => update((d) => connect(d, source, target)),
    setViewport: (vp: IRViewport) =>
      update((d) => (d.viewport.x === vp.x && d.viewport.y === vp.y && d.viewport.zoom === vp.zoom ? d : { ...d, viewport: vp }), { history: false }),
  };

  return { selection, setSelection, editingId, addMessage, setEditingId, add, addFirst, addChildOf, addSibling, remove, duplicate, selectAll, ctx };
}

export type EditorSession = ReturnType<typeof useEditorSession>;
