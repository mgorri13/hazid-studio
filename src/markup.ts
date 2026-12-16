// Colours of P&ID markups (kept apart from the viewer so other views need not load pdf.js).
import type { Markup, Node } from "./types";

/** Colours for markups, one per node in node order unless the user picks another. */
export const MARKUP_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#db2777", "#65a30d"];

export function markupColor(m: Markup, nodes: Node[]): string {
  if (m.color) return m.color;
  const i = nodes.findIndex((n) => n.id === m.nodeId);
  return i === -1 ? "#71717a" : MARKUP_COLORS[i % MARKUP_COLORS.length];
}

