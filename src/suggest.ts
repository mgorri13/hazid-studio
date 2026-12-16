// Autocomplete: texts already written elsewhere in the study, ranked against what is being typed.
import { rowRefs } from "./risk";
import type { Row, Study } from "./types";

export type SuggestField = "hazard" | "cause" | "consequence" | "safeguards" | "recommendations" | "owner" | "comments";

export interface Source {
  rowId: string;
  nodeId: string;
  ref: string;
}

export interface Entry {
  text: string;
  key: string;
  sources: Source[];
}

export interface Suggestion {
  entry: Entry;
  /** Where the typed text matches: [start, end). */
  at: [number, number];
  /** The typed text is the start of the suggestion, so it can be completed inline. */
  prefix: boolean;
}

export type SuggestIndex = Record<SuggestField, Entry[]>;

const FIELDS: SuggestField[] = ["hazard", "cause", "consequence", "safeguards", "recommendations", "owner", "comments"];

export const normKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

const valuesOf = (row: Row, f: SuggestField): string[] => (f === "safeguards" ? row.safeguards : [row[f]]);

/** Every distinct text per field, with the rows it appears in. */
export function buildIndex(study: Pick<Study, "nodes" | "rows">): SuggestIndex {
  const refs = rowRefs(study);
  const index = {} as SuggestIndex;
  for (const f of FIELDS) {
    const byKey = new Map<string, Entry>();
    for (const row of study.rows) {
      for (const v of valuesOf(row, f)) {
        const text = v.trim();
        if (text.length < 2) continue;
        const key = normKey(text);
        let e = byKey.get(key);
        if (!e) byKey.set(key, (e = { text, key, sources: [] }));
        e.sources.push({ rowId: row.id, nodeId: row.nodeId, ref: refs.get(row.id) ?? "" });
      }
    }
    index[f] = [...byKey.values()];
  }
  return index;
}

/** Up to `limit` suggestions for `typed`, from rows other than `rowId`. */
export function suggest(entries: Entry[], typed: string, rowId: string, limit = 6): Suggestion[] {
  const q = normKey(typed);
  if (q.length < 2) return [];
  const scored: { s: Suggestion; rank: number; uses: number }[] = [];
  for (const entry of entries) {
    if (entry.key === q) continue;
    const others = entry.sources.filter((src) => src.rowId !== rowId);
    if (others.length === 0) continue;
    const lower = entry.text.toLowerCase();
    // Match against the text as written (case-insensitive), so highlighted ranges line up.
    const typedLower = typed.trimStart().toLowerCase();
    let pos = lower.startsWith(typedLower) ? 0 : -1;
    let rank = 0;
    if (pos !== 0) {
      pos = lower.search(new RegExp(`\\b${typedLower.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      rank = 1;
      if (pos === -1) {
        pos = lower.indexOf(typedLower.trim());
        rank = 2;
      }
    }
    if (pos === -1) continue;
    const len = pos === 0 && rank === 0 ? typedLower.length : typedLower.trim().length;
    scored.push({ s: { entry: { ...entry, sources: others }, at: [pos, pos + len], prefix: rank === 0 }, rank, uses: others.length });
  }
  scored.sort((a, b) => a.rank - b.rank || b.uses - a.uses || a.s.entry.text.length - b.s.entry.text.length);
  return scored.slice(0, limit).map((x) => x.s);
}
