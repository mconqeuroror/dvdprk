/**
 * Layout resolution shared by the browser editor and the server renderer:
 * text wrapping, automatic mobile reflow, and link slicing.
 * Only needs something that can measure text (a Canvas 2D context).
 */
import {
  DESKTOP_WIDTH,
  MOBILE_WIDTH,
  elementText,
  type Design,
  type El,
  type TextEl,
  type Variant,
} from "./types";

export type Ctx2D = CanvasRenderingContext2D;

/** An element with final geometry for one variant. */
export type Laid = {
  el: El;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Font size for text/button (variant-specific). */
  size: number;
  /** Wrapped lines (text only). */
  lines?: string[];
  hidden: boolean;
  /** True when geometry comes from an explicit mobile override. */
  overridden: boolean;
};

export type Layout = {
  variant: Variant;
  width: number;
  height: number;
  items: Laid[];
};

export const MOBILE_SCALE = MOBILE_WIDTH / DESKTOP_WIDTH;
/** Body copy never shrinks below this on mobile (unless it was smaller on desktop). */
const MOBILE_MIN_TEXT = 14;

export function fontString(weight: number, size: number, family: string): string {
  return `${Math.round(weight)} ${size}px "${family}", "DM Sans", sans-serif`;
}

function setSpacing(ctx: Ctx2D, px: number) {
  if ("letterSpacing" in ctx) {
    (ctx as unknown as { letterSpacing: string }).letterSpacing = `${px}px`;
  }
}

export function applyTextStyle(
  ctx: Ctx2D,
  weight: number,
  size: number,
  family: string,
  letterSpacing: number,
) {
  ctx.font = fontString(weight, size, family);
  setSpacing(ctx, letterSpacing);
}

/** Greedy word wrap honouring explicit newlines; breaks over-long words by character. */
export function wrapText(ctx: Ctx2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (para.trim() === "") {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      if (ctx.measureText(word).width <= maxWidth) {
        line = word;
        continue;
      }
      // Prefer breaking after hyphens/slashes before falling back to characters.
      const parts = word.split(/(?<=[-/])/);
      if (parts.length > 1 && parts.every((p) => ctx.measureText(p).width <= maxWidth)) {
        let acc = "";
        for (const p of parts) {
          if (acc && ctx.measureText(acc + p).width > maxWidth) {
            out.push(acc);
            acc = p;
          } else acc += p;
        }
        line = acc;
        continue;
      }
      let chunk = "";
      for (const ch of word) {
        if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
          out.push(chunk);
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      line = chunk;
    }
    out.push(line);
  }
  return out;
}

function measureTextBlock(ctx: Ctx2D, el: TextEl, width: number, size: number, scale: number) {
  applyTextStyle(ctx, el.weight, size, el.font, el.letterSpacing * scale);
  const lines = wrapText(ctx, elementText(el), Math.max(1, width));
  setSpacing(ctx, 0);
  return { lines, height: Math.ceil(lines.length * size * el.lineHeight) };
}

export function mobileFontSize(desktopSize: number): number {
  const scaled = desktopSize * MOBILE_SCALE;
  // Small labels shrink only slightly — they sit in boxes that got narrower.
  if (desktopSize <= MOBILE_MIN_TEXT) return Math.max(Math.min(desktopSize, 10.5), Math.round(desktopSize * 0.88 * 2) / 2);
  // Large display type scales a little less aggressively so headlines keep presence.
  const eased = desktopSize >= 28 ? desktopSize * (MOBILE_SCALE + 0.08) : scaled;
  return Math.round(Math.max(MOBILE_MIN_TEXT, eased) * 2) / 2;
}

function layoutDesktop(ctx: Ctx2D, design: Design): Layout {
  const items: Laid[] = design.elements.map((el) => {
    const item: Laid = {
      el,
      x: el.x,
      y: el.y,
      w: el.w,
      h: el.h,
      size: el.type === "text" || el.type === "button" ? el.size : 0,
      hidden: Boolean(el.hidden),
      overridden: false,
    };
    if (el.type === "text") {
      const m = measureTextBlock(ctx, el, el.w, el.size, 1);
      item.lines = m.lines;
      if (el.autoHeight !== false) item.h = m.height;
    }
    return item;
  });
  return { variant: "desktop", width: DESKTOP_WIDTH, height: design.height, items };
}

