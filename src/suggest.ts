// Autocomplete: coded items and texts already used in the study, ranked against what is typed.
import { rowRefs } from "./risk";
import { ITEM_FIELD, ITEM_KINDS, type ItemKind, type Study, type StudyContent } from "./types";

export type TextField = "recommendations" | "owner" | "comments";
export type SuggestField = ItemKind | TextField;

export interface Source {
  rowId: string;
  nodeId: string;
  ref: string;
}

export interface Entry {
  text: string;
  key: string;
  sources: Source[];
  /** For coded items: picking the entry links the line to this item. */
  itemId?: string;
  code?: string;
}

export interface Suggestion {
  entry: Entry;
  /** Where the typed text matches: [start, end). */
  at: [number, number];
  /** The typed text is the start of the suggestion, so it can be completed inline. */
  prefix: boolean;
}

export type SuggestIndex = Record<SuggestField, Entry[]>;

const TEXT_FIELDS: TextField[] = ["recommendations", "owner", "comments"];

export const normKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Every item per kind (with the lines using it), and distinct free texts per field. */
export function buildIndex(study: Pick<StudyContent, "nodes" | "rows" | "items">): SuggestIndex {
  const refs = rowRefs(study);
  const index = {} as SuggestIndex;
  const src = (r: { id: string; nodeId: string }): Source => ({ rowId: r.id, nodeId: r.nodeId, ref: refs.get(r.id) ?? "" });

  for (const kind of ITEM_KINDS) {
    const field = ITEM_FIELD[kind];
    const byItem = new Map<string, Entry>();
    for (const it of study.items) {
      if (it.kind !== kind || !it.text.trim()) continue;
      byItem.set(it.id, { text: it.text, key: normKey(it.text), sources: [], itemId: it.id, code: it.code });
    }
    for (const r of study.rows) byItem.get(r[field])?.sources.push(src(r));
    index[kind] = [...byItem.values()];
  }

  for (const f of TEXT_FIELDS) {
    const byKey = new Map<string, Entry>();
    for (const row of study.rows) {
      const text = row[f].trim();
      if (text.length < 2) continue;
      const key = normKey(text);
      let e = byKey.get(key);
      if (!e) byKey.set(key, (e = { text, key, sources: [] }));
      e.sources.push(src(row));
    }
    index[f] = [...byKey.values()];
  }
  return index;
}

/**
 * Up to `limit` suggestions for `typed`: free texts from lines other than `rowId`, or items other
 * than `itemId`.
 */
export function suggest(entries: Entry[], typed: string, rowId: string, itemId = "", limit = 6): Suggestion[] {
  const q = normKey(typed);
  if (q.length < 2) return [];
  const typedLower = typed.trimStart().toLowerCase();
  const needle = typedLower.trim();
  const wordStart = new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  const scored: { s: Suggestion; rank: number; uses: number }[] = [];
  for (const entry of entries) {
    if (entry.itemId ? entry.itemId === itemId : entry.key === q) continue;
    const others = entry.itemId ? entry.sources : entry.sources.filter((src) => src.rowId !== rowId);
    if (!entry.itemId && others.length === 0) continue;
    const lower = entry.text.toLowerCase();
    let pos = lower.startsWith(typedLower) ? 0 : -1;
    let rank = 0;
    if (pos !== 0) {
      pos = lower.search(wordStart);
      rank = 1;
      if (pos === -1) {
        pos = lower.indexOf(needle);
        rank = 2;
      }
    }
    // The code itself ("SG-00…") also finds an item.
    if (pos === -1 && entry.code?.toLowerCase().startsWith(needle)) {
      scored.push({ s: { entry: { ...entry, sources: others }, at: [0, 0], prefix: false }, rank: 0, uses: others.length });
      continue;
    }
    if (pos === -1) continue;
    const len = rank === 0 ? typedLower.length : needle.length;
    scored.push({ s: { entry: { ...entry, sources: others }, at: [pos, pos + len], prefix: rank === 0 }, rank, uses: others.length });
  }
  scored.sort((a, b) => a.rank - b.rank || b.uses - a.uses || a.s.entry.text.length - b.s.entry.text.length);
  return scored.slice(0, limit).map((x) => x.s);
}

export type { Study };
