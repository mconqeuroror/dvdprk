"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  alignItems,
  bounds,
  clearMobileOverride,
  FOLD_Y,
  runChecks,
  SAFE_MARGIN,
  setGeom,
  snap1D,
  snapTargets,
  type AlignKind,
  type Box,
  type Check,
  type SnapLine,
} from "@/lib/newsletter/editor-ops";
import { loadEditorFonts } from "@/lib/newsletter/fonts";
import { computeLayout, fontString, MOBILE_SCALE, type Ctx2D, type Laid } from "@/lib/newsletter/layout";
import { drawDesign, type Drawable } from "@/lib/newsletter/render";
import { buildTemplate, TEMPLATES } from "@/lib/newsletter/templates";
import { BRAND, newId, normalizeDesign, type Design, type El, type Variant } from "@/lib/newsletter/types";
import { ArtboardPanel, ChecksPanel, LayersPanel, PropertiesPanel } from "./panels";
import { PreviewModal } from "./PreviewModal";

type Tool = "select" | "hand" | "text" | "rect" | "ellipse" | "image" | "button" | "line";
type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type View = { zoom: number; x: number; y: number };
type Pt = { x: number; y: number };

type Drag =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "move"; start: Pt; origin: Map<string, Box>; base: Design; moved: boolean }
  | { kind: "resize"; handle: Handle; id: string; origin: Box; start: Pt; base: Design }
  | { kind: "marquee"; start: Pt; baseSel: string[] }
  | { kind: "create"; tool: Tool; start: Pt }
  | { kind: "guide"; axis: "x" | "y"; index: number; base: Design };

type Fx = { snaps: SnapLine[]; marquee: Box | null; label: string | null; createBox: Box | null };
const NO_FX: Fx = { snaps: [], marquee: null, label: null, createBox: null };

const RULER = 20;
const TOOLS: { id: Tool; label: string; key: string; icon: string }[] = [
  { id: "select", label: "Select", key: "V", icon: "↖" },
  { id: "hand", label: "Pan (hold Space)", key: "H", icon: "✋" },
  { id: "text", label: "Text", key: "T", icon: "T" },
  { id: "rect", label: "Rectangle", key: "R", icon: "▭" },
  { id: "ellipse", label: "Ellipse", key: "O", icon: "◯" },
  { id: "line", label: "Divider", key: "L", icon: "―" },
  { id: "image", label: "Image", key: "I", icon: "▣" },
  { id: "button", label: "Button", key: "B", icon: "⬭" },
];
const HANDLE_CURSOR: Record<Handle, string> = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};

function handlesFor(el: El): Handle[] {
  if (el.type === "line") return ["w", "e"];
  if (el.type === "text" && el.autoHeight !== false) return ["w", "e"];
  return ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
}

function handlePoint(b: Box, h: Handle): Pt {
  const x = h.includes("w") ? b.x : h.includes("e") ? b.x + b.w : b.x + b.w / 2;
  const y = h.includes("n") ? b.y : h.includes("s") ? b.y + b.h : b.y + b.h / 2;
  return { x, y };
}

function makeElement(tool: Tool, box: Box): El | null {
  const base = { id: newId(), x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) };
  switch (tool) {
    case "text":
      return { ...base, name: "Text", type: "text", text: "Write something", font: "DM Sans", weight: 400, size: 18, color: "#ffffff", align: "left", lineHeight: 1.45, letterSpacing: 0, autoHeight: true };
    case "rect":
      return { ...base, name: "Rectangle", type: "rect", fill: "rgba(255,255,255,0.06)", stroke: "rgba(255,255,255,0.12)", strokeWidth: 1, radius: 16 };
    case "ellipse":
      return { ...base, name: "Ellipse", type: "ellipse", fill: BRAND.accent };
    case "line":
      return { ...base, h: 1, name: "Divider", type: "line", color: "rgba(255,255,255,0.14)" };
    case "image":
      return { ...base, name: "Image", type: "image", src: "", fit: "cover", radius: 14 };
    case "button":
      return { ...base, name: "Button", type: "button", label: "Call to action", font: "DM Sans", weight: 700, size: 16, color: "#ffffff", fill: BRAND.accent, radius: 999, shadow: BRAND.accent, shadowBlur: 26 };
    default:
      return null;
  }
}

const DEFAULT_SIZE: Record<string, { w: number; h: number }> = {
  text: { w: 320, h: 30 },
  rect: { w: 240, h: 140 },
  ellipse: { w: 120, h: 120 },
  line: { w: 520, h: 1 },
  image: { w: 520, h: 280 },
  button: { w: 240, h: 54 },
};

async function fileToUpload(file: File): Promise<{ data_base64: string; content_type: string }> {
  const toBase64 = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  if (file.type === "image/svg+xml" || file.type === "image/gif") {
    return { data_base64: await toBase64(file), content_type: file.type };
  }
  // Downscale large photos in the browser: emails render at ≤1200px wide anyway.
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / bitmap.width);
  const keepPng = file.type === "image/png" && file.size < 1_200_000 && scale === 1;
  if (keepPng) return { data_base64: await toBase64(file), content_type: "image/png" };
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const type = file.type === "image/png" ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, 0.9));
  if (!blob) throw new Error("Could not process image");
  return { data_base64: await toBase64(blob), content_type: type };
}

