/** Pure geometry helpers for the composer: variant-aware edits, snapping, alignment, lint. */
import type { Laid, Layout } from "./layout";
import { MOBILE_SCALE } from "./layout";
import type { Design, El, Variant } from "./types";

export type Box = { x: number; y: number; w: number; h: number };

export const SAFE_MARGIN: Record<Variant, number> = { desktop: 24, mobile: 16 };
/** Roughly what is visible before scrolling in a typical mail client. */
export const FOLD_Y: Record<Variant, number> = { desktop: 560, mobile: 500 };
export const RECOMMENDED_MAX_HEIGHT: Record<Variant, number> = { desktop: 2600, mobile: 3200 };

const r = (n: number) => Math.round(n);

/** Writes geometry to the right place: base props on desktop, the `m` override on mobile. */
export function setGeom(el: El, variant: Variant, g: Partial<Box>): El {
  const rounded: Partial<Box> = {};
  for (const k of ["x", "y", "w", "h"] as const) {
    if (g[k] !== undefined) rounded[k] = k === "w" || k === "h" ? Math.max(1, r(g[k] as number)) : r(g[k] as number);
  }
  if (variant === "desktop") return { ...el, ...rounded } as El;
  return { ...el, m: { ...(el.m ?? {}), ...rounded } } as El;
}

export function clearMobileOverride(el: El): El {
  const next = { ...el } as El;
  delete next.m;
  return next;
}

