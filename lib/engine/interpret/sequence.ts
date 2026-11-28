import { capitalise, cleanLabel } from "../text";
import { GraphBuilder } from "./graph-builder";
import type { Line } from "./lines";
import { MAX_ITEMS, type SemanticGraph, type Warning } from "./types";

/** `A -> B: text`, `A --> B: text` (a reply, drawn dashed), also ->>, =>, → and ⇢. The text after the colon is optional. */
const MESSAGE = /^(?<from>.+?)\s*(?<arrow>--?>>?|==?>|→|⇢|⟶)\s*(?<to>[^:]+?)\s*(?::\s*(?<text>.*))?$/;
const MAX_MESSAGES = 300;

export interface ParsedMessage {
  from: string;
  to: string;
  text: string;
  reply: boolean;
}

export function parseMessage(line: string): ParsedMessage | undefined {
  const m = MESSAGE.exec(line.trim());
  if (!m?.groups) return undefined;
  const from = cleanLabel(m.groups.from!), to = cleanLabel(m.groups.to!);
  if (!from || !to || from.length > 80 || to.length > 80) return undefined;
  return { from, to, text: cleanLabel(m.groups.text ?? ""), reply: m.groups.arrow!.startsWith("--") };
}

/** Lines like "Customer -> Shop: place order" become participants (in order of first appearance) and messages (in order). */
export function interpretSequence(lines: readonly Line[], opts: { title: string }): { graph: SemanticGraph; warnings: Warning[] } {
  const g = new GraphBuilder();
  const byName = new Map<string, string>();
  const participant = (name: string): string => {
    const key = name.toLowerCase();
    const hit = byName.get(key);
    if (hit) return hit;
    const id = g.add({ kind: "participant", label: capitalise(name) }).id;
    byName.set(key, id);
    return id;
  };

  let skipped = 0, messages = 0;
  for (const l of lines) {
    const msg = parseMessage(l.text);
    if (!msg) {
      skipped++;
      g.warn("not-a-message", `“${l.text.slice(0, 60)}” is not a message, so it was left out. Write messages as “Sender -> Receiver: what is sent”.`, l.line);
      continue;
    }
    if (messages >= MAX_MESSAGES || g.items.length >= MAX_ITEMS) {
      g.warn("truncated", `Only the first ${MAX_MESSAGES} messages were used.`, l.line);
      break;
    }
    const a = participant(msg.from), b = participant(msg.to);
    // Not g.link(): the same pair may exchange many messages, and each one is its own step in time.
    g.links.push({ from: a, to: b, ...(msg.text ? { label: msg.text } : {}), ...(msg.reply ? { reply: true } : {}) });
    messages++;
  }
  if (lines.length > 0 && messages === 0 && skipped === lines.length) {
    g.warn("no-messages", "No messages were found. Write one per line, such as “Customer -> Shop: place order”, and use --> for a reply.");
  }
  if (lines.length === 0) g.warn("empty", "There was nothing to draw yet. Add messages such as “Customer -> Shop: place order”, or add participants and messages by hand.");
  return { graph: g.graph("sequence", opts.title, { algorithm: "linear", direction: "TB" }), warnings: g.warnings };
}