export function NewsletterEditor({ id, initialName, initialDoc }: { id: string; initialName: string; initialDoc: unknown }) {
  const router = useRouter();
  const [design, setDesignState] = useState<Design>(() => normalizeDesign(initialDoc));
  const [name, setName] = useState(initialName);
  const [variant, setVariant] = useState<Variant>("desktop");
  const [selection, setSelection] = useState<string[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [view, setView] = useState<View>({ zoom: 1, x: 120, y: 60 });
  const [fx, setFx] = useState<Fx>(NO_FX);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [cursor, setCursor] = useState("default");
  const [editing, setEditing] = useState<string | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const [imgTick, setImgTick] = useState(0);
  const [show, setShow] = useState({ safe: true, fold: true, snap: true, rulers: true });
  const [preview, setPreview] = useState(false);
  const [templates, setTemplates] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [toast, setToast] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [spaceDown, setSpaceDown] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileTarget = useRef<{ kind: "element"; id: string } | { kind: "background" } | null>(null);
  const drag = useRef<Drag | null>(null);
  const designRef = useRef(design);
  const history = useRef<{ past: Design[]; future: Design[]; key: string | null; at: number }>({ past: [], future: [], key: null, at: 0 });
  const clipboard = useRef<El[]>([]);
  const images = useRef(new Map<string, HTMLImageElement | "loading" | "error">());
  const measure = useRef<Ctx2D | null>(null);
  const didFit = useRef(false);

  designRef.current = design;

  // ── history ──
  const setLive = useCallback((next: Design) => {
    designRef.current = next;
    setDesignState(next);
    setSaveState("dirty");
  }, []);

  const commit = useCallback(
    (next: Design, key?: string) => {
      const h = history.current;
      const now = Date.now();
      if (!(key && h.key === key && now - h.at < 900)) {
        h.past.push(designRef.current);
        if (h.past.length > 120) h.past.shift();
      }
      h.key = key ?? null;
      h.at = now;
      h.future = [];
      setLive(next);
    },
    [setLive],
  );

  const pushBase = useCallback((base: Design) => {
    const h = history.current;
    h.past.push(base);
    h.future = [];
    h.key = null;
  }, []);

  const undo = useCallback(() => {
    const h = history.current;
    const prev = h.past.pop();
    if (!prev) return;
    h.future.push(designRef.current);
    h.key = null;
    setLive(prev);
  }, [setLive]);

  const redo = useCallback(() => {
    const h = history.current;
    const next = h.future.pop();
    if (!next) return;
    h.past.push(designRef.current);
    h.key = null;
    setLive(next);
  }, [setLive]);

  // ── fonts, images, layout ──
  useEffect(() => {
    measure.current = document.createElement("canvas").getContext("2d") as Ctx2D;
    loadEditorFonts().then(() => setFontsReady(true));
  }, []);

  const getImage = useCallback(
    (src: string): Drawable | null => {
      void imgTick;
      const hit = images.current.get(src);
      if (hit && hit !== "loading" && hit !== "error") return hit as unknown as Drawable;
      if (!hit) {
        images.current.set(src, "loading");
        const img = new Image();
        img.onload = () => {
          images.current.set(src, img);
          setImgTick((t) => t + 1);
        };
        img.onerror = () => {
          images.current.set(src, "error");
          setImgTick((t) => t + 1);
        };
        img.src = src;
      }
      return null;
    },
    [imgTick],
  );

  const layouts = useMemo(() => {
    if (!measure.current) return null;
    void fontsReady;
    return {
      desktop: computeLayout(measure.current, design, "desktop"),
      mobile: computeLayout(measure.current, design, "mobile"),
    };
  }, [design, fontsReady]);
  const layout = layouts ? layouts[variant] : null;
  const checks = useMemo(() => (layouts ? runChecks(design, layouts.desktop, layouts.mobile) : []), [design, layouts]);
  const selected = useMemo(
    () => (layout ? layout.items.filter((i) => selection.includes(i.el.id)) : []),
    [layout, selection],
  );

  // ── viewport ──
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(
    (l = layout) => {
      if (!l) return;
      const zoom = Math.min(1.5, Math.max(0.2, Math.min((size.w - 140) / l.width, 1.25)));
      setView({ zoom, x: Math.round((size.w - l.width * zoom) / 2), y: 56 });
    },
    [layout, size.w],
  );

  useEffect(() => {
    if (!didFit.current && layout && size.w > 100) {
      didFit.current = true;
      fit(layout);
    }
  }, [layout, size.w, fit]);

  const toWorld = useCallback((sx: number, sy: number): Pt => ({ x: (sx - view.x) / view.zoom, y: (sy - view.y) / view.zoom }), [view]);
  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const zoomAt = useCallback((sx: number, sy: number, factor: number) => {
    setView((v) => {
      const zoom = Math.min(6, Math.max(0.1, v.zoom * factor));
      const wx = (sx - v.x) / v.zoom;
      const wy = (sy - v.y) / v.zoom;
      return { zoom, x: sx - wx * zoom, y: sy - wy * zoom };
    });
  }, []);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0022));
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // ── element mutations ──
  const patchElements = useCallback(
    (ids: string[], fn: (el: El) => El, key?: string) => {
      const d = designRef.current;
      commit({ ...d, elements: d.elements.map((el) => (ids.includes(el.id) ? fn(el) : el)) }, key);
    },
    [commit],
  );

  const addElement = useCallback(
    (el: El) => {
      const d = designRef.current;
      commit({ ...d, elements: [...d.elements, el] });
      setSelection([el.id]);
      setTool("select");
    },
    [commit],
  );

  const removeSelected = useCallback(() => {
    if (!selection.length) return;
    const d = designRef.current;
    commit({ ...d, elements: d.elements.filter((e) => !selection.includes(e.id)) });
    setSelection([]);
  }, [commit, selection]);

  const duplicate = useCallback(
    (els: El[], offset = 16) => {
      if (!els.length) return;
      const copies = els.map((e) => {
        const c = { ...e, id: newId(), name: e.name, x: e.x + offset, y: e.y + offset } as El;
        if (c.m && (c.m.x !== undefined || c.m.y !== undefined)) {
          c.m = { ...c.m, x: c.m.x !== undefined ? c.m.x + offset : undefined, y: c.m.y !== undefined ? c.m.y + offset : undefined };
        }
        return c;
      });
      const d = designRef.current;
      commit({ ...d, elements: [...d.elements, ...copies] });
      setSelection(copies.map((c) => c.id));
    },
    [commit],
  );

  const reorder = useCallback(
    (dir: "front" | "back" | "up" | "down") => {
      const d = designRef.current;
      const els = [...d.elements];
      const picked = els.filter((e) => selection.includes(e.id));
      if (!picked.length) return;
      if (dir === "front" || dir === "back") {
        const rest = els.filter((e) => !selection.includes(e.id));
        commit({ ...d, elements: dir === "front" ? [...rest, ...picked] : [...picked, ...rest] });
        return;
      }
      const order = dir === "up" ? [...els.keys()].reverse() : [...els.keys()];
      for (const i of order) {
        const j = dir === "up" ? i + 1 : i - 1;
        if (!selection.includes(els[i].id) || j < 0 || j >= els.length || selection.includes(els[j].id)) continue;
        [els[i], els[j]] = [els[j], els[i]];
      }
      commit({ ...d, elements: els });
    },
    [commit, selection],
  );

  const applyGeomMap = useCallback(
    (map: Map<string, Partial<Box>>) => {
      const d = designRef.current;
      commit({ ...d, elements: d.elements.map((el) => (map.has(el.id) ? setGeom(el, variant, map.get(el.id)!) : el)) });
    },
    [commit, variant],
  );

  // ── hit testing ──
  const hitElement = useCallback(
    (w: Pt): Laid | null => {
      if (!layout) return null;
      for (let i = layout.items.length - 1; i >= 0; i--) {
        const it = layout.items[i];
        if (it.hidden || it.el.locked) continue;
        const pad = it.el.type === "line" ? 5 / view.zoom : 0;
        if (w.x >= it.x && w.x <= it.x + it.w && w.y >= it.y - pad && w.y <= it.y + it.h + pad) return it;
      }
      return null;
    },
    [layout, view.zoom],
  );

  const hitHandle = useCallback(
    (s: Pt): Handle | null => {
      if (selected.length !== 1 || selected[0].el.locked) return null;
      const it = selected[0];
      for (const h of handlesFor(it.el)) {
        const p = handlePoint(it, h);
        const sx = view.x + p.x * view.zoom;
        const sy = view.y + p.y * view.zoom;
        if (Math.abs(s.x - sx) <= 7 && Math.abs(s.y - sy) <= 7) return h;
      }
      return null;
    },
    [selected, view],
  );

  const guideScale = variant === "mobile" ? MOBILE_SCALE : 1;
  const hitGuide = useCallback(
    (s: Pt): { axis: "x" | "y"; index: number } | null => {
      const g = design.guides ?? { x: [], y: [] };
      for (let i = 0; i < g.x.length; i++) if (Math.abs(view.x + g.x[i] * guideScale * view.zoom - s.x) <= 3) return { axis: "x", index: i };
      for (let i = 0; i < g.y.length; i++) if (Math.abs(view.y + g.y[i] * guideScale * view.zoom - s.y) <= 3) return { axis: "y", index: i };
      return null;
    },
    [design.guides, guideScale, view],
  );

  // ── pointer handling ──
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!layout) return;
    if (editing) setEditing(null);
    const s = local(e);
    const w = toWorld(s.x, s.y);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (e.button === 1 || tool === "hand" || spaceDown) {
      drag.current = { kind: "pan", sx: s.x, sy: s.y, vx: view.x, vy: view.y };
      setCursor("grabbing");
      return;
    }
    if (e.button !== 0) return;

    // Dragging out of a ruler creates a guide.
    if (show.rulers && (s.x < RULER || s.y < RULER) && tool === "select") {
      const axis = s.x < RULER ? "x" : "y";
      const g = design.guides ?? { x: [], y: [] };
      const base = designRef.current;
      const next = { ...base, guides: { x: [...g.x], y: [...g.y] } };
      next.guides[axis].push(Math.round((axis === "x" ? w.x : w.y) / guideScale));
      setLive(next);
      drag.current = { kind: "guide", axis, index: next.guides[axis].length - 1, base };
      return;
    }

    if (tool !== "select") {
      drag.current = { kind: "create", tool, start: w };
      return;
    }

    const handle = hitHandle(s);
    if (handle) {
      const it = selected[0];
      drag.current = { kind: "resize", handle, id: it.el.id, origin: { x: it.x, y: it.y, w: it.w, h: it.h }, start: w, base: designRef.current };
      return;
    }
    const g = hitGuide(s);
    if (g) {
      drag.current = { kind: "guide", axis: g.axis, index: g.index, base: designRef.current };
      return;
    }
    const hit = hitElement(w);
    if (hit) {
      let sel = selection;
      if (e.shiftKey) {
        sel = selection.includes(hit.el.id) ? selection.filter((i) => i !== hit.el.id) : [...selection, hit.el.id];
        setSelection(sel);
        if (!sel.includes(hit.el.id)) return;
      } else if (!selection.includes(hit.el.id)) {
        sel = [hit.el.id];
        setSelection(sel);
      }
      let base = designRef.current;
      let moving = layout.items.filter((i) => sel.includes(i.el.id) && !i.el.locked);
      if (e.altKey) {
        // Alt-drag duplicates: leave the originals in place and move fresh copies.
        const idMap = new Map<string, string>();
        const copies = moving.map((i) => {
          const c = { ...i.el, id: newId() } as El;
          idMap.set(i.el.id, c.id);
          return c;
        });
        base = { ...base, elements: [...base.elements, ...copies] };
        pushBase(designRef.current);
        setLive(base);
        const ids = copies.map((c) => c.id);
        setSelection(ids);
        moving = moving.map((i) => ({ ...i, el: copies.find((c) => c.id === idMap.get(i.el.id))! }));
        drag.current = { kind: "move", start: w, origin: new Map(moving.map((i) => [i.el.id, { x: i.x, y: i.y, w: i.w, h: i.h }])), base, moved: true };
        return;
      }
      drag.current = { kind: "move", start: w, origin: new Map(moving.map((i) => [i.el.id, { x: i.x, y: i.y, w: i.w, h: i.h }])), base, moved: false };
      return;
    }
    if (!e.shiftKey) setSelection([]);
    drag.current = { kind: "marquee", start: w, baseSel: e.shiftKey ? selection : [] };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!layout) return;
    const s = local(e);
    const w = toWorld(s.x, s.y);
    const d = drag.current;
    const threshold = 6 / view.zoom;

    if (!d) {
      if (tool !== "select") return setCursor(tool === "hand" ? "grab" : "crosshair");
      if (spaceDown) return setCursor("grab");
      const h = hitHandle(s);
      if (h) return setCursor(HANDLE_CURSOR[h]);
      const g = hitGuide(s);
      if (g) return setCursor(g.axis === "x" ? "col-resize" : "row-resize");
      const hit = hitElement(w);
      setHoverId(hit?.el.id ?? null);
      setCursor(hit ? "move" : "default");
      return;
    }

    switch (d.kind) {
      case "pan":
        setView((v) => ({ ...v, x: d.vx + (s.x - d.sx), y: d.vy + (s.y - d.sy) }));
        break;
      case "move": {
        let dx = w.x - d.start.x;
        let dy = w.y - d.start.y;
        if (!d.moved && Math.hypot(dx, dy) * view.zoom < 3) break;
        if (!d.moved) {
          d.moved = true;
          pushBase(d.base);
        }
        if (e.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const boxes = Array.from(d.origin.values());
        const bb = bounds(boxes)!;
        const snaps: SnapLine[] = [];
        if (show.snap && !e.ctrlKey) {
          const t = snapTargets(layout, new Set(d.origin.keys()), design.guides ?? { x: [], y: [] });
          const sx = snap1D([bb.x + dx, bb.x + dx + bb.w / 2, bb.x + dx + bb.w], t.xs, threshold);
          const sy = snap1D([bb.y + dy, bb.y + dy + bb.h / 2, bb.y + dy + bb.h], t.ys, threshold);
          dx += sx.delta;
          dy += sy.delta;
          if (sx.at !== null) snaps.push({ axis: "x", at: sx.at, from: 0, to: layout.height });
          if (sy.at !== null) snaps.push({ axis: "y", at: sy.at, from: 0, to: layout.width });
        }
        setLive({
          ...d.base,
          elements: d.base.elements.map((el) => {
            const o = d.origin.get(el.id);
            return o ? setGeom(el, variant, { x: o.x + dx, y: o.y + dy }) : el;
          }),
        });
        setFx({ ...NO_FX, snaps, label: `${Math.round(bb.x + dx)}, ${Math.round(bb.y + dy)}` });
        break;
      }
      case "resize": {
        const o = d.origin;
        let x0 = o.x;
        let y0 = o.y;
        let x1 = o.x + o.w;
        let y1 = o.y + o.h;
        const dx = w.x - d.start.x;
        const dy = w.y - d.start.y;
        if (d.handle.includes("w")) x0 += dx;
        if (d.handle.includes("e")) x1 += dx;
        if (d.handle.includes("n")) y0 += dy;
        if (d.handle.includes("s")) y1 += dy;
        const snaps: SnapLine[] = [];
        if (show.snap && !e.ctrlKey) {
          const t = snapTargets(layout, new Set([d.id]), design.guides ?? { x: [], y: [] });
          if (d.handle.includes("w") || d.handle.includes("e")) {
            const sx = snap1D([d.handle.includes("w") ? x0 : x1], t.xs, threshold);
            if (sx.at !== null) {
              if (d.handle.includes("w")) x0 += sx.delta;
              else x1 += sx.delta;
              snaps.push({ axis: "x", at: sx.at, from: 0, to: layout.height });
            }
          }
          if (d.handle.includes("n") || d.handle.includes("s")) {
            const sy = snap1D([d.handle.includes("n") ? y0 : y1], t.ys, threshold);
            if (sy.at !== null) {
              if (d.handle.includes("n")) y0 += sy.delta;
              else y1 += sy.delta;
              snaps.push({ axis: "y", at: sy.at, from: 0, to: layout.width });
            }
          }
        }
        if (e.shiftKey && d.handle.length === 2 && o.h > 0) {
          const ratio = o.w / o.h;
          const nw = Math.abs(x1 - x0);
          const nh = nw / ratio;
          if (d.handle.includes("n")) y0 = y1 - nh;
          else y1 = y0 + nh;
        }
        if (x1 - x0 < 4) {
          if (d.handle.includes("w")) x0 = x1 - 4;
          else x1 = x0 + 4;
        }
        if (y1 - y0 < 1) {
          if (d.handle.includes("n")) y0 = y1 - 1;
          else y1 = y0 + 1;
        }
        const el = d.base.elements.find((el2) => el2.id === d.id)!;
        const widthOnly = el.type === "text" && el.autoHeight !== false;
        const g: Partial<Box> = widthOnly || el.type === "line" ? { x: x0, w: x1 - x0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        setLive({ ...d.base, elements: d.base.elements.map((el2) => (el2.id === d.id ? setGeom(el2, variant, g) : el2)) });
        setFx({ ...NO_FX, snaps, label: `${Math.round(x1 - x0)} × ${Math.round(widthOnly ? o.h : y1 - y0)}` });
        break;
      }
      case "marquee": {
        const box: Box = { x: Math.min(d.start.x, w.x), y: Math.min(d.start.y, w.y), w: Math.abs(w.x - d.start.x), h: Math.abs(w.y - d.start.y) };
        const inside = layout.items
          .filter((i) => !i.hidden && !i.el.locked && i.x < box.x + box.w && i.x + i.w > box.x && i.y < box.y + box.h && i.y + i.h > box.y)
          .map((i) => i.el.id);
        setSelection(Array.from(new Set([...d.baseSel, ...inside])));
        setFx({ ...NO_FX, marquee: box });
        break;
      }
      case "create": {
        const box: Box = { x: Math.min(d.start.x, w.x), y: Math.min(d.start.y, w.y), w: Math.abs(w.x - d.start.x), h: Math.abs(w.y - d.start.y) };
        setFx({ ...NO_FX, createBox: box, label: `${Math.round(box.w)} × ${Math.round(box.h)}` });
        break;
      }
      case "guide": {
        const cur = designRef.current;
        const g = { x: [...(cur.guides?.x ?? [])], y: [...(cur.guides?.y ?? [])] };
        g[d.axis][d.index] = Math.round((d.axis === "x" ? w.x : w.y) / guideScale);
        setLive({ ...cur, guides: g });
        setFx({ ...NO_FX, label: `${d.axis.toUpperCase()} ${g[d.axis][d.index]}` });
        break;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    setFx(NO_FX);
    if (!d || !layout) return;
    const s = local(e);
    const w = toWorld(s.x, s.y);
    if (d.kind === "pan") return setCursor(tool === "hand" || spaceDown ? "grab" : "default");
    if (d.kind === "resize") {
      if (designRef.current !== d.base) pushBase(d.base);
      return;
    }
    if (d.kind === "guide") {
      const cur = designRef.current;
      const g = { x: [...(cur.guides?.x ?? [])], y: [...(cur.guides?.y ?? [])] };
      // Dropping a guide back onto its ruler removes it.
      if ((d.axis === "x" && s.x < RULER) || (d.axis === "y" && s.y < RULER)) g[d.axis].splice(d.index, 1);
      pushBase(d.base);
      setLive({ ...cur, guides: g });
      return;
    }
    if (d.kind === "create") {
      const k = variant === "mobile" ? 1 / MOBILE_SCALE : 1;
      const dragged = Math.abs(w.x - d.start.x) > 6 || Math.abs(w.y - d.start.y) > 6;
      const def = DEFAULT_SIZE[d.tool];
      const box: Box = dragged
        ? { x: Math.min(d.start.x, w.x) * k, y: Math.min(d.start.y, w.y) * k, w: Math.abs(w.x - d.start.x) * k, h: Math.max(1, Math.abs(w.y - d.start.y)) * k }
        : { x: d.start.x * k - def.w / 2, y: d.start.y * k - def.h / 2, w: def.w, h: def.h };
      const el = makeElement(d.tool, box);
      if (!el) return;
      addElement(el);
      if (el.type === "text") setTimeout(() => setEditing(el.id), 30);
      if (el.type === "image") {
        fileTarget.current = { kind: "element", id: el.id };
        fileRef.current?.click();
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const s = local(e);
    const hit = hitElement(toWorld(s.x, s.y));
    if (!hit) return;
    setSelection([hit.el.id]);
    if (hit.el.type === "text" || hit.el.type === "button") setEditing(hit.el.id);
    if (hit.el.type === "image") {
      fileTarget.current = { kind: "element", id: hit.el.id };
      fileRef.current?.click();
    }
  };

  // ── keyboard ──
  useEffect(() => {
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable));
    };
    const down = (e: KeyboardEvent) => {
      if (typing(e.target) || preview || templates) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (e.code === "Space") {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }
      if (mod && key === "z") {
        e.preventDefault();
        return e.shiftKey ? redo() : undo();
      }
      if (mod && key === "y") {
        e.preventDefault();
        return redo();
      }
      if (mod && key === "a") {
        e.preventDefault();
        return setSelection(designRef.current.elements.filter((el) => !el.locked && !el.hidden).map((el) => el.id));
      }
      if (mod && key === "c") {
        clipboard.current = designRef.current.elements.filter((el) => selection.includes(el.id));
        return;
      }
      if (mod && key === "x") {
        clipboard.current = designRef.current.elements.filter((el) => selection.includes(el.id));
        return removeSelected();
      }
      if (mod && key === "v") {
        if (clipboard.current.length) {
          e.preventDefault();
          duplicate(clipboard.current);
        }
        return;
      }
      if (mod && key === "d") {
        e.preventDefault();
        return duplicate(designRef.current.elements.filter((el) => selection.includes(el.id)));
      }
      if (mod && key === "0") {
        e.preventDefault();
        return fit();
      }
      if (mod && (key === "=" || key === "+")) {
        e.preventDefault();
        return zoomAt(size.w / 2, size.h / 2, 1.2);
      }
      if (mod && key === "-") {
        e.preventDefault();
        return zoomAt(size.w / 2, size.h / 2, 1 / 1.2);
      }
      if (mod) return;
      if (key === "escape") {
        setSelection([]);
        setTool("select");
        return;
      }
      if (key === "delete" || key === "backspace") {
        e.preventDefault();
        return removeSelected();
      }
      if (key === "]") return reorder(e.shiftKey ? "front" : "up");
      if (key === "[") return reorder(e.shiftKey ? "back" : "down");
      if (key.startsWith("arrow") && selected.length) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
        const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
        const d = designRef.current;
        const pos = new Map(selected.map((i) => [i.el.id, { x: i.x + dx, y: i.y + dy }]));
        commit({ ...d, elements: d.elements.map((el) => (pos.has(el.id) && !el.locked ? setGeom(el, variant, pos.get(el.id)!) : el)) }, "nudge");
        return;
      }
      if (key === "enter" && selected.length === 1 && (selected[0].el.type === "text" || selected[0].el.type === "button")) {
        e.preventDefault();
        return setEditing(selected[0].el.id);
      }
      const t = TOOLS.find((x) => x.key.toLowerCase() === key);
      if (t) setTool(t.id);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [commit, duplicate, fit, preview, redo, removeSelected, reorder, selected, selection, size.h, size.w, templates, undo, variant, zoomAt]);

  // ── drawing ──
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !layout) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
    }
    const ctx = canvas.getContext("2d") as Ctx2D;
    const { zoom, x: vx, y: vy } = view;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#07080c";
    ctx.fillRect(0, 0, size.w, size.h);

    // Artboard
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 40;
    ctx.fillStyle = "#000";
    ctx.fillRect(vx, vy, layout.width * zoom, layout.height * zoom);
    ctx.restore();
    ctx.save();
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);
    drawDesign(ctx, design, layout, { scale: 1, getImage, skipTextId: editing, placeholders: true });
    ctx.restore();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const X = (wx: number) => Math.round(vx + wx * zoom) + 0.5;
    const Y = (wy: number) => Math.round(vy + wy * zoom) + 0.5;
    const line = (x0: number, y0: number, x1: number, y1: number) => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    };
    const pill = (text: string, cx: number, cy: number, bg: string) => {
      ctx.font = '600 10px ui-monospace, "SF Mono", Menlo, monospace';
      const w = ctx.measureText(text).width + 10;
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(cx - w / 2, cy - 8, w, 16, 4);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, cx, cy + 0.5);
    };

    // Artboard label
    ctx.font = '500 11px "DM Sans", system-ui, sans-serif';
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(`${variant === "mobile" ? "Mobile" : "Desktop"} · ${layout.width} × ${Math.round(layout.height)}`, vx, vy - 9);

    // Safe area + fold
    if (show.safe) {
      const m = SAFE_MARGIN[variant];
      ctx.strokeStyle = "rgba(34,211,238,0.55)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(X(m), Y(m), Math.round((layout.width - 2 * m) * zoom), Math.round((layout.height - 2 * m) * zoom));
      ctx.setLineDash([]);
    }
    if (show.fold && FOLD_Y[variant] < layout.height) {
      const fy = Y(FOLD_Y[variant]);
      ctx.strokeStyle = "rgba(244,114,182,0.8)";
      ctx.lineWidth = 1;
      ctx.setLineDash([8, 5]);
      line(vx - 14, fy, vx + layout.width * zoom + 14, fy);
      ctx.setLineDash([]);
      ctx.font = '600 10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = "rgba(244,114,182,0.95)";
      ctx.textAlign = "left";
      ctx.fillText("FOLD", vx + layout.width * zoom + 18, fy + 3);
    }

    // User guides
    const g = design.guides ?? { x: [], y: [] };
    ctx.strokeStyle = "rgba(56,189,248,0.9)";
    ctx.lineWidth = 1;
    for (const gx of g.x) line(X(gx * guideScale), 0, X(gx * guideScale), size.h);
    for (const gy of g.y) line(0, Y(gy * guideScale), size.w, Y(gy * guideScale));

    // Hover
    const hover = hoverId && !selection.includes(hoverId) ? layout.items.find((i) => i.el.id === hoverId) : null;
    if (hover && !drag.current) {
      ctx.strokeStyle = "rgba(124,92,255,0.9)";
      ctx.lineWidth = 1;
      ctx.strokeRect(X(hover.x), Y(hover.y), Math.round(hover.w * zoom), Math.round(hover.h * zoom));
    }

    // Selection
    ctx.lineWidth = 1.5;
    for (const it of selected) {
      ctx.strokeStyle = it.overridden && variant === "mobile" ? "#fbbf24" : "#7c5cff";
      ctx.strokeRect(X(it.x), Y(it.y), Math.round(it.w * zoom), Math.round(it.h * zoom));
    }
    if (selected.length > 1) {
      const bb = bounds(selected)!;
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "rgba(124,92,255,0.8)";
      ctx.strokeRect(X(bb.x) - 3, Y(bb.y) - 3, Math.round(bb.w * zoom) + 6, Math.round(bb.h * zoom) + 6);
      ctx.setLineDash([]);
    }
    if (selected.length === 1 && !selected[0].el.locked && !editing) {
      const it = selected[0];
      for (const h of handlesFor(it.el)) {
        const p = handlePoint(it, h);
        ctx.fillStyle = "#fff";
        ctx.strokeStyle = "#7c5cff";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.rect(X(p.x) - 4, Y(p.y) - 4, 8, 8);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Snap guides, marquee, create box
    ctx.strokeStyle = "#ff3b8d";
    ctx.lineWidth = 1;
    for (const s of fx.snaps) {
      if (s.axis === "x") line(X(s.at), Y(s.from) - 12, X(s.at), Y(s.to) + 12);
      else line(X(s.from) - 12, Y(s.at), X(s.to) + 12, Y(s.at));
    }
    for (const box of [fx.marquee, fx.createBox]) {
      if (!box) continue;
      ctx.fillStyle = "rgba(124,92,255,0.14)";
      ctx.strokeStyle = "rgba(124,92,255,0.9)";
      ctx.fillRect(X(box.x), Y(box.y), box.w * zoom, box.h * zoom);
      ctx.strokeRect(X(box.x), Y(box.y), box.w * zoom, box.h * zoom);
    }
    if (fx.label) {
      const bb = fx.createBox ?? bounds(selected);
      if (bb) pill(fx.label, vx + (bb.x + bb.w / 2) * zoom, vy + (bb.y + bb.h) * zoom + 16, "#7c5cff");
    }

    // Rulers
    if (show.rulers) {
      ctx.fillStyle = "#0e1017";
      ctx.fillRect(0, 0, size.w, RULER);
      ctx.fillRect(0, 0, RULER, size.h);
      ctx.strokeStyle = "rgba(255,255,255,0.1)";
      line(0, RULER + 0.5, size.w, RULER + 0.5);
      line(RULER + 0.5, 0, RULER + 0.5, size.h);
      const step = [5, 10, 25, 50, 100, 250, 500].find((s) => s * zoom >= 46) ?? 1000;
      ctx.font = '9px ui-monospace, Menlo, monospace';
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "left";
      for (let wx = Math.floor(-vx / zoom / step) * step; vx + wx * zoom < size.w; wx += step) {
        const sx = X(wx);
        if (sx < RULER) continue;
        line(sx, RULER - 6, sx, RULER);
        ctx.fillText(String(wx), sx + 3, 10);
      }
      for (let wy = Math.floor(-vy / zoom / step) * step; vy + wy * zoom < size.h; wy += step) {
        const sy = Y(wy);
        if (sy < RULER) continue;
        line(RULER - 6, sy, RULER, sy);
        ctx.save();
        ctx.translate(10, sy + 3);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = "right";
        ctx.fillText(String(wy), 0, 0);
        ctx.restore();
      }
      // Selection extent on the rulers
      const bb = bounds(selected);
      if (bb) {
        ctx.fillStyle = "rgba(124,92,255,0.35)";
        ctx.fillRect(vx + bb.x * zoom, 0, bb.w * zoom, RULER);
        ctx.fillRect(0, vy + bb.y * zoom, RULER, bb.h * zoom);
      }
      ctx.fillStyle = "#0e1017";
      ctx.fillRect(0, 0, RULER, RULER);
    }
  }, [design, layout, view, size, selected, selection, hoverId, fx, show, variant, editing, getImage, guideScale]);

  // ── saving ──
  const saveNow = useCallback(
    async (render = false) => {
      setSaveState("saving");
      try {
        const res = await fetch(`/api/v1/designs/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, doc: designRef.current, render }),
        });
        if (!res.ok) throw new Error(String(res.status));
        setSaveState((s) => (s === "saving" ? "saved" : s));
        return true;
      } catch {
        setSaveState("error");
        return false;
      }
    },
    [id, name],
  );

  useEffect(() => {
    if (saveState !== "dirty") return;
    const t = setTimeout(() => void saveNow(false), 1200);
    return () => clearTimeout(t);
  }, [saveState, design, name, saveNow]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (saveState === "dirty" || saveState === "saving") e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saveState]);

  const flash = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 3200);
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const target = fileTarget.current;
    if (!file || !target) return;
    try {
      flash("Uploading image…");
      const payload = await fileToUpload(file);
      const res = await fetch("/api/v1/images", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Upload failed");
      if (target.kind === "background") {
        const d = designRef.current;
        const base = d.background.kind === "solid" ? d.background.color : d.background.kind === "linear" ? d.background.to : d.background.base;
        commit({ ...d, background: { kind: "image", src: json.url, base } });
      } else {
        patchElements([target.id], (el) => (el.type === "image" ? { ...el, src: json.url, alt: el.alt ?? file.name.replace(/\.\w+$/, "").replace(/[-_]+/g, " ") } : el));
      }
      flash("Image added");
    } catch (err) {
      flash(err instanceof Error ? err.message : "Upload failed");
    }
  };

  const applyTemplate = (templateId: string) => {
    if (!measure.current) return;
    const t = TEMPLATES.find((x) => x.id === templateId);
    if (!t) return;
    const next = normalizeDesign(buildTemplate(measure.current, t.id, t.sample, { placeholders: true }));
    commit(next);
    setSelection([]);
    setTemplates(false);
    setTimeout(() => fit(), 0);
  };

  const fitHeight = () => {
    if (!layouts) return;
    const visible = layouts.desktop.items.filter((i) => !i.hidden);
    if (!visible.length) return;
    const bottom = Math.max(...visible.map((i) => i.y + i.h));
    commit({ ...designRef.current, height: Math.ceil(bottom + 40), mobileHeight: null });
  };

  const done = async () => {
    flash("Saving and rendering…");
    if (await saveNow(true)) router.push("/admin/email?tab=designs");
  };

  const editingItem = editing && layout ? layout.items.find((i) => i.el.id === editing) : null;
  const btn = "rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-white/80 hover:bg-white/10 disabled:opacity-30";
  const on = "!border-[var(--dp-accent)] bg-[rgba(98,67,255,0.28)] !text-white";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0b0d14] text-white" style={{ fontFamily: "var(--font-dm-sans), system-ui, sans-serif" }}>
      {/* Top bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
        <Link href="/admin/email?tab=designs" className="text-xs text-white/55 hover:text-white">
          ← Designs
        </Link>
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSaveState("dirty");
          }}
          className="w-52 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-semibold text-white outline-none hover:border-white/10 focus:border-[var(--dp-accent)]"
          aria-label="Design name"
        />
        <span className="h-5 w-px bg-white/10" />
        <div className="flex gap-1">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" title={`${t.label} (${t.key})`} onClick={() => setTool(t.id)} className={`${btn} min-w-8 ${tool === t.id ? on : ""}`}>
              {t.icon}
            </button>
          ))}
        </div>
        <span className="h-5 w-px bg-white/10" />
        <div className="flex overflow-hidden rounded-md border border-white/10">
          {(["desktop", "mobile"] as Variant[]).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => {
                setVariant(v);
                setSelection((s) => s);
                setTimeout(() => layouts && fit(layouts[v]), 0);
              }}
              className={`px-3 py-1.5 text-xs ${variant === v ? "bg-[var(--dp-accent)] text-white" : "text-white/70 hover:bg-white/10"}`}
            >
              {v === "desktop" ? "Desktop 600" : "Mobile 375"}
            </button>
          ))}
        </div>
        <span className="h-5 w-px bg-white/10" />
        <button type="button" className={btn} onClick={undo} title="Undo (⌘Z)">
          ↶
        </button>
        <button type="button" className={btn} onClick={redo} title="Redo (⇧⌘Z)">
          ↷
        </button>
        <button type="button" className={btn} onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.2)}>
          −
        </button>
        <button type="button" className={`${btn} w-14 text-center`} onClick={() => fit()} title="Fit (⌘0)">
          {Math.round(view.zoom * 100)}%
        </button>
        <button type="button" className={btn} onClick={() => zoomAt(size.w / 2, size.h / 2, 1.2)}>
          +
        </button>
        <span className="h-5 w-px bg-white/10" />
        {(
          [
            ["safe", "Safe area"],
            ["fold", "Fold"],
            ["snap", "Snap"],
            ["rulers", "Rulers"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" className={`${btn} ${show[k] ? on : ""}`} onClick={() => setShow((s) => ({ ...s, [k]: !s[k] }))}>
            {label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <span className={`text-[11px] ${saveState === "error" ? "text-red-400" : "text-white/45"}`}>
            {saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving…" : saveState === "dirty" ? "Unsaved changes" : "Save failed"}
          </span>
          {saveState === "error" ? (
            <button type="button" className={btn} onClick={() => void saveNow(false)}>
              Retry
            </button>
          ) : null}
          <button type="button" className={btn} onClick={() => setTemplates(true)}>
            Templates
          </button>
          <button type="button" className={btn} onClick={() => setPreview(true)}>
            Preview
          </button>
          <button type="button" className="rounded-md bg-[var(--dp-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90" onClick={done}>
            Done
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Left: layers + checks */}
        <div className="flex w-60 shrink-0 flex-col border-r border-white/10">
          <div className="px-3 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wider text-white/70">Layers</div>
          <LayersPanel
            design={design}
            selection={selection}
            onSelect={(elId, additive) =>
              setSelection((s) => (additive ? (s.includes(elId) ? s.filter((i) => i !== elId) : [...s, elId]) : [elId]))
            }
            onPatch={(elId, patch) => patchElements([elId], (el) => ({ ...el, ...patch }) as El)}
            onReorder={(elId, toIndex) => {
              const d = designRef.current;
              const from = d.elements.findIndex((e) => e.id === elId);
              if (from < 0) return;
              const els = [...d.elements];
              const [moved] = els.splice(from, 1);
              els.splice(toIndex, 0, moved);
              commit({ ...d, elements: els });
            }}
          />
          <ChecksPanel
            checks={checks}
            variant={variant}
            onFocus={(c: Check) => {
              if (c.variant !== variant) setVariant(c.variant);
              if (c.ids.length) setSelection(c.ids);
            }}
          />
        </div>

        {/* Canvas */}
        <div ref={wrapRef} className="relative min-w-0 flex-1 overflow-hidden">
          <canvas
            ref={canvasRef}
            style={{ width: size.w, height: size.h, cursor, touchAction: "none", display: "block" }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => !drag.current && setHoverId(null)}
            onDoubleClick={onDoubleClick}
          />
          {editingItem && (editingItem.el.type === "text" || editingItem.el.type === "button") ? (
            <textarea
              autoFocus
              rows={1}
              value={editingItem.el.type === "text" ? editingItem.el.text : editingItem.el.label}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                const v = editingItem.el.type === "button" ? e.target.value.replace(/\n/g, " ") : e.target.value;
                patchElements([editingItem.el.id], (el) => (el.type === "text" ? { ...el, text: v } : el.type === "button" ? { ...el, label: v } : el), "text-edit");
              }}
              onBlur={() => setEditing(null)}
              onKeyDown={(e) => {
                if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey || editingItem.el.type === "button"))) {
                  e.preventDefault();
                  setEditing(null);
                }
                e.stopPropagation();
              }}
              style={{
                position: "absolute",
                left: view.x + editingItem.x * view.zoom,
                top:
                  view.y +
                  (editingItem.el.type === "button" ? editingItem.y + (editingItem.h - editingItem.size * 1.3) / 2 : editingItem.y) * view.zoom,
                width: editingItem.w * view.zoom,
                height: (editingItem.el.type === "button" ? editingItem.size * 1.3 : Math.max(editingItem.h, editingItem.size * 1.2)) * view.zoom + 2,
                font: fontString(editingItem.el.weight, editingItem.size * view.zoom, editingItem.el.font),
                lineHeight: editingItem.el.type === "text" ? String(editingItem.el.lineHeight) : "1.3",
                letterSpacing: `${(editingItem.el.letterSpacing ?? 0) * (editingItem.size / editingItem.el.size) * view.zoom}px`,
                color: editingItem.el.color,
                textAlign: editingItem.el.type === "text" ? editingItem.el.align : "center",
                textTransform: editingItem.el.upper ? "uppercase" : "none",
                background: editingItem.el.type === "button" ? "transparent" : "rgba(124,92,255,0.08)",
                outline: "1.5px solid #7c5cff",
                border: 0,
                padding: 0,
                margin: 0,
                resize: "none",
                overflow: "hidden",
                whiteSpace: "pre-wrap",
              }}
            />
          ) : null}
          <div className="pointer-events-none absolute bottom-3 left-8 rounded-md bg-black/55 px-2.5 py-1.5 text-[10px] leading-relaxed text-white/50">
            Drag to move · Alt-drag duplicates · Shift constrains · Ctrl disables snap · Space pans · ⌘/Ctrl+scroll zooms · drag from a ruler for a guide
          </div>
          {toast ? <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded-md bg-white px-3 py-1.5 text-xs font-medium text-black shadow-lg">{toast}</div> : null}
        </div>

        {/* Right: properties */}
        <div className="w-72 shrink-0 overflow-y-auto border-l border-white/10">
          {layout && selected.length ? (
            <PropertiesPanel
              items={selected}
              layout={layout}
              variant={variant}
              onPatch={(patch, key) => patchElements(selection, (el) => ({ ...el, ...patch }) as El, key ? `${key}:${selection.join()}` : undefined)}
              onGeom={(g) => patchElements([selected[0].el.id], (el) => setGeom(el, variant, g), `geom:${Object.keys(g).join()}:${selected[0].el.id}`)}
              onAlign={(kind: AlignKind) => applyGeomMap(alignItems(selected, layout, kind))}
              onResetMobile={() => patchElements(selection, clearMobileOverride)}
              onPickImage={() => {
                fileTarget.current = { kind: "element", id: selected[0].el.id };
                fileRef.current?.click();
              }}
              onOrder={reorder}
            />
          ) : layout ? (
            <ArtboardPanel
              design={design}
              layout={layout}
              variant={variant}
              onChange={(patch, key) => commit({ ...designRef.current, ...patch }, key)}
              onFitHeight={fitHeight}
              onPickBackgroundImage={() => {
                fileTarget.current = { kind: "background" };
                fileRef.current?.click();
              }}
            />
          ) : null}
        </div>
      </div>

      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" className="hidden" onChange={onFile} />

      {preview ? <PreviewModal design={design} name={name} getImage={getImage} onClose={() => setPreview(false)} /> : null}

      {templates ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6" onClick={() => setTemplates(false)}>
          <div className="max-h-full w-full max-w-3xl overflow-y-auto rounded-xl border border-white/10 bg-[#0b0d14] p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-1 flex items-center justify-between">
              <h2 className="font-[family-name:var(--font-syne)] text-lg font-bold">Start from a template</h2>
              <button type="button" className={btn} onClick={() => setTemplates(false)}>
                Close
              </button>
            </div>
            <p className="mb-4 text-xs text-white/50">Replaces the current artboard (you can undo). Every layer stays editable.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {TEMPLATES.map((t) => (
                <button key={t.id} type="button" onClick={() => applyTemplate(t.id)} className="rounded-lg border border-white/10 p-4 text-left hover:border-[var(--dp-accent)] hover:bg-white/5">
                  <div className="text-sm font-semibold text-white">{t.name}</div>
                  <div className="mt-1 text-xs leading-relaxed text-white/55">{t.description}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