export function bounds(items: Box[]): Box | null {
  if (!items.length) return null;
  const x0 = Math.min(...items.map((i) => i.x));
  const y0 = Math.min(...items.map((i) => i.y));
  const x1 = Math.max(...items.map((i) => i.x + i.w));
  const y1 = Math.max(...items.map((i) => i.y + i.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export type SnapLine = { axis: "x" | "y"; at: number; from: number; to: number };

/**
 * Finds the smallest shift that lines one of `edges` up with one of `targets`.
 * Returns the delta to apply and the target hit (for drawing the guide).
 */
export function snap1D(edges: number[], targets: number[], threshold: number): { delta: number; at: number | null } {
  let best = { delta: 0, at: null as number | null, dist: threshold + 1e-6 };
  for (const e of edges) {
    for (const t of targets) {
      const d = Math.abs(t - e);
      if (d < best.dist) best = { delta: t - e, at: t, dist: d };
    }
  }
  return { delta: best.at === null ? 0 : best.delta, at: best.at };
}

export function snapTargets(layout: Layout, exclude: Set<string>, guides: { x: number[]; y: number[] }) {
  const m = SAFE_MARGIN[layout.variant];
  const gs = layout.variant === "mobile" ? MOBILE_SCALE : 1;
  const xs = [0, layout.width / 2, layout.width, m, layout.width - m, ...guides.x.map((g) => g * gs)];
  const ys = [0, layout.height, m, layout.height - m, ...guides.y.map((g) => g * gs)];
  for (const it of layout.items) {
    if (it.hidden || exclude.has(it.el.id)) continue;
    xs.push(it.x, it.x + it.w / 2, it.x + it.w);
    ys.push(it.y, it.y + it.h / 2, it.y + it.h);
  }
  return { xs, ys };
}

export type AlignKind = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom" | "hdist" | "vdist";

/** Aligns to the artboard when one element is selected, to the selection bounds otherwise. */
export function alignItems(items: Laid[], layout: Layout, kind: AlignKind): Map<string, Partial<Box>> {
  const out = new Map<string, Partial<Box>>();
  if (!items.length) return out;
  const frame: Box =
    items.length === 1 ? { x: 0, y: 0, w: layout.width, h: layout.height } : (bounds(items) as Box);
  if (kind === "hdist" || kind === "vdist") {
    if (items.length < 3) return out;
    const horiz = kind === "hdist";
    const sorted = [...items].sort((a, b) => (horiz ? a.x - b.x : a.y - b.y));
    const total = sorted.reduce((s, i) => s + (horiz ? i.w : i.h), 0);
    const span = horiz ? frame.w : frame.h;
    const gap = (span - total) / (sorted.length - 1);
    let cursor = horiz ? frame.x : frame.y;
    for (const it of sorted) {
      out.set(it.el.id, horiz ? { x: cursor } : { y: cursor });
      cursor += (horiz ? it.w : it.h) + gap;
    }
    return out;
  }
  for (const it of items) {
    switch (kind) {
      case "left": out.set(it.el.id, { x: frame.x }); break;
      case "hcenter": out.set(it.el.id, { x: frame.x + (frame.w - it.w) / 2 }); break;
      case "right": out.set(it.el.id, { x: frame.x + frame.w - it.w }); break;
      case "top": out.set(it.el.id, { y: frame.y }); break;
      case "vcenter": out.set(it.el.id, { y: frame.y + (frame.h - it.h) / 2 }); break;
      case "bottom": out.set(it.el.id, { y: frame.y + frame.h - it.h }); break;
    }
  }
  return out;
}

export type Check = { level: "error" | "warn"; message: string; ids: string[]; variant: Variant };

/** Design lint: the things that bite in real inboxes. */
export function runChecks(design: Design, desktop: Layout, mobile: Layout): Check[] {
  const out: Check[] = [];
  for (const layout of [desktop, mobile]) {
    const v = layout.variant;
    const m = SAFE_MARGIN[v];
    const visible = layout.items.filter((i) => !i.hidden);
    const off = visible.filter((i) => i.x + i.w < 0 || i.x > layout.width || i.y > layout.height || i.y + i.h < 0);
    if (off.length) out.push({ level: "warn", variant: v, ids: off.map((i) => i.el.id), message: `${off.length} element(s) sit completely outside the artboard` });
    const cut = visible.filter(
      (i) => (i.el.type === "text" || i.el.type === "button") && !off.includes(i) && (i.x < m - 0.5 || i.x + i.w > layout.width - m + 0.5),
    );
    if (cut.length) out.push({ level: "warn", variant: v, ids: cut.map((i) => i.el.id), message: `${cut.length} text/button element(s) cross the safe margin (${m}px)` });
    const below = visible.filter((i) => i.el.type !== "rect" && i.y + i.h > layout.height + 0.5 && !off.includes(i));
    if (below.length) out.push({ level: "error", variant: v, ids: below.map((i) => i.el.id), message: `${below.length} element(s) are cut off by the bottom of the artboard` });
    if (v === "mobile") {
      const tiny = visible.filter((i) => i.el.type === "text" && i.size < 10.5);
      if (tiny.length) out.push({ level: "warn", variant: v, ids: tiny.map((i) => i.el.id), message: `${tiny.length} text element(s) are under 10.5px on mobile` });
      const small = visible.filter((i) => i.el.link && i.el.type === "button" && i.h < 32);
      if (small.length) out.push({ level: "warn", variant: v, ids: small.map((i) => i.el.id), message: `${small.length} button(s) are shorter than 32px on mobile — hard to tap` });
    }
    if (layout.height > RECOMMENDED_MAX_HEIGHT[v]) {
      out.push({ level: "warn", variant: v, ids: [], message: `Artboard is ${Math.round(layout.height)}px tall — very long emails lose readers` });
    }
    const cta = visible.filter((i) => i.el.type === "button");
    if (cta.length && cta.every((i) => i.y > FOLD_Y[v])) {
      out.push({ level: "warn", variant: v, ids: [cta[0].el.id], message: "No button is visible above the fold" });
    }
  }
  const els = design.elements.filter((e) => !e.hidden);
  const noLink = els.filter((e) => e.type === "button" && !e.link);
  if (noLink.length) out.push({ level: "error", variant: "desktop", ids: noLink.map((e) => e.id), message: `${noLink.length} button(s) have no link` });
  const noSrc = els.filter((e) => e.type === "image" && !e.src);
  if (noSrc.length) out.push({ level: "error", variant: "desktop", ids: noSrc.map((e) => e.id), message: `${noSrc.length} image frame(s) are empty` });
  const noAlt = els.filter((e) => e.type === "image" && e.src && !e.alt && e.w * e.h > 12000);
  if (noAlt.length) out.push({ level: "warn", variant: "desktop", ids: noAlt.map((e) => e.id), message: `${noAlt.length} image(s) have no alt text (shown when images are blocked)` });
  if (!els.some((e) => e.link)) out.push({ level: "warn", variant: "desktop", ids: [], message: "Nothing in this design is clickable" });
  return out;
}
