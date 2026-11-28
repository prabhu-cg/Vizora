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
export function VisualisationCard({ item, actions, reorder, context }: { item: VisualisationSummary; actions?: RowActions; reorder?: CardReorder; context?: string }) {
  const meta = TYPE_META[item.type];
  const Icon = meta.icon;
  const menu = hasActions(actions);
  return (
    <li className="group relative rounded-card border border-border bg-card transition-colors focus-within:border-primary hover:border-primary">
      {/* Same shape as a project card: the type icon beside the text, the menu in the corner. */}
      <div className="flex items-start gap-3 p-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-text">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div className={`min-w-0 flex-1 ${menu ? "pr-8" : ""}`}>
          <h3 className="truncate text-base font-semibold">
            {/* Stretched link: the whole card is one tab stop. */}
            <Link href={`/app/workspace/${item.id}`} className="rounded-sm after:absolute after:inset-0 after:content-['']">
              {item.title}
            </Link>
            {reorder && <span className="sr-only"> (position {reorder.position} of {reorder.total})</span>}
          </h3>
          <p className="mt-0.5 line-clamp-2 min-h-10 text-sm text-muted-foreground [overflow-wrap:anywhere]">{item.description || "No description"}</p>
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <Badge variant="soft">{meta.label}</Badge>
            <RecencyBadge iso={item.updatedAt} />
          </p>
          {context && <p className="mt-1 truncate text-xs text-muted-foreground" title={context}>In {context}</p>}
        </div>
      </div>
      {menu && (
        <div className="absolute right-2 top-2 z-10">
          <VisualisationMenu item={item} actions={actions} />
        </div>
      )}
      {reorder && (
        <div className="absolute bottom-3 right-3 z-10 flex items-center" role="group" aria-label={`Order of ${item.title}`}>
          <Button variant="ghost" size="icon" className="size-8" aria-label={`Move “${item.title}” earlier`} disabled={reorder.position === 1} onClick={reorder.onEarlier}>
            <ArrowLeft aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" className="size-8" aria-label={`Move “${item.title}” later`} disabled={reorder.position === reorder.total} onClick={reorder.onLater}>
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      )}
    </li>
  );
}
