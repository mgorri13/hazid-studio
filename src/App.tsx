import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, message } from "@tauri-apps/plugin-dialog";
import * as api from "./api";
import { KeyMapContext, dispatch, useCommands } from "./bus";
import { DEFAULT_MATRIX, defaultCategories, mergeCategories, newNode, newStudy } from "./defaults";
import { withScenario } from "./groups";
import { relativeTime } from "./history";
import { COMMAND, hint, loadKeyMap, match, menuAccelerators, saveKeyMap, type KeyMap } from "./keymap";
import * as mx from "./matrix";
import { load as loadSetting, store as storeSetting, loadPreferences, savePreferences, type Preferences } from "./settings";
import { useStudyStore } from "./store";
import type { ChangeEntry, Markup, RiskCategory, RiskMatrix, Row, Study } from "./types";
import { StudyView } from "./components/StudyView";
import { NodeView } from "./components/NodeView";
import { ActionsView } from "./components/ActionsView";
import { MapView } from "./components/MapView";
import { MatrixEditorView, type MatrixScope } from "./components/MatrixEditorView";
import { LandscapeView } from "./components/LandscapeView";
import { RiskDatabaseView, type DatabaseScope } from "./components/RiskDatabaseView";
import { Dashboard } from "./components/Dashboard";
import { HistoryView } from "./components/HistoryView";
import { RegistersView } from "./components/RegistersView";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { Icon } from "./components/icons";

// The P&ID viewer bundles the PDF renderer; load it only when the view is first opened.
const PidView = lazy(() => import("./components/PidView").then((m) => ({ default: m.PidView })));

type Theme = "light" | "dark";

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Storage unavailable: fall back to the system setting.
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

type View =
  | { kind: "dashboard" | "study" | "landscape" | "actions" | "map" | "database" | "matrix" | "history" }
  | { kind: "pids"; id?: string; markupId?: string }
  | { kind: "registers"; itemId?: string }
  | { kind: "node"; id: string; rowId?: string };

const countScenarios = (cs: RiskCategory[]) => cs.reduce((n, c) => n + c.scenarios.length, 0);

/** Unsaved work is copied for crash recovery after this much inactivity. */
const RECOVERY_DELAY_MS = 8000;