/**
 * Mobile auto-layout: scale everything by 375/600, keep text legible (min 14px),
 * then push content down — and stretch the cards behind it — wherever re-wrapped
 * text got taller. Explicit `m` overrides win over all of this.
 */
function layoutMobile(ctx: Ctx2D, design: Design): Layout {
  const s = MOBILE_SCALE;
  const desktop = layoutDesktop(ctx, design);

  // Pass 1: find how much each text block grows once re-wrapped at mobile size.
  type Growth = { at: number; delta: number };
  const growths: Growth[] = [];
  const textMeta = new Map<string, { lines: string[]; h: number; size: number }>();
  for (const d of desktop.items) {
    const el = d.el;
    if (el.type !== "text") continue;
    const hiddenOnMobile = el.m?.hidden ?? el.hidden;
    const size = el.m?.size ?? mobileFontSize(el.size);
    const w = el.m?.w ?? el.w * s;
    const m = measureTextBlock(ctx, el, w, size, size / el.size);
    const h = el.m?.h ?? (el.autoHeight !== false ? m.height : el.h * s);
    textMeta.set(el.id, { lines: m.lines, h, size });
    const autoFlow = el.m?.y === undefined && el.m?.h === undefined;
    const delta = h - d.h * s;
    if (!hiddenOnMobile && autoFlow && delta > 0.5) {
      growths.push({ at: d.y + d.h, delta });
    }
  }
  growths.sort((a, b) => a.at - b.at);

  // Elements stacked at the same bottom edge (columns) must not double-push.
  const merged: Growth[] = [];
  for (const g of growths) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.at - g.at) < 8) last.delta = Math.max(last.delta, g.delta);
    else merged.push({ ...g });
  }

  const shiftAt = (y: number) =>
    merged.reduce((sum, g) => (g.at <= y + 0.5 ? sum + g.delta : sum), 0);
  const growWithin = (y: number, bottom: number) =>
    merged.reduce((sum, g) => (g.at > y + 0.5 && g.at <= bottom + 0.5 ? sum + g.delta : sum), 0);

  let maxBottom = 0;
  const items: Laid[] = desktop.items.map((d) => {
    const el = d.el;
    const o = el.m ?? {};
    const isText = el.type === "text";
    const meta = isText ? textMeta.get(el.id) : undefined;
    const autoY = d.y * s + shiftAt(d.y);
    let h = isText && meta ? meta.h : d.h * s;
    // Containers (cards, panels) stretch with the text they hold.
    if (!isText && (el.type === "rect" || el.type === "image") && o.h === undefined) {
      h += growWithin(d.y, d.y + d.h - 1);
    }
    if (el.type === "line" && o.h === undefined) h = Math.max(1, d.h);
    const item: Laid = {
      el,
      x: o.x ?? d.x * s,
      y: o.y ?? autoY,
      w: o.w ?? d.w * s,
      h: o.h ?? h,
      size:
        el.type === "text"
          ? meta!.size
          : el.type === "button"
            ? (o.size ?? Math.max(13, Math.round(el.size * (s + 0.12) * 2) / 2))
            : 0,
      lines: meta?.lines,
      hidden: Boolean(o.hidden ?? el.hidden),
      overridden: Boolean(el.m && Object.keys(el.m).some((k) => k !== "hidden")),
    };
    if (!item.hidden) maxBottom = Math.max(maxBottom, item.y + item.h);
    return item;
  });

  const autoHeight = Math.ceil(design.height * s + merged.reduce((a, g) => a + g.delta, 0));
  const height = design.mobileHeight ?? Math.max(autoHeight, Math.ceil(Math.min(maxBottom, autoHeight + 400)));
  return { variant: "mobile", width: MOBILE_WIDTH, height, items };
}

export function computeLayout(ctx: Ctx2D, design: Design, variant: Variant): Layout {
  return variant === "mobile" ? layoutMobile(ctx, design) : layoutDesktop(ctx, design);
}

// ───────────────────────── slicing ─────────────────────────

