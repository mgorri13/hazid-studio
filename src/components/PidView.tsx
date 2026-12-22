// P&ID viewer: shows the study's drawings, lets the user box areas and link each box to a node,
// with a note. In "Navigate" mode a click on a box opens that node's worksheet; in "Mark up" mode
// boxes are drawn, moved, resized and edited.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { message } from "@tauri-apps/plugin-dialog";
import * as api from "../api";
import { load, store } from "../settings";
import { newNode, uid } from "../defaults";
import { MARKUP_COLORS, addDevFile, cappedScale, exportPng, isPdf, markupColor, openDrawing, type Drawing } from "../pid";
import type { Attachment, Markup, Node, Study } from "../types";

interface Props {
  study: Study;
  update: (fn: (s: Study) => Study) => void;
  /** P&ID to show; the first one when absent. */
  pidId?: string;
  /** Markup to bring into view and select. */
  markupId?: string;
  onSelectPid: (id: string) => void;
  onOpenNode: (nodeId: string) => void;
  notify: (text: string) => void;
}

type Tool = "navigate" | "markup";
type Box = { x: number; y: number; w: number; h: number };
type Drag =
  | { kind: "draw"; start: { x: number; y: number }; box: Box }
  | { kind: "move"; id: string; start: { x: number; y: number }; orig: Box; box: Box }
  | { kind: "resize"; id: string; corner: string; orig: Box; box: Box }
  | { kind: "pan"; sx: number; sy: number; left: number; top: number };

const fail = (e: unknown) => message(String(e), { title: "HAZID Studio", kind: "error" });
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;

