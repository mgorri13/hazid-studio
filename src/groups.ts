// Worksheet structure: coded items, groups of lines and cause–consequence scenarios.
//
// Every line holds one cause, consequence and safeguard of a hazardous scenario. Consecutive lines
// of a node with the same hazardous scenario and mode form a scenario group; within it, lines with
// the same cause form a cause group, and within that, the same consequence a consequence group:
// one cause–consequence scenario, rated once, with one line per safeguard.
// The Excel export applies the same rule (src-tauri/src/export.rs, group_starts).
import { uid } from "./defaults";
import { riskClass, rowRefs } from "./risk";
import { ITEM_FIELD, ITEM_PREFIX, type Item, type ItemKind, type RiskCategory, type RiskClass, type Row, type Study, type StudyContent } from "./types";

export type Level = 0 | 1 | 2;

/** `starts[level][i]`: line i opens a new scenario (0), cause (1) or consequence (2) group. */
export function groupStarts(rows: Row[]): [boolean[], boolean[], boolean[]] {
  const n = rows.length;
  const starts: [boolean[], boolean[], boolean[]] = [Array(n).fill(true), Array(n).fill(true), Array(n).fill(true)];
  for (let i = 1; i < n; i++) {
    const a = rows[i - 1];
    const b = rows[i];
    const h = !!b.scenario.trim() && a.scenario === b.scenario && a.mode === b.mode;
    const c = h && !!b.causeId && a.causeId === b.causeId;
    const q = c && !!b.consequenceId && a.consequenceId === b.consequenceId;
    starts[0][i] = !h;
    starts[1][i] = !c;
    starts[2][i] = !q;
  }
  return starts;
}

/** Index range [start, end) of the group at `level` that contains line `i`. */
export function spanOf(starts: boolean[], i: number): [number, number] {
  let a = i;
  while (a > 0 && !starts[a]) a--;
  let b = i + 1;
  while (b < starts.length && !starts[b]) b++;
  return [a, b];
}

export const itemMap = (s: Pick<StudyContent, "items">) => new Map(s.items.map((i) => [i.id, i]));

export const itemOf = (row: Row, kind: ItemKind) => row[ITEM_FIELD[kind]];

/** "SG-004 Level alarm", or "" for none. */
export function itemLabel(items: Map<string, Item>, id: string): string {
  const it = items.get(id);
  return it ? `${it.code} ${it.text}`.trim() : "";
}

/** A new item with the next code of its kind; returns the study with it added. */
export function createItem<T extends StudyContent>(s: T, kind: ItemKind, text: string): [T, Item] {
  const n = s.nextCodes[kind] ?? 1;
  const item: Item = { id: uid(), kind, code: `${ITEM_PREFIX[kind]}-${String(n).padStart(3, "0")}`, text };
  return [{ ...s, items: [...s.items, item], nextCodes: { ...s.nextCodes, [kind]: n + 1 } }, item];
}

/** Removes items no line refers to any more (their codes are not reused). */
export function pruneItems<T extends StudyContent>(s: T): T {
  const used = new Set<string>();
  for (const r of s.rows) for (const id of [r.causeId, r.consequenceId, r.safeguardId]) if (id) used.add(id);
  if (s.items.every((i) => used.has(i.id))) return s;
  return { ...s, items: s.items.filter((i) => used.has(i.id)) };
}

/** Lines that refer to each item. */
export function usage(s: Pick<StudyContent, "rows">): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const r of s.rows) {
    for (const id of [r.causeId, r.consequenceId, r.safeguardId]) {
      if (!id) continue;
      const list = out.get(id);
      if (list) list.push(r);
      else out.set(id, [r]);
    }
  }
  return out;
}

/** A cause–consequence scenario: a consequence group of a node. */
export interface Scenario {
  /** Id of its first line (used to open it in the worksheet). */
  id: string;
  nodeId: string;
  rows: Row[];
  first: Row;
  initial?: RiskClass;
  /** Lowest residual risk reached by its safeguards. */
  residual?: RiskClass;
  safeguards: string[];
}

const rankOf = (s: Pick<Study, "matrix">, c?: RiskClass) => (c ? s.matrix.classes.findIndex((x) => x.code === c.code) : -1);

/** Scenarios of the study (or of one node), in worksheet order, leaving out empty lines. */
export function scenarios(s: Pick<Study, "nodes" | "rows" | "matrix">, nodeId?: string): Scenario[] {
  const out: Scenario[] = [];
  for (const node of s.nodes) {
    if (nodeId && node.id !== nodeId) continue;
    const lines = s.rows.filter((r) => r.nodeId === node.id);
    const starts = groupStarts(lines)[2];
    for (let i = 0; i < lines.length; ) {
      const [a, b] = spanOf(starts, i);
      const rows = lines.slice(a, b);
      const first = rows[0];
      const residuals = rows.map((r) => riskClass(s.matrix, r.residualLikelihood, r.residualSeverity)).filter(Boolean) as RiskClass[];
      const residual = residuals.sort((x, y) => rankOf(s, x) - rankOf(s, y))[0];
      const filled = rows.some((r) => r.scenario || r.causeId || r.consequenceId || r.safeguardId || r.likelihood != null);
      if (filled) {
        out.push({
          id: first.id,
          nodeId: node.id,
          rows,
          first,
          initial: riskClass(s.matrix, first.likelihood, first.severity),
          residual,
          safeguards: rows.map((r) => r.safeguardId).filter(Boolean),
        });
      }
      i = b;
    }
  }
  return out;
}

export const classRank = rankOf;

/** Reference of a scenario's lines, e.g. "1.3" or "1.3–1.5". */
export function scenarioRef(refs: Map<string, string>, sc: Scenario): string {
  const a = refs.get(sc.rows[0].id) ?? "";
  const b = refs.get(sc.rows[sc.rows.length - 1].id) ?? "";
  return a === b ? a : `${a}–${b.split(".").pop()}`;
}

export { rowRefs };

/** Category for hazardous scenarios written in a worksheet that were not in the risk database. */
export const ADDED_CATEGORY = "Added from worksheet";

/** The scenario named like `name` (ignoring case and spacing) in these categories, if any. */
export function findScenario(categories: RiskCategory[], name: string): string | undefined {
  const key = name.trim().replace(/\s+/g, " ").toLowerCase();
  for (const c of categories) for (const s of c.scenarios) if (s.name.trim().replace(/\s+/g, " ").toLowerCase() === key) return s.name;
  return undefined;
}

/**
 * Categories with `name` added, unless it is already there. A hazard of `library` keeps its category
 * and description; any other goes to ADDED_CATEGORY.
 */
export function withScenario(categories: RiskCategory[], name: string, library: RiskCategory[] = []): RiskCategory[] {
  const n = name.trim();
  if (!n || findScenario(categories, n)) return categories;
  const known = findScenario(library, n);
  const from = known === undefined ? undefined : library.find((c) => c.scenarios.some((s) => s.name === known));
  const category = from?.name ?? ADDED_CATEGORY;
  const at = categories.findIndex((c) => c.name === category);
  const scenario = { id: uid(), name: known ?? n, description: from?.scenarios.find((s) => s.name === known)?.description ?? "" };
  if (at === -1) return [...categories, { id: uid(), name: category, scenarios: [scenario] }];
  return categories.map((c, i) => (i === at ? { ...c, scenarios: [...c.scenarios, scenario] } : c));
}
