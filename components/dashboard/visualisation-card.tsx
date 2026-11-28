"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { RecencyBadge } from "@/components/library/recency-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TYPE_META } from "@/components/visualisations/type-meta";
import type { VisualisationSummary } from "@/types/visualisation";
import { hasActions, VisualisationMenu, type RowActions } from "./visualisation-menu";

export interface CardReorder {
  position: number;
  total: number;
  onEarlier: () => void;
  onLater: () => void;
}

/**
 * One saved visualisation as a card: its type, title, a line of its description, when it last
 * changed, and everything you can do to it. The whole card opens it; the menu and the order
 * buttons sit above the link so they work on their own.
 */
export function VisualisationCard({ item, actions, reorder }: { item: VisualisationSummary; actions?: RowActions; reorder?: CardReorder }) {
  const meta = TYPE_META[item.type];
  const Icon = meta.icon;
  return (
    <li className="group relative flex min-h-44 flex-col rounded-card border border-border bg-card p-5 transition-colors focus-within:border-primary hover:border-primary">
      <div className="flex items-start justify-between gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary-text">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        {hasActions(actions) && (
          <div className="relative z-10 -mr-2 -mt-1">
            <VisualisationMenu item={item} actions={actions} />
          </div>
        )}
      </div>

      <h3 className="mt-4 line-clamp-2 text-base font-semibold [overflow-wrap:anywhere]">
        {/* Stretched link: the whole card is one tab stop. */}
        <Link href={`/app/workspace/${item.id}`} className="rounded-sm after:absolute after:inset-0 after:content-['']">
          {item.title}
        </Link>
        {reorder && <span className="sr-only"> (position {reorder.position} of {reorder.total})</span>}
      </h3>
      <p className="mt-1 line-clamp-2 min-h-10 text-sm text-muted-foreground [overflow-wrap:anywhere]">{item.description || "No description"}</p>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-4">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <Badge variant="soft">{meta.label}</Badge>
          <RecencyBadge iso={item.updatedAt} />
        </p>
        {reorder && (
          <div className="relative z-10 -mr-2 flex items-center" role="group" aria-label={`Order of ${item.title}`}>
            <Button variant="ghost" size="icon" className="size-8" aria-label={`Move “${item.title}” earlier`} disabled={reorder.position === 1} onClick={reorder.onEarlier}>
              <ArrowLeft aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="size-8" aria-label={`Move “${item.title}” later`} disabled={reorder.position === reorder.total} onClick={reorder.onLater}>
              <ArrowRight aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}