export type Slice = {
  x: number;
  y: number;
  w: number;
  h: number;
  link?: string;
  alt: string;
};
/** A full-width row of the email; multiple cells when side-by-side links need separate targets. */
export type Band = { y: number; h: number; cells: Slice[] };

/** Keep individual images reasonably small: some clients refuse very tall images. */
const MAX_BAND_HEIGHT = 900;

function altFor(layout: Layout, x: number, y: number, w: number, h: number): string {
  const parts: { y: number; x: number; t: string }[] = [];
  for (const it of layout.items) {
    if (it.hidden) continue;
    const cx = it.x + it.w / 2;
    const cy = it.y + it.h / 2;
    if (cx < x || cx >= x + w || cy < y || cy >= y + h) continue;
    const t = (it.el.alt ?? elementText(it.el)).replace(/\s+/g, " ").trim();
    if (t) parts.push({ y: it.y, x: it.x, t });
  }
  parts.sort((a, b) => a.y - b.y || a.x - b.x);
  return parts
    .map((p) => p.t)
    .join(" — ")
    .slice(0, 480);
}

/**
 * Cuts the artboard into horizontal bands so every linked element becomes its own
 * clickable image. Bands containing several different links are split into columns.
 */
export function computeBands(layout: Layout): Band[] {
  const W = layout.width;
  const H = layout.height;
  const linked = layout.items
    .filter((it) => !it.hidden && it.el.link)
    .map((it) => ({
      link: it.el.link as string,
      x0: Math.max(0, Math.round(it.x)),
      x1: Math.min(W, Math.round(it.x + it.w)),
      y0: Math.max(0, Math.round(it.y)),
      y1: Math.min(H, Math.round(it.y + it.h)),
    }))
    .filter((r) => r.x1 > r.x0 && r.y1 > r.y0)
    .sort((a, b) => a.y0 - b.y0);

  type Group = { y0: number; y1: number; rects: typeof linked };
  const groups: Group[] = [];
  for (const r of linked) {
    const last = groups[groups.length - 1];
    if (last && r.y0 < last.y1) {
      last.y1 = Math.max(last.y1, r.y1);
      last.rects.push(r);
    } else {
      groups.push({ y0: r.y0, y1: r.y1, rects: [r] });
    }
  }

  const bands: Band[] = [];
  const plain = (from: number, to: number) => {
    let y = from;
    while (to - y > 0) {
      const h = Math.min(MAX_BAND_HEIGHT, to - y);
      bands.push({ y, h, cells: [{ x: 0, y, w: W, h, alt: altFor(layout, 0, y, W, h) }] });
      y += h;
    }
  };

  let cursor = 0;
  for (const g of groups) {
    if (g.y0 > cursor) plain(cursor, g.y0);
    const y = Math.max(cursor, g.y0);
    const h = g.y1 - y;
    if (h <= 0) continue;
    const distinct = Array.from(new Set(g.rects.map((r) => r.link)));
    let cells: Slice[];
    if (distinct.length === 1) {
      cells = [{ x: 0, y, w: W, h, link: distinct[0], alt: altFor(layout, 0, y, W, h) }];
    } else {
      // Merge horizontally-overlapping rects, then cut midway between neighbours.
      const cols: { x0: number; x1: number; link: string }[] = [];
      for (const r of [...g.rects].sort((a, b) => a.x0 - b.x0)) {
        const last = cols[cols.length - 1];
        if (last && r.x0 < last.x1) last.x1 = Math.max(last.x1, r.x1);
        else cols.push({ x0: r.x0, x1: r.x1, link: r.link });
      }
      cells = cols.map((c, i) => {
        const left = i === 0 ? 0 : Math.round((cols[i - 1].x1 + c.x0) / 2);
        const right = i === cols.length - 1 ? W : Math.round((c.x1 + cols[i + 1].x0) / 2);
        return {
          x: left,
          y,
          w: right - left,
          h,
          link: c.link,
          alt: altFor(layout, left, y, right - left, h),
        };
      });
    }
    bands.push({ y, h, cells });
    cursor = y + h;
  }
  if (cursor < H) plain(cursor, H);
  return bands;
}
