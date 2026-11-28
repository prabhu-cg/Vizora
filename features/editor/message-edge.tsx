"use client";

import { BaseEdge, EdgeLabelRenderer, MarkerType, type EdgeProps } from "@xyflow/react";
import { SEQ } from "@/lib/engine/sequence";

/**
 * One message on a sequence diagram: a straight horizontal line between two
 * lifelines (dashed for a reply), or a small loop for a message to oneself,
 * with its text just above the line.
 */
export function MessageEdge({ id, sourceX, sourceY, targetX, targetY, data, selected, label, markerEnd, interactionWidth }: EdgeProps) {
  const reply = data?.reply === true;
  const self = data?.self === true;
  const path = self ? `M${sourceX} ${sourceY} h${SEQ.SELF_OUT} V${targetY} h${-SEQ.SELF_OUT}` : `M${sourceX} ${sourceY} L${targetX} ${targetY}`;
  const lx = self ? sourceX + SEQ.SELF_OUT + 10 : (sourceX + targetX) / 2;
  const ly = self ? (sourceY + targetY) / 2 : sourceY - 6;
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        interactionWidth={interactionWidth ?? 24}
        style={{ stroke: selected ? "var(--ring)" : "var(--foreground)", strokeWidth: selected ? 2.4 : 1.6, ...(reply ? { strokeDasharray: "7 5" } : {}) }}
      />
      {label ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-none absolute max-w-72 rounded-sm bg-background/85 px-1.5 text-[12.5px] leading-[18px] text-body"
            style={{ transform: `translate(${self ? "0" : "-50%"}, ${self ? "-50%" : "-100%"}) translate(${lx}px, ${ly}px)`, ...(selected ? { color: "var(--foreground)", fontWeight: 600 } : {}) }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const EDGE_TYPES = { message: MessageEdge };
export const MESSAGE_MARKER = (colour: string) => ({ type: MarkerType.ArrowClosed, color: colour, width: 16, height: 16 });
