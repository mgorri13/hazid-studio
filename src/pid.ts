// Loading and rendering P&IDs (PDF pages or images) for the drawing viewer.
import { isTauri } from "@tauri-apps/api/core";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import * as api from "./api";
import type { Attachment, Markup, Node } from "./types";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export const isPdf = (a: Attachment) => a.mime === "application/pdf" || a.name.toLowerCase().endsWith(".pdf");

/** Colours for markups, one per node in node order unless the user picks another. */
export const MARKUP_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#db2777", "#65a30d"];

export function markupColor(m: Markup, nodes: Node[]): string {
  if (m.color) return m.color;
  const i = nodes.findIndex((n) => n.id === m.nodeId);
  return i === -1 ? "#71717a" : MARKUP_COLORS[i % MARKUP_COLORS.length];
}

// Outside Tauri (plain `npm run dev`) files picked in the browser are kept here instead.
const devFiles = new Map<string, ArrayBuffer>();
export const addDevFile = (id: string, data: ArrayBuffer) => devFiles.set(id, data);

async function bytes(a: Attachment): Promise<ArrayBuffer> {
  const dev = devFiles.get(a.id);
  if (dev) return dev;
  if (!isTauri()) throw new Error("This P&ID is not available in the browser preview.");
  return api.attachmentBytes(a);
}

export interface Drawing {
  pages: number;
  /** Size of a page at 100 % (PDF points or image pixels). */
  size: (page: number) => Promise<{ w: number; h: number }>;
  /** Draws a page into `canvas` at `scale` device pixels per unit. */
  render: (page: number, canvas: HTMLCanvasElement, scale: number) => Promise<void>;
  /** An `<img>` source, for images (shown directly instead of a canvas). */
  imageUrl?: string;
}

const cache = new Map<string, Promise<Drawing>>();

export function openDrawing(a: Attachment): Promise<Drawing> {
  let d = cache.get(a.id);
  if (!d) {
    d = (isPdf(a) ? openPdf(a) : openImage(a)).catch((e) => {
      cache.delete(a.id);
      throw e;
    });
    cache.set(a.id, d);
  }
  return d;
}

async function openPdf(a: Attachment): Promise<Drawing> {
  const data = new Uint8Array(await bytes(a));
  const doc = await pdfjs.getDocument({ data }).promise;
  let task: { cancel: () => void } | null = null;
  return {
    pages: doc.numPages,
    async size(n) {
      const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
      return { w: vp.width, h: vp.height };
    },
    async render(n, canvas, scale) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale });
      // A newer render replaces one still in progress.
      task?.cancel();
      const off = document.createElement("canvas");
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      const t = page.render({ canvas: off, viewport: vp, background: "#ffffff" });
      task = t;
      try {
        await t.promise;
      } catch (e) {
        if ((e as Error)?.name === "RenderingCancelledException") return;
        throw e;
      } finally {
        if (task === t) task = null;
      }
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext("2d")?.drawImage(off, 0, 0);
    },
  };
}

async function openImage(a: Attachment): Promise<Drawing> {
  const url = URL.createObjectURL(new Blob([await bytes(a)], { type: a.mime || "image/png" }));
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth || 1000;
  const h = img.naturalHeight || 700;
  return {
    pages: 1,
    imageUrl: url,
    size: async () => ({ w, h }),
    async render(_n, canvas, scale) {
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    },
  };
}

/** Largest canvas most webviews accept (WebKit's limit is about 16.7 megapixels). */
export const MAX_CANVAS_PIXELS = 16_000_000;

export function cappedScale(w: number, h: number, wanted: number): number {
  return Math.min(wanted, Math.sqrt(MAX_CANVAS_PIXELS / (w * h)), 16384 / Math.max(w, h));
}

/** A PNG of a page with its markups and node labels drawn on top. */
export async function exportPng(
  drawing: Drawing,
  page: number,
  markups: Markup[],
  nodes: Node[],
): Promise<string> {
  const { w, h } = await drawing.size(page);
  const scale = cappedScale(w, h, Math.max(2, 3000 / Math.max(w, h)));
  const canvas = document.createElement("canvas");
  await drawing.render(page, canvas, scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not draw the image");
  const W = canvas.width;
  const H = canvas.height;
  const font = Math.max(12, Math.round(Math.min(W, H) / 70));
  for (const m of markups) {
    const color = markupColor(m, nodes);
    const x = m.x * W;
    const y = m.y * H;
    const bw = m.w * W;
    const bh = m.h * H;
    ctx.fillStyle = `${color}1f`;
    ctx.fillRect(x, y, bw, bh);
    ctx.lineWidth = Math.max(2, font / 6);
    ctx.strokeStyle = color;
    ctx.strokeRect(x, y, bw, bh);
    const ni = nodes.findIndex((n) => n.id === m.nodeId);
    const label = ni === -1 ? "Unassigned" : `${ni + 1}. ${nodes[ni].name}`;
    ctx.font = `600 ${font}px -apple-system, "Segoe UI", sans-serif`;
    const tw = ctx.measureText(label).width + font;
    const ty = y - font * 1.5 >= 0 ? y - font * 1.5 : y;
    ctx.fillStyle = color;
    ctx.fillRect(x, ty, tw, font * 1.5);
    ctx.fillStyle = "#fff";
    ctx.fillText(label, x + font / 2, ty + font * 1.1);
    if (m.note) {
      ctx.font = `${Math.round(font * 0.85)}px -apple-system, "Segoe UI", sans-serif`;
      ctx.fillStyle = color;
      ctx.fillText(m.note.slice(0, 120), x + 4, y + bh + font * 1.1);
    }
  }
  return canvas.toDataURL("image/png");
}