export default function App() {
  const [database, setDatabaseState] = useState<RiskCategory[]>(defaultCategories);
  const [defaultMatrix, setDefaultMatrixState] = useState<RiskMatrix>(() => structuredClone(DEFAULT_MATRIX));
  // Off every time the app starts: hazards are written by the team unless they ask for suggestions.
  const [showSuggested, setShowSuggested] = useState(false);
  const [prefs, setPrefs] = useState<Preferences>(loadPreferences);
  const [osUser, setOsUser] = useState("");
  const author = prefs.author.trim() || osUser;
  const authorRef = useRef(author);
  authorRef.current = author;

  const studyStore = useStudyStore(
    () => newStudy(defaultMatrix),
    useCallback(() => authorRef.current, []),
  );
  const { study, update, updateMeta, dirty } = studyStore;

  const [path, setPath] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "dashboard" });
  const [dbScope, setDbScope] = useState<DatabaseScope>("database");
  const [matrixScope, setMatrixScope] = useState<MatrixScope>("default");
  const [notice, setNotice] = useState("");
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [keymap, setKeymapState] = useState<KeyMap>(loadKeyMap);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ time: string; auto: boolean } | null>(null);
  const [, setClock] = useState(0);

  const setPref = <K extends keyof Preferences>(k: K, v: Preferences[K]) =>
    setPrefs((p) => {
      const next = { ...p, [k]: v };
      savePreferences(next);
      return next;
    });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("theme", theme);
    } catch {
      // Not persisted; the choice still applies to this session.
    }
    // Also themes the native title bar (Windows) and window chrome.
    if (isTauri()) getCurrentWindow().setTheme(theme).catch(() => {});
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  // The key map drives both the webview's key handling and the native menu's accelerators.
  const setKeymap = (map: KeyMap) => {
    setKeymapState(map);
    saveKeyMap(map);
  };
  // While a new shortcut is being recorded the menu has none, so it cannot swallow the keys.
  const [recordingKeys, setRecordingKeys] = useState(false);
  useEffect(() => {
    if (isTauri()) api.setMenuAccelerators(recordingKeys ? {} : menuAccelerators(keymap)).catch(() => {});
  }, [keymap, recordingKeys]);

  // Refreshes "saved 3 min ago".
  useEffect(() => {
    const t = window.setInterval(() => setClock((c) => c + 1), 30000);
    return () => window.clearInterval(t);
  }, []);

  // Menu events and the close handler are registered once, so they read state through refs.
  const state = useRef({ path, dirty, database, defaultMatrix, view });
  state.current = { path, dirty, database, defaultMatrix, view };
  const cur = studyStore.current;

  const flash = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((n) => (n === text ? "" : n)), 3500);
  };

  const fail = (e: unknown) => message(String(e), { title: "HAZID Studio", kind: "error" });

  // The risk database and default matrix are written to disk shortly after each user edit
  // (not after loading them).
  const dbEdited = useRef(false);
  const setDatabase = (fn: (c: RiskCategory[]) => RiskCategory[]) => {
    dbEdited.current = true;
    setDatabaseState(fn);
  };
  useEffect(() => {
    if (!dbEdited.current || !isTauri()) return;
    const t = window.setTimeout(() => api.saveRiskDatabase(database).catch(fail), 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [database]);

  const matrixEdited = useRef(false);
  const setDefaultMatrix = (fn: (m: RiskMatrix) => RiskMatrix) => {
    matrixEdited.current = true;
    setDefaultMatrixState(fn);
  };
  useEffect(() => {
    if (!matrixEdited.current || !isTauri()) return;
    const t = window.setTimeout(() => api.saveDefaultMatrix(defaultMatrix).catch(fail), 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultMatrix]);

  const clearRecovery = () => {
    if (isTauri()) api.clearRecovery().catch(() => {});
  };

  const confirmDiscard = async () => {
    if (!state.current.dirty) return true;
    const ok = await ask("You have unsaved changes. Discard them?", {
      title: "Unsaved changes",
      kind: "warning",
      okLabel: "Discard",
      cancelLabel: "Cancel",
    });
    if (ok) clearRecovery();
    return ok;
  };

  const load = (s: Study, p: string | null) => {
    studyStore.reset(s);
    setPath(p);
    setLastSaved(null);
    setView({ kind: "dashboard" });
  };

  const newFile = async () => {
    if (!(await confirmDiscard())) return;
    try {
      if (isTauri()) await api.resetAttachments();
    } catch (e) {
      return fail(e);
    }
    load(newStudy(state.current.defaultMatrix), null);
  };

  const openFile = async (given?: string) => {
    if (!given && !(await confirmDiscard())) return;
    const p = given ?? (await api.pickOpenPath());
    if (!p) return;
    try {
      load(await api.loadStudy(p), p);
    } catch (e) {
      fail(e);
    }
  };

  const saving = useRef(false);
  const saveFile = async (saveAs = false, auto = false) => {
    if (saving.current) return;
    const study = cur();
    let p = state.current.path;
    if (!p || saveAs) {
      if (auto) return;
      p = await api.pickSavePath(`${api.slug(study.info.title)}.hazid`);
    }
    if (!p) return;
    saving.current = true;
    try {
      await api.saveStudy(p, study);
      setPath(p);
      // Edits made while saving stay unsaved: the store compares against this exact state.
      studyStore.markSaved(study);
      setLastSaved({ time: new Date().toISOString(), auto });
      clearRecovery();
      if (!auto) flash("Saved");
    } catch (e) {
      if (auto) flash("Autosave failed — save manually");
      else fail(e);
    } finally {
      saving.current = false;
    }
  };

  // Autosave: shortly after the last edit, write the study to its file.
  useEffect(() => {
    if (!dirty || !path || !prefs.autosave || !isTauri()) return;
    const t = window.setTimeout(() => saveFile(false, true), prefs.autosaveDelay * 1000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [study, dirty, path, prefs.autosave, prefs.autosaveDelay]);

  // Crash recovery copy for unsaved work (untitled studies, or with autosave off).
  useEffect(() => {
    if (!dirty || !isTauri()) return;
    const t = window.setTimeout(() => api.saveRecovery(cur(), state.current.path).catch(() => {}), RECOVERY_DELAY_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [study, dirty]);

  const exportFile = async () => {
    const study = cur();
    const p = await api.pickExcelPath(`${api.slug(study.info.title)}.xlsx`);
    if (!p) return;
    try {
      await api.exportExcel(p, study);
      flash(`Exported ${api.fileName(p)}`);
    } catch (e) {
      fail(e);
    }
  };

  const removeUnused = () => {
    const used = new Set(cur().rows.map((r) => r.scenario));
    const keep = (cs: RiskCategory[]) =>
      cs.map((c) => ({ ...c, scenarios: c.scenarios.filter((s) => used.has(s.name)) })).filter((c) => c.scenarios.length > 0);
    const removed = countScenarios(cur().categories) - countScenarios(keep(cur().categories));
    if (removed > 0) update((s) => ({ ...s, categories: keep(s.categories) }));
    flash(removed > 0 ? `Removed ${removed} unused hazard(s) from this study (undo to get them back)` : "Every hazard in this study is used in a worksheet");
  };

  const databaseToStudy = () => {
    const study = cur();
    const { database } = state.current;
    const merged = mergeCategories(study.categories, database);
    const added = countScenarios(merged) - countScenarios(study.categories);
    if (added > 0) update((s) => ({ ...s, categories: mergeCategories(s.categories, database) }));
    flash(added > 0 ? `Added ${added} hazardous scenario(s) to this study` : "This study already has every scenario in the database");
  };

  const studyToDatabase = () => {
    const study = cur();
    const { database } = state.current;
    const added = countScenarios(mergeCategories(database, study.categories)) - countScenarios(database);
    if (added > 0) setDatabase((db) => mergeCategories(db, study.categories));
    flash(added > 0 ? `Saved ${added} hazardous scenario(s) to the database` : "The database already has every scenario in this study");
  };

  const confirm = (text: string, title: string, okLabel: string) => ask(text, { title, kind: "warning", okLabel, cancelLabel: "Cancel" });

  const defaultMatrixToStudy = async () => {
    const study = cur();
    const { defaultMatrix } = state.current;
    const affected = mx.rowsOutOfRange(study.rows, defaultMatrix);
    const text =
      "Replace this study's risk matrix with the default matrix?" +
      (affected ? `\n\n${affected} row(s) have ratings that do not exist in the default matrix; those ratings will be cleared.` : "");
    if (!(await confirm(text, "Apply default matrix", "Apply"))) return;
    update((s) => mx.applyMatrixToStudy(s, defaultMatrix));
    flash("Default matrix applied to this study");
  };

  const studyMatrixToDefault = async () => {
    const ok = await confirm("Replace the default matrix with this study's matrix?", "Save as default", "Replace");
    if (!ok) return;
    setDefaultMatrix(() => structuredClone(cur().matrix));
    flash("Saved as the default matrix");
  };

  const removeMatrixLevel = async (axis: mx.Axis, index: number) => {
    const name = axis === "likelihood" ? "likelihood" : "severity";
    if (matrixScope === "default") return setDefaultMatrix((m) => mx.removeLevel(m, axis, index));
    const used = mx.rowsUsingLevel(study.rows, axis, index);
    if (used > 0) {
      const lvl = study.matrix[axis][index];
      const ok = await confirm(
        `${used} row(s) are rated with ${name} level ${lvl.code} (${lvl.label}). Their ${name} rating will be cleared so you can review them.`,
        "Remove level",
        "Remove and clear",
      );
      if (!ok) return;
    }
    update((s) => mx.removeLevelFromStudy(s, axis, index));
  };

  const quit = async () => {
    if (await confirmDiscard()) {
      clearRecovery();
      await getCurrentWindow().destroy();
    }
  };

  /** Moves to the next or previous node (from any view: the first or last). */
  const stepNode = (dir: 1 | -1) => {
    const { nodes } = cur();
    if (nodes.length === 0) return;
    const v = state.current.view;
    const i = v.kind === "node" ? nodes.findIndex((n) => n.id === v.id) : -1;
    const j = i === -1 ? (dir === 1 ? 0 : nodes.length - 1) : Math.min(nodes.length - 1, Math.max(0, i + dir));
    setView({ kind: "node", id: nodes[j].id });
  };

  const runCommand = (id: string): boolean => {
    switch (id) {
      case "new": newFile(); return true;
      case "open": openFile(); return true;
      case "save": saveFile(); return true;
      case "save-as": saveFile(true); return true;
      case "export": exportFile(); return true;
      case "quit": quit(); return true;
      case "undo": studyStore.undo(); return true;
      case "redo": studyStore.redo(); return true;
      case "shortcuts": setShowShortcuts((v) => !v); return true;
      case "toggle-autosave":
        setPref("autosave", !prefs.autosave);
        flash(prefs.autosave ? "Autosave off" : "Autosave on");
        return true;
      case "view-dashboard": setView({ kind: "dashboard" }); return true;
      case "view-study": setView({ kind: "study" }); return true;
      case "view-landscape": setView({ kind: "landscape" }); return true;
      case "view-actions": setView({ kind: "actions" }); return true;
      case "view-map": setView({ kind: "map" }); return true;
      case "view-pids": setView({ kind: "pids" }); return true;
      case "view-history": setView({ kind: "history" }); return true;
      case "view-registers": setView({ kind: "registers" }); return true;
      case "next-node": stepNode(1); return true;
      case "prev-node": stepNode(-1); return true;
      case "toggle-sidebar": setPref("sidebarCollapsed", !prefs.sidebarCollapsed); return true;
      case "toggle-theme": toggleTheme(); return true;
      case "mx-default":
        setMatrixScope("default");
        setView({ kind: "matrix" });
        return true;
      case "mx-study":
        setMatrixScope("study");
        setView({ kind: "matrix" });
        return true;
      case "mx-to-study": defaultMatrixToStudy(); return true;
      case "study-to-mx": studyMatrixToDefault(); return true;
      case "db-open":
        setDbScope("database");
        setView({ kind: "database" });
        return true;
      case "db-study":
        setDbScope("study");
        setView({ kind: "database" });
        return true;
      case "db-to-study": databaseToStudy(); return true;
      case "study-to-db": studyToDatabase(); return true;
    }
    return false;
  };
  useCommands(runCommand);

  // App-wide shortcuts. Worksheet keys are handled by the worksheet, which marks them handled.
  const keymapRef = useRef(keymap);
  keymapRef.current = keymap;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // Worksheet commands that are also menu items (add row, fill down…) work from anywhere in
      // the node view, as their menu items do; the worksheet decides what they apply to.
      const ws = match(keymapRef.current, e, "worksheet");
      const id = match(keymapRef.current, e, "global") ?? (ws && COMMAND.get(ws)?.menu ? ws : null);
      if (id) {
        e.preventDefault();
        dispatch(id, "key");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    // Lets the UI run in a plain browser (`npm run dev`) for quick layout work.
    if (!isTauri()) return;

    api.userName().then(setOsUser).catch(() => {});

    const startup = async () => {
      try {
        const [db, matrix] = await Promise.all([api.loadRiskDatabase(), api.loadDefaultMatrix()]);
        if (db) {
          setDatabaseState(db);
          // Databases saved by earlier versions may lack some of the built-in suggestions: add them once.
          if (!loadSetting("database.suggested", false)) setDatabase((d) => mergeCategories(d, defaultCategories()));
        }
        storeSetting("database.suggested", true);
        if (matrix) setDefaultMatrixState(matrix);
        // The untouched startup study was created from the built-in defaults; give it the user's.
        if (!state.current.dirty && !state.current.path) {
          const s = cur();
          studyStore.reset({
            ...s,
            matrix: matrix ? structuredClone(matrix) : s.matrix,
          });
        }
      } catch (e) {
        fail(e);
      }

      // Unsaved work from a session that did not close cleanly.
      try {
        const rec = await api.recoveryInfo();
        if (rec) {
          const name = rec.title || (rec.path ? api.fileName(rec.path) : "an untitled study");
          const ok = await ask(
            `HAZID Studio closed with unsaved changes to “${name}” (copy from ${relativeTime(rec.saved)}).\n\nRecover them?`,
            { title: "Recover unsaved work", kind: "info", okLabel: "Recover", cancelLabel: "Discard" },
          );
          if (ok) {
            const s = await api.loadRecovery();
            load(s, rec.path);
            // Recovered work is unsaved until the user saves it.
            studyStore.markSaved({ ...s, info: { ...s.info } });
            flash("Recovered unsaved work — save to keep it");
            return;
          }
          await api.clearRecovery();
        }
      } catch (e) {
        fail(e);
      }

      const p = await api.launchFile();
      if (p) openFile(p);
    };
    startup();

    const unlistenMenu = listen<string>("menu", (e) => dispatch(e.payload, "menu"));
    const win = getCurrentWindow();
    const unlistenClose = win.onCloseRequested(async (e) => {
      if (!state.current.dirty) {
        clearRecovery();
        return;
      }
      e.preventDefault();
      if (await confirmDiscard()) await win.destroy();
    });
    return () => {
      unlistenMenu.then((f) => f());
      unlistenClose.then((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const docName = path ? api.fileName(path) : "Untitled";
  useEffect(() => {
    if (isTauri()) getCurrentWindow().setTitle(`${dirty ? "• " : ""}${docName} — HAZID Studio`);
  }, [docName, dirty]);

  const addNode = () => {
    const node = newNode(study.nodes.length + 1, study.modes.slice(0, 1));
    update((s) => ({ ...s, nodes: [...s.nodes, node] }));
    setView({ kind: "node", id: node.id });
  };

  const deleteNode = async (id: string) => {
    const node = study.nodes.find((n) => n.id === id);
    const count = study.rows.filter((r) => r.nodeId === id).length;
    const files = study.attachments.filter((a) => a.nodeId === id).length;
    const marks = study.markups.filter((m) => m.nodeId === id).length;
    const parts = [count && `${count} row(s)`, files && `${files} attachment(s)`, marks && `${marks} P&ID markup(s)`].filter(Boolean).join(", ");
    const ok = await ask(`Delete "${node?.name}"${parts ? ` and its ${parts}` : ""}?`, {
      title: "Delete node",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Cancel",
    });
    if (!ok) return;
    update((s) => ({
      ...s,
      nodes: s.nodes.filter((n) => n.id !== id),
      rows: s.rows.filter((r) => r.nodeId !== id),
      attachments: s.attachments.filter((a) => a.nodeId !== id),
      markups: s.markups.filter((m) => m.nodeId !== id),
    }));
    setView({ kind: "dashboard" });
  };

  const moveNode = (id: string, dir: -1 | 1) =>
    update((s) => {
      const i = s.nodes.findIndex((n) => n.id === id);
      const j = i + dir;
      if (j < 0 || j >= s.nodes.length) return s;
      const nodes = [...s.nodes];
      [nodes[i], nodes[j]] = [nodes[j], nodes[i]];
      return { ...s, nodes };
    });

  const openRow = (row: Row) => setView({ kind: "node", id: row.nodeId, rowId: row.id });
  const openNode = (id: string) => setView({ kind: "node", id });
  const openMarkup = (m: Markup) => setView({ kind: "pids", id: m.attachmentId, markupId: m.id });
  const openChange = (c: ChangeEntry) => {
    const row = study.rows.find((r) => r.id === c.rowId);
    if (row) return openRow(row);
    if (study.nodes.some((n) => n.id === c.nodeId)) openNode(c.nodeId);
  };

  const isView = (k: View["kind"], id?: string) => view.kind === k && (!id || (view.kind === "node" && view.id === id));
  const currentNode = view.kind === "node" ? study.nodes.find((n) => n.id === view.id) : undefined;
  const openActions = study.rows.filter((r) => r.recommendations.trim() && r.status !== "Closed").length;
  const pidCount = study.attachments.filter((a) => a.kind === "pid").length;
  const collapsed = prefs.sidebarCollapsed;

  const navButton = (
    kind: "dashboard" | "study" | "landscape" | "actions" | "map" | "database" | "matrix" | "history" | "pids" | "registers",
    label: string,
    icon: () => React.ReactNode,
    command: string,
    extra?: React.ReactNode,
  ) => (
    <button
      className={`nav-item ${isView(kind) ? "active" : ""}`}
      onClick={() => setView({ kind } as View)}
      title={`${label}${hint(keymap, command)}`}
    >
      <span className="nav-icon">{icon()}</span>
      <span className="nav-label">{label}</span>
      {extra}
    </button>
  );

  // Sidebar width is dragged from its edge.
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = prefs.sidebarWidth;
    const move = (ev: PointerEvent) => {
      const w = Math.min(420, Math.max(180, startW + ev.clientX - startX));
      setPrefs((p) => ({ ...p, sidebarWidth: w }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setPrefs((p) => {
        savePreferences(p);
        return p;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const saveStatus = dirty
    ? path && prefs.autosave
      ? "Unsaved · autosaving"
      : "Unsaved changes"
    : lastSaved
      ? `${lastSaved.auto ? "Autosaved" : "Saved"} ${relativeTime(lastSaved.time)}`
      : "";

  return (
    <KeyMapContext.Provider value={keymap}>
      <div className="app">
        <header className="topbar">
          <div className="doc">
            <button
              className="icon-btn topbar-icon"
              onClick={() => runCommand("toggle-sidebar")}
              title={`${collapsed ? "Show" : "Hide"} sidebar${hint(keymap, "toggle-sidebar")}`}
              aria-label="Toggle sidebar"
            >
              <Icon.sidebar />
            </button>
            <span className="doc-name">{study.info.title || "Untitled study"}</span>
            <span className="muted doc-file">
              {docName}
              {dirty && <span className="dirty" title="Unsaved changes"> ●</span>}
            </span>
            {saveStatus && <span className="save-status muted">{saveStatus}</span>}
          </div>
          <div className="toolbar">
            {notice && <span className="notice">{notice}</span>}
            <span className="tool-group">
              <button className="icon-btn topbar-icon" onClick={studyStore.undo} disabled={!studyStore.canUndo} title={`Undo${hint(keymap, "undo")}`} aria-label="Undo">
                <Icon.undo />
              </button>
              <button className="icon-btn topbar-icon" onClick={studyStore.redo} disabled={!studyStore.canRedo} title={`Redo${hint(keymap, "redo")}`} aria-label="Redo">
                <Icon.redo />
              </button>
            </span>
            <label className="autosave-toggle" title={path ? `Save to ${docName} ${prefs.autosaveDelay} s after each change` : "Autosave starts once the study has been saved to a file"}>
              <input type="checkbox" checked={prefs.autosave} onChange={(e) => setPref("autosave", e.target.checked)} />
              <span>Autosave</span>
            </label>
            <button className="icon-btn topbar-icon" onClick={() => setShowShortcuts(true)} title={`Keyboard shortcuts${hint(keymap, "shortcuts")}`} aria-label="Keyboard shortcuts">
              <Icon.keyboard />
            </button>
            <button
              className="icon-btn topbar-icon"
              onClick={toggleTheme}
              title={`${theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}${hint(keymap, "toggle-theme")}`}
              aria-label="Toggle dark mode"
            >
              {theme === "dark" ? <Icon.sun /> : <Icon.moon />}
            </button>
            <button className="btn" onClick={newFile} title={`New study${hint(keymap, "new")}`}>New</button>
            <button className="btn" onClick={() => openFile()} title={`Open study${hint(keymap, "open")}`}>Open</button>
            <button className="btn" onClick={() => saveFile()} title={`Save${hint(keymap, "save")}`}>Save</button>
            <button className="btn primary" onClick={exportFile} title={`Export to Excel${hint(keymap, "export")}`}>Export to Excel</button>
          </div>
        </header>

        <div className="body">
          <nav className={`sidebar ${collapsed ? "collapsed" : ""}`} style={collapsed ? undefined : { width: prefs.sidebarWidth }}>
            {navButton("dashboard", "Dashboard", Icon.dashboard, "view-dashboard")}
            {navButton("study", "Study details", Icon.study, "view-study")}

            <div className="nav-section">
              <span>Nodes</span>
              <button className="icon-btn" title="Add node" onClick={addNode}>+</button>
            </div>
            {study.nodes.length === 0 && !collapsed && <p className="nav-empty">No nodes yet</p>}
            {study.nodes.map((n, i) => {
              const count = study.rows.filter((r) => r.nodeId === n.id).length;
              return (
                <div key={n.id} className={`nav-item node-item ${isView("node", n.id) ? "active" : ""}`} title={collapsed ? n.name : undefined}>
                  <button className="node-link" onClick={() => openNode(n.id)}>
                    <span className="node-num">{i + 1}</span>
                    <span className="node-name">{n.name || "Unnamed"}</span>
                    {count > 0 && <span className="count">{count}</span>}
                  </button>
                  <span className="node-tools">
                    <button className="icon-btn" title="Move up" onClick={() => moveNode(n.id, -1)}>↑</button>
                    <button className="icon-btn" title="Move down" onClick={() => moveNode(n.id, 1)}>↓</button>
                    <button className="icon-btn danger" title="Delete node" onClick={() => deleteNode(n.id)}>×</button>
                  </span>
                </div>
              );
            })}

            <div className="nav-section"><span>Drawings</span></div>
            {navButton("pids", "P&IDs", Icon.pid, "view-pids", pidCount > 0 && <span className="count">{pidCount}</span>)}

            <div className="nav-section"><span>Review</span></div>
            {navButton("landscape", "Risk landscape", Icon.landscape, "view-landscape")}
            {navButton("actions", "Action register", Icon.actions, "view-actions", openActions > 0 && <span className="count">{openActions}</span>)}
            {navButton("registers", "Traceability", Icon.trace, "view-registers")}
            {navButton("map", "Risk map", Icon.map, "view-map")}
            {navButton("history", "History", Icon.history, "view-history")}

            <div className="nav-section"><span>Criteria</span></div>
            {navButton("database", "Risk database", Icon.database, "db-open")}
            {navButton("matrix", "Risk matrix", Icon.matrix, "mx-default")}

            <button className="nav-collapse" onClick={() => runCommand("toggle-sidebar")} title={`${collapsed ? "Expand" : "Collapse"} sidebar${hint(keymap, "toggle-sidebar")}`}>
              {collapsed ? <Icon.chevronRight /> : <Icon.chevronLeft />}
              {!collapsed && <span>Collapse</span>}
            </button>
          </nav>
          {!collapsed && <div className="sidebar-resizer" onPointerDown={startResize} title="Drag to resize" />}

          <main className="content">
            {view.kind === "dashboard" && (
              <Dashboard
                study={study}
                onOpenNode={openNode}
                onOpenRow={openRow}
                onGo={(kind) => setView({ kind } as View)}
              />
            )}
            {view.kind === "study" && <StudyView study={study} update={update} />}
            {view.kind === "node" && currentNode && (
              <NodeView
                key={`${currentNode.id}-${view.rowId ?? ""}`}
                study={study}
                node={currentNode}
                update={update}
                highlightId={view.rowId}
                notify={flash}
                onOpenItem={(itemId) => setView({ kind: "registers", itemId })}
                onOpenMarkup={openMarkup}
                onOpenPids={() => setView({ kind: "pids" })}
                library={database}
                showSuggested={showSuggested}
                onShowSuggested={setShowSuggested}
                onNewScenario={(name) => setDatabase((db) => withScenario(db, name))}
              />
            )}
            {view.kind === "pids" && (
              <Suspense fallback={<p className="muted pid-loading">Loading viewer…</p>}>
              <PidView
                study={study}
                update={update}
                pidId={view.id}
                markupId={view.markupId}
                onSelectPid={(id) => setView({ kind: "pids", id })}
                onOpenNode={openNode}
                notify={flash}
              />
              </Suspense>
            )}
            {view.kind === "landscape" && <LandscapeView study={study} onOpenRow={openRow} />}
            {view.kind === "registers" && (
              <RegistersView
                key={view.itemId ?? ""}
                study={study}
                update={update}
                itemId={view.itemId}
                onOpenRow={openRow}
                notify={flash}
              />
            )}
            {view.kind === "actions" && <ActionsView study={study} update={update} onOpenRow={openRow} />}
            {view.kind === "map" && (
              <MapView
                study={study}
                onEditMatrix={() => {
                  setMatrixScope("study");
                  setView({ kind: "matrix" });
                }}
              />
            )}
            {view.kind === "history" && (
              <HistoryView
                study={study}
                update={update}
                updateMeta={updateMeta}
                author={prefs.author || osUser}
                onAuthor={(name) => setPref("author", name)}
                onOpenChange={openChange}
                notify={flash}
              />
            )}
            {view.kind === "matrix" && (
              <MatrixEditorView
                scope={matrixScope}
                onScope={setMatrixScope}
                matrix={matrixScope === "default" ? defaultMatrix : study.matrix}
                onChange={matrixScope === "default" ? setDefaultMatrix : (fn) => update((s) => ({ ...s, matrix: fn(s.matrix) }))}
                onRemoveLevel={removeMatrixLevel}
                onDefaultToStudy={defaultMatrixToStudy}
                onStudyToDefault={studyMatrixToDefault}
              />
            )}
            {view.kind === "database" && (
              <RiskDatabaseView
                scope={dbScope}
                onScope={setDbScope}
                categories={dbScope === "database" ? database : study.categories}
                onChange={dbScope === "database" ? setDatabase : (fn) => update((s) => ({ ...s, categories: fn(s.categories) }))}
                onDatabaseToStudy={databaseToStudy}
                onStudyToDatabase={studyToDatabase}
                onRemoveUnused={removeUnused}
              />
            )}
          </main>
        </div>

        {showShortcuts && <ShortcutsDialog keymap={keymap} onChange={setKeymap} onClose={() => setShowShortcuts(false)} onRecording={setRecordingKeys} />}
      </div>
    </KeyMapContext.Provider>
  );
}
