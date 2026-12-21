// The open study, with undo/redo and the change log.
//
// Every edit goes through `update`, which records it in the change log and on the undo stack.
// The current study is also kept in a ref, so several edits in one event see each other's result
// and menu/keyboard handlers registered once always read the latest state.
import { useCallback, useMemo, useRef, useState } from "react";
import { pruneItems } from "./groups";
import { appendChanges, assignActionIds, contentOf, describeChanges } from "./history";
import type { Study, StudyContent } from "./types";

/** Typing in one field within this time is a single undo step. */
const TYPING_MS = 1200;
const MAX_UNDO = 300;

interface Step {
  content: StudyContent;
  /** Cell that had the focus, restored after undo/redo. */
  cell?: string;
}

const CONTENT_KEYS: (keyof Study)[] = [
  "items",
  "nextCodes",
  "info",
  "team",
  "nodes",
  "rows",
  "categories",
  "matrix",
  "attachments",
  "modes",
  "markups",
  "nextAction",
  "versions",
];

/** True when nothing that is saved has changed (the change log alone does not count). */
const sameContent = (a: Study, b: Study) => CONTENT_KEYS.every((k) => a[k] === b[k]);

const focusedCell = () => (document.activeElement?.closest("[data-cellid]") as HTMLElement | null)?.dataset.cellid;

function restoreFocus(cell?: string) {
  if (!cell) return;
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(`[data-cellid="${CSS.escape(cell)}"]`);
    el?.focus();
  });
}

export interface StudyStore {
  study: Study;
  /** Applies an edit, recording it for undo and in the change log. */
  update: (fn: (s: Study) => Study) => void;
  /** Changes the change log or versions only (no undo step, nothing logged). */
  updateMeta: (fn: (s: Study) => Study) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  /** Replaces the study (open, new), clearing undo history. */
  reset: (s: Study) => void;
  /** Records the given state as the one on disk. */
  markSaved: (s: Study) => void;
  /** Always the latest study. */
  current: () => Study;
}

export function useStudyStore(initial: () => Study, author: () => string): StudyStore {
  const [study, setStudy] = useState(initial);
  const [saved, setSaved] = useState(study);
  const ref = useRef(study);
  const undoStack = useRef<Step[]>([]);
  const redoStack = useRef<Step[]>([]);
  const lastEdit = useRef({ field: "", time: 0 });
  // Bumped when the stacks change so the toolbar buttons re-render.
  const [, setTick] = useState(0);

  const commit = useCallback((next: Study) => {
    ref.current = next;
    setStudy(next);
  }, []);

  const update = useCallback(
    (fn: (s: Study) => Study) => {
      const prev = ref.current;
      let next = fn(prev);
      if (next === prev) return;
      // Every edit leaves no unused items behind and gives new recommendations an action id.
      next = pruneItems(assignActionIds(next));
      const drafts = describeChanges(contentOf(prev), contentOf(next));
      if (drafts.length === 0 && sameContent(prev, next)) return;

      // Consecutive keystrokes in the same field are one undo step.
      const now = Date.now();
      const field = drafts.length === 1 && drafts[0].action === "edit" ? drafts[0].field : "";
      const typing = field !== "" && field === lastEdit.current.field && now - lastEdit.current.time < TYPING_MS;
      lastEdit.current = { field, time: now };
      // Changes nobody would notice (e.g. tidying empty safeguards) get no undo step of their own.
      if (!typing && drafts.length > 0) {
        undoStack.current.push({ content: contentOf(prev), cell: focusedCell() });
        if (undoStack.current.length > MAX_UNDO) undoStack.current.shift();
      }
      redoStack.current = [];
      commit({ ...next, changelog: appendChanges(prev.changelog, drafts, author()) });
      setTick((t) => t + 1);
    },
    [author, commit],
  );

  const updateMeta = useCallback((fn: (s: Study) => Study) => commit(fn(ref.current)), [commit]);

  const travel = useCallback(
    (from: { current: Step[] }, to: { current: Step[] }, action: "undo" | "redo") => {
      const step = from.current.pop();
      if (!step) return;
      const cur = ref.current;
      to.current.push({ content: contentOf(cur), cell: step.cell ?? focusedCell() });
      const drafts = describeChanges(contentOf(cur), step.content).map((d) => ({ ...d, action }));
      lastEdit.current = { field: "", time: 0 };
      commit({ ...step.content, versions: cur.versions, changelog: appendChanges(cur.changelog, drafts, author()) });
      setTick((t) => t + 1);
      restoreFocus(step.cell);
    },
    [author, commit],
  );

  const undo = useCallback(() => travel(undoStack, redoStack, "undo"), [travel]);
  const redo = useCallback(() => travel(redoStack, undoStack, "redo"), [travel]);

  const reset = useCallback(
    (s: Study) => {
      undoStack.current = [];
      redoStack.current = [];
      lastEdit.current = { field: "", time: 0 };
      commit(s);
      setSaved(s);
      setTick((t) => t + 1);
    },
    [commit],
  );

  const markSaved = useCallback((s: Study) => setSaved(s), []);
  const current = useCallback(() => ref.current, []);

  const dirty = useMemo(() => !sameContent(study, saved), [study, saved]);

  return {
    study,
    update,
    updateMeta,
    undo,
    redo,
    canUndo: undoStack.current.length > 0,
    canRedo: redoStack.current.length > 0,
    dirty,
    reset,
    markSaved,
    current,
  };
}