export function PidView({ study, update, pidId, markupId, onSelectPid, onOpenNode, notify }: Props) {
  const pids = study.attachments.filter((a) => a.kind === "pid");
  const pid = pids.find((p) => p.id === pidId) ?? pids[0];

  const addPids = async (paths: string[]) => {
    if (paths.length === 0) return;
    try {
      const added = await api.addAttachments("", paths, "pid");
      update((s) => ({ ...s, attachments: [...s.attachments, ...added] }));
      onSelectPid(added[0].id);
    } catch (e) {
      fail(e);
    }
  };

  // Browser preview: pick files with an <input>, since there is no native dialog.
  const fileInput = useRef<HTMLInputElement>(null);
  const addFromBrowser = async (files: FileList | null) => {
    if (!files) return;
    const added: Attachment[] = [];
    for (const f of Array.from(files)) {
      const id = uid();
      addDevFile(id, await f.arrayBuffer());
      added.push({ id, nodeId: "", name: f.name, mime: f.type || "application/pdf", size: f.size, added: new Date().toISOString(), kind: "pid" });
    }
    if (added.length) {
      update((s) => ({ ...s, attachments: [...s.attachments, ...added] }));
      onSelectPid(added[0].id);
    }
  };
  const pickFiles = async () => (isTauri() ? addPids(await api.pickPidPaths()) : fileInput.current?.click());

  // Files dropped on the window while this view is open are added as P&IDs.
  const [dragging, setDragging] = useState(false);
  const addRef = useRef(addPids);
  addRef.current = addPids;
  useEffect(() => {
    if (!isTauri()) return;
    const unlisten = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "over" || e.payload.type === "enter") setDragging(true);
      else if (e.payload.type === "leave") setDragging(false);
      else if (e.payload.type === "drop") {
        setDragging(false);
        addRef.current(e.payload.paths);
      }
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  const removePid = async (a: Attachment) => {
    const n = study.markups.filter((m) => m.attachmentId === a.id).length;
    const ok = await api.confirmDialog(`Remove “${a.name}”${n ? ` and its ${n} markup(s)` : ""} from the study?`, {
      title: "Remove P&ID",
      kind: "warning",
      okLabel: "Remove",
      cancelLabel: "Cancel",
    });
    if (!ok) return;
    update((s) => ({
      ...s,
      attachments: s.attachments.filter((x) => x.id !== a.id),
      markups: s.markups.filter((m) => m.attachmentId !== a.id),
    }));
  };

  return (
    <div className="pid-view">
      <aside className="pid-list">
        <div className="pid-list-head">
          <span>P&IDs</span>
          <button className="btn" onClick={pickFiles}>Add P&ID</button>
          <input ref={fileInput} type="file" accept=".pdf,image/*" multiple hidden onChange={(e) => addFromBrowser(e.target.files)} />
        </div>
        {pids.length === 0 && <p className="muted pid-empty-list">No drawings yet.</p>}
        {pids.map((p) => {
          const n = study.markups.filter((m) => m.attachmentId === p.id).length;
          return (
            <div key={p.id} className={`pid-list-item ${p.id === pid?.id ? "active" : ""}`}>
              <button className="pid-list-link" onClick={() => onSelectPid(p.id)} title={p.name}>
                <span className="pid-ext">{isPdf(p) ? "PDF" : "IMG"}</span>
                <span className="pid-name">{p.name}</span>
                {n > 0 && <span className="count">{n}</span>}
              </button>
              <button className="icon-btn danger" title="Remove P&ID" onClick={() => removePid(p)}>×</button>
            </div>
          );
        })}
      </aside>

      {pid ? (
        <Viewer key={pid.id} study={study} pid={pid} update={update} markupId={markupId} onOpenNode={onOpenNode} notify={notify} />
      ) : (
        <div className="pid-empty">
          <h1>P&IDs</h1>
          <p className="muted">
            Add the study's P&IDs (PDF or image) to view them here, box the area of each node and add notes. Clicking a box
            takes you to that node's worksheet.
          </p>
          <button className="btn primary" onClick={pickFiles}>Add P&ID…</button>
          <p className="muted">You can also drop files onto this window.</p>
        </div>
      )}

      {dragging && (
        <div className="drop-overlay">
          <div>Drop to add as P&ID</div>
        </div>
      )}
    </div>
  );
}

function Viewer({
  study,
  pid,
  update,
  markupId,
  onOpenNode,
  notify,
}: {
  study: Study;
  pid: Attachment;
  update: (fn: (s: Study) => Study) => void;
  markupId?: string;
  onOpenNode: (nodeId: string) => void;
  notify: (text: string) => void;
}) {
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [error, setError] = useState("");
  // Zoom, page and scroll position are remembered per drawing on this computer, so coming back to a
  // P&ID shows it as it was left.
  const viewKey = `pid.view.${pid.id}`;
  const saved = useRef(load<{ zoom: number; page: number; left: number; top: number } | null>(viewKey, null));
  const [page, setPage] = useState(() => study.markups.find((m) => m.id === markupId)?.page ?? saved.current?.page ?? 1);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(() => saved.current?.zoom ?? 0);
  const [tool, setTool] = useState<Tool>("navigate");
  const [selected, setSelected] = useState<string | null>(markupId ?? null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(markupId ?? null);
  // Node new boxes are linked to (picked from "not yet marked" or the last one used).
  const [armed, setArmed] = useState<string>("");
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const anchor = useRef<{ fx: number; fy: number; cx: number; cy: number } | null>(null);

  const nodes = study.nodes;
  const all = study.markups.filter((m) => m.attachmentId === pid.id);
  const onPage = all.filter((m) => m.page === page);
  const sel = all.find((m) => m.id === selected);

  useEffect(() => {
    let live = true;
    setError("");
    openDrawing(pid)
      .then((d) => live && setDrawing(d))
      .catch((e) => live && setError(String(e?.message ?? e)));
    return () => {
      live = false;
    };
  }, [pid]);

  useEffect(() => {
    if (!drawing) return;
    let live = true;
    drawing.size(page).then((s) => live && setSize(s));
    return () => {
      live = false;
    };
  }, [drawing, page]);

  const fit = useCallback(
    (how: "width" | "page") => {
      const el = scroller.current;
      if (!el || !size) return;
      const zw = (el.clientWidth - 48) / size.w;
      const zh = (el.clientHeight - 48) / size.h;
      anchor.current = null;
      setZoom(clamp(how === "width" ? zw : Math.min(zw, zh), MIN_ZOOM, MAX_ZOOM));
    },
    [size],
  );

  // First display of a page: fit it to the width of the viewer.
  // Restore the scroll position once the remembered zoom is laid out (unless a box is being shown).
  const restored = useRef(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    const v = saved.current;
    if (restored.current || !el || !size || !zoom || !sheet.current) return;
    restored.current = true;
    if (v && !markupId && v.page === page) {
      el.scrollLeft = v.left;
      el.scrollTop = v.top;
    }
  });

  // Remember the view while it changes. The position is read while the view is on screen (once it
  // is gone the browser reports 0).
  const pos = useRef({ left: saved.current?.left ?? 0, top: saved.current?.top ?? 0 });
  useEffect(() => {
    const el = scroller.current;
    if (!el || !zoom) return;
    const save = () => store(viewKey, { zoom, page, ...pos.current });
    let t = 0;
    const onScroll = () => {
      pos.current = { left: el.scrollLeft, top: el.scrollTop };
      window.clearTimeout(t);
      t = window.setTimeout(save, 200);
    };
    save();
    el.addEventListener("scroll", onScroll);
    return () => {
      window.clearTimeout(t);
      el.removeEventListener("scroll", onScroll);
      save();
    };
  }, [zoom, page, viewKey]);

  useLayoutEffect(() => {
    if (size && zoom === 0) fit("width");
  }, [size, zoom, fit]);

  // Render the page for the current zoom, shortly after zooming stops.
  useEffect(() => {
    if (!drawing || !size || !zoom || !canvas.current) return;
    const t = window.setTimeout(() => {
      const scale = cappedScale(size.w, size.h, zoom * (window.devicePixelRatio || 1));
      drawing.render(page, canvas.current!, scale).catch((e) => setError(String(e?.message ?? e)));
    }, 120);
    return () => window.clearTimeout(t);
  }, [drawing, page, size, zoom]);

  // Keep the point under the cursor in place when zooming with the wheel.
  useLayoutEffect(() => {
    const a = anchor.current;
    const el = scroller.current;
    const sh = sheet.current;
    if (!a || !el || !sh || !size) return;
    anchor.current = null;
    el.scrollLeft = sh.offsetLeft + a.fx * size.w * zoom - a.cx;
    el.scrollTop = sh.offsetTop + a.fy * size.h * zoom - a.cy;
  }, [zoom, size]);

  // Bring a requested markup into view.
  useEffect(() => {
    if (!flash || !size || !zoom) return;
    const m = study.markups.find((x) => x.id === flash);
    const el = scroller.current;
    const sh = sheet.current;
    if (!m || !el || !sh) return;
    if (m.page !== page) return setPage(m.page);
    el.scrollLeft = sh.offsetLeft + (m.x + m.w / 2) * size.w * zoom - el.clientWidth / 2;
    el.scrollTop = sh.offsetTop + (m.y + m.h / 2) * size.h * zoom - el.clientHeight / 2;
    const t = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(t);
  }, [flash, size, zoom, page, study.markups]);

  const zoomBy = (factor: number, cx?: number, cy?: number) => {
    const el = scroller.current;
    const sh = sheet.current;
    if (!el || !sh || !size) return;
    const px = cx ?? el.clientWidth / 2;
    const py = cy ?? el.clientHeight / 2;
    anchor.current = {
      fx: (el.scrollLeft + px - sh.offsetLeft) / (size.w * zoom),
      fy: (el.scrollTop + py - sh.offsetTop) / (size.h * zoom),
      cx: px,
      cy: py,
    };
    setZoom((z) => clamp(z * factor, MIN_ZOOM, MAX_ZOOM));
  };

  // Ctrl/⌘ + wheel (and trackpad pinch) zooms; a plain wheel scrolls.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  // ---- Markup edits ----

  const setMarkup = (id: string, patch: Partial<Markup>) =>
    update((s) => ({ ...s, markups: s.markups.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));

  const removeMarkup = (id: string) => {
    update((s) => ({ ...s, markups: s.markups.filter((m) => m.id !== id) }));
    setSelected(null);
  };

  const linkNewNode = (markup: Markup) => {
    const node: Node = { ...newNode(nodes.length + 1, [...study.modes.slice(0, 1)]), name: markup.note.trim().slice(0, 60) || `Node ${nodes.length + 1}` };
    update((s) => ({
      ...s,
      nodes: [...s.nodes, node],
      markups: s.markups.map((m) => (m.id === markup.id ? { ...m, nodeId: node.id } : m)),
    }));
    notify(`Created “${node.name}”`);
  };

  // ---- Pointer ----

  const toPage = (e: { clientX: number; clientY: number }) => {
    const r = sheet.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1 || (e.button === 0 && (tool === "navigate" || e.altKey))) {
      // Pan, unless the press is on a box (handled by the box itself in navigate mode).
      if ((e.target as HTMLElement).closest(".pid-box")) return;
      const el = scroller.current!;
      setDrag({ kind: "pan", sx: e.clientX, sy: e.clientY, left: el.scrollLeft, top: el.scrollTop });
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0 || tool !== "markup") return;
    const target = e.target as HTMLElement;
    const handle = target.dataset.corner;
    const boxEl = target.closest<HTMLElement>(".pid-box");
    const p = toPage(e);
    if (handle && boxEl) {
      const m = onPage.find((x) => x.id === boxEl.dataset.id)!;
      setDrag({ kind: "resize", id: m.id, corner: handle, orig: m, box: m });
    } else if (boxEl) {
      const m = onPage.find((x) => x.id === boxEl.dataset.id)!;
      setSelected(m.id);
      setDrag({ kind: "move", id: m.id, start: p, orig: m, box: m });
    } else {
      setSelected(null);
      setDrag({ kind: "draw", start: p, box: { x: p.x, y: p.y, w: 0, h: 0 } });
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.kind === "pan") {
      const el = scroller.current!;
      el.scrollLeft = drag.left - (e.clientX - drag.sx);
      el.scrollTop = drag.top - (e.clientY - drag.sy);
      return;
    }
    const p = toPage(e);
    if (drag.kind === "draw") {
      const s = drag.start;
      setDrag({ ...drag, box: { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) } });
    } else if (drag.kind === "move") {
      const o = drag.orig;
      const x = clamp(o.x + p.x - drag.start.x, 0, 1 - o.w);
      const y = clamp(o.y + p.y - drag.start.y, 0, 1 - o.h);
      setDrag({ ...drag, box: { ...o, x, y } });
    } else if (drag.kind === "resize") {
      const o = drag.orig;
      let [x1, y1, x2, y2] = [o.x, o.y, o.x + o.w, o.y + o.h];
      if (drag.corner.includes("w")) x1 = p.x;
      if (drag.corner.includes("e")) x2 = p.x;
      if (drag.corner.includes("n")) y1 = p.y;
      if (drag.corner.includes("s")) y2 = p.y;
      setDrag({ ...drag, box: { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) } });
    }
  };

  const onPointerUp = () => {
    const d = drag;
    setDrag(null);
    if (!d || d.kind === "pan" || !size) return;
    // Ignore accidental clicks: boxes need a few pixels on screen.
    const big = (b: Box) => b.w * size.w * zoom > 6 && b.h * size.h * zoom > 6;
    if (d.kind === "draw") {
      if (!big(d.box)) return;
      const nodeId = armed && nodes.some((n) => n.id === armed) ? armed : "";
      const m: Markup = { id: uid(), attachmentId: pid.id, page, nodeId, ...d.box, note: "", color: "" };
      update((s) => ({ ...s, markups: [...s.markups, m] }));
      setSelected(m.id);
      // The next unmarked node is a likely next pick.
      if (nodeId) setArmed("");
    } else if ((d.kind === "move" || d.kind === "resize") && big(d.box)) {
      const o = d.orig;
      if (o.x !== d.box.x || o.y !== d.box.y || o.w !== d.box.w || o.h !== d.box.h) setMarkup(d.id, d.box);
    }
  };

  // Delete removes the selected box; Escape deselects. Ignored while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected && tool === "markup") {
        e.preventDefault();
        removeMarkup(selected);
      } else if (e.key === "Escape") {
        setSelected(null);
        setDrag(null);
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === "m" || e.key === "M") setTool("markup");
        if (e.key === "v" || e.key === "V") setTool("navigate");
        if (e.key === "+" || e.key === "=") zoomBy(1.25);
        if (e.key === "-") zoomBy(0.8);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const exportImage = async () => {
    if (!drawing) return;
    try {
      const url = await exportPng(drawing, page, onPage, nodes);
      const base = pid.name.replace(/\.[^.]+$/, "");
      const name = `${base}${drawing.pages > 1 ? ` p${page}` : ""} marked up.png`;
      if (isTauri()) {
        const path = await api.pickPngPath(name);
        if (!path) return;
        await api.saveDataUrl(path, url);
        notify(`Exported ${api.fileName(path)}`);
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
      }
    } catch (e) {
      fail(e);
    }
  };

  const marked = useMemo(() => new Set(study.markups.map((m) => m.nodeId)), [study.markups]);
  const unmarked = nodes.filter((n) => !marked.has(n.id));
  const nodeIndex = (id: string) => nodes.findIndex((n) => n.id === id);

  const shown = (m: Markup): Box => (drag && "id" in drag && drag.id === m.id ? drag.box : m);

  return (
    <div className="pid-main">
      <div className="pid-toolbar">
        <div className="segmented" role="radiogroup" aria-label="Tool">
          <button className={tool === "navigate" ? "active" : ""} onClick={() => setTool("navigate")} title="Navigate (V): drag to pan, click a box to open its node">
            Navigate
          </button>
          <button className={tool === "markup" ? "active" : ""} onClick={() => setTool("markup")} title="Mark up (M): drag to draw a box, drag a box to move it">
            Mark up
          </button>
        </div>
        {drawing && drawing.pages > 1 && (
          <div className="pid-pages">
            <button className="icon-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} title="Previous page">‹</button>
            <span>
              Page {page} / {drawing.pages}
            </span>
            <button className="icon-btn" disabled={page >= drawing.pages} onClick={() => setPage((p) => p + 1)} title="Next page">›</button>
          </div>
        )}
        <div className="pid-zoom">
          <button className="icon-btn" onClick={() => zoomBy(0.8)} title="Zoom out (−)">−</button>
          <span className="pid-zoom-value">{Math.round(zoom * 100)}%</span>
          <button className="icon-btn" onClick={() => zoomBy(1.25)} title="Zoom in (+) — or ⌘/Ctrl + scroll">+</button>
          <button className="btn small" onClick={() => fit("width")}>Fit width</button>
          <button className="btn small" onClick={() => fit("page")}>Fit page</button>
        </div>
        <span className="pid-spacer" />
        <button className="btn small" onClick={exportImage} disabled={!drawing} title="Save this page with its boxes and labels as a PNG image">
          Export image
        </button>
      </div>

      <div className="pid-body">
        <div
          ref={scroller}
          className={`pid-canvas tool-${tool} ${drag?.kind === "pan" ? "panning" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => setDrag(null)}
        >
          {error && <p className="pid-error">Could not show this drawing: {error}</p>}
          {!error && (!drawing || !size) && <p className="muted pid-loading">Loading…</p>}
          {size && zoom > 0 && (
            <div ref={sheet} className="pid-sheet" style={{ width: size.w * zoom, height: size.h * zoom }}>
              <canvas ref={canvas} />
              {onPage.map((m) => {
                const b = shown(m);
                const ni = nodeIndex(m.nodeId);
                const color = markupColor(m, nodes);
                const isSel = m.id === selected;
                return (
                  <div
                    key={m.id}
                    data-id={m.id}
                    className={`pid-box ${isSel ? "selected" : ""} ${m.id === flash ? "flash" : ""} ${ni === -1 ? "unlinked" : ""}`}
                    style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, ["--c" as string]: color }}
                    onPointerEnter={() => setHover(m.id)}
                    onPointerLeave={() => setHover((h) => (h === m.id ? null : h))}
                    onClick={() => {
                      if (tool === "navigate") {
                        if (ni !== -1) onOpenNode(m.nodeId);
                        else {
                          setTool("markup");
                          setSelected(m.id);
                        }
                      }
                    }}
                    onDoubleClick={() => tool === "markup" && ni !== -1 && onOpenNode(m.nodeId)}
                  >
                    <span className="pid-label">
                      {ni === -1 ? "No node" : `${ni + 1} · ${nodes[ni].name || "Unnamed"}`}
                      {m.note && <span className="pid-note-dot" title={m.note}>✎</span>}
                    </span>
                    {hover === m.id && !drag && (m.note || tool === "navigate") && (
                      <span className="pid-tip">
                        {m.note && <span className="pid-tip-note">{m.note}</span>}
                        {tool === "navigate" && <span className="pid-tip-hint">{ni === -1 ? "Click to link a node" : "Click to open the worksheet"}</span>}
                      </span>
                    )}
                    {isSel && tool === "markup" && ["nw", "ne", "sw", "se"].map((c) => <i key={c} className={`pid-handle ${c}`} data-corner={c} />)}
                  </div>
                );
              })}
              {drag?.kind === "draw" && (
                <div
                  className="pid-box drawing"
                  style={{ left: `${drag.box.x * 100}%`, top: `${drag.box.y * 100}%`, width: `${drag.box.w * 100}%`, height: `${drag.box.h * 100}%`, ["--c" as string]: armed ? MARKUP_COLORS[nodeIndex(armed) % MARKUP_COLORS.length] : "#71717a" }}
                />
              )}
            </div>
          )}
        </div>

        <aside className="pid-side">
          {sel ? (
            <div className="pid-editor">
              <div className="pid-side-title">
                <span>Selected box</span>
                <button className="icon-btn" title="Close" onClick={() => setSelected(null)}>×</button>
              </div>
              <label className="field">
                <span>Node</span>
                <select
                  value={sel.nodeId}
                  onChange={(e) => (e.target.value === "__new" ? linkNewNode(sel) : setMarkup(sel.id, { nodeId: e.target.value }))}
                >
                  <option value="">Choose a node…</option>
                  {nodes.map((n, i) => (
                    <option key={n.id} value={n.id}>
                      {i + 1}. {n.name || "Unnamed"}
                    </option>
                  ))}
                  <option value="__new">+ New node (named after the note)</option>
                </select>
              </label>
              <label className="field">
                <span>Note</span>
                <textarea
                  rows={4}
                  value={sel.note}
                  placeholder="e.g. Cooling loop from P-101 to HX-201, including bypass"
                  onChange={(e) => setMarkup(sel.id, { note: e.target.value })}
                />
              </label>
              <div className="field">
                <span>Colour</span>
                <div className="swatches">
                  <button className={`swatch auto ${sel.color === "" ? "active" : ""}`} title="Node colour" onClick={() => setMarkup(sel.id, { color: "" })}>A</button>
                  {MARKUP_COLORS.map((c) => (
                    <button key={c} className={`swatch ${sel.color === c ? "active" : ""}`} style={{ background: c }} title={c} onClick={() => setMarkup(sel.id, { color: c })} />
                  ))}
                </div>
              </div>
              <div className="pid-editor-actions">
                <button className="btn primary" disabled={nodeIndex(sel.nodeId) === -1} onClick={() => onOpenNode(sel.nodeId)}>
                  Open worksheet
                </button>
                <button className="btn danger-btn" onClick={() => removeMarkup(sel.id)}>Delete box</button>
              </div>
            </div>
          ) : (
            <p className="muted pid-hint">
              {tool === "navigate"
                ? "Click a box to open its node's worksheet. Switch to Mark up to draw boxes."
                : "Drag on the drawing to box a node. Select a box to link it to a node and add a note."}
            </p>
          )}

          <div className="pid-side-title"><span>Boxes on this {drawing && drawing.pages > 1 ? "page" : "drawing"}</span></div>
          {onPage.length === 0 && <p className="muted pid-hint">None yet.</p>}
          {onPage.map((m) => {
            const ni = nodeIndex(m.nodeId);
            return (
              <button
                key={m.id}
                className={`pid-mark-item ${m.id === selected ? "active" : ""}`}
                onClick={() => {
                  setSelected(m.id);
                  setFlash(m.id);
                }}
              >
                <i style={{ background: markupColor(m, nodes) }} />
                <span>
                  <b>{ni === -1 ? "No node" : `${ni + 1}. ${nodes[ni].name}`}</b>
                  {m.note && <span className="muted"> — {m.note}</span>}
                </span>
              </button>
            );
          })}

          {unmarked.length > 0 && (
            <>
              <div className="pid-side-title"><span>Nodes not marked on any P&ID</span></div>
              <div className="chips">
                {unmarked.map((n) => (
                  <button
                    key={n.id}
                    className={`chip ${armed === n.id ? "used" : ""}`}
                    title="Draw a box for this node"
                    onClick={() => {
                      setArmed(armed === n.id ? "" : n.id);
                      setTool("markup");
                    }}
                  >
                    {nodeIndex(n.id) + 1}. {n.name || "Unnamed"}
                  </button>
                ))}
              </div>
              {armed && <p className="muted pid-hint">Drag on the drawing to box “{nodes[nodeIndex(armed)]?.name}”.</p>}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
