/**
 * Isomorphic renderer: the same drawing code paints the editor canvas in the browser
 * and the final email images on the server (@napi-rs/canvas), so what you design is
 * exactly what gets sent.
 */
import { applyTextStyle, type Ctx2D, type Laid, type Layout } from "./layout";
import type { Background, Design, ShapeStyle } from "./types";

export type Drawable = CanvasImageSource & { width: number; height: number };
export type ImageLookup = (src: string) => Drawable | null | undefined;

export type DrawOptions = {
  /** Device-pixel scale (2 for crisp retina output). */
  scale: number;
  getImage: ImageLookup;
  /** Element id whose text is being edited in an overlay (skipped while editing). */
  skipTextId?: string | null;
  /** Editor only: draw a placeholder where an image has no source / failed to load. */
  placeholders?: boolean;
};

/** Deterministic PRNG so procedural backgrounds are identical on client and server. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function withAlpha(color: string, alpha: number): string {
  const c = color.trim();
  if (c.startsWith("#")) {
    let hex = c.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = hex
        .split("")
        .map((ch) => ch + ch)
        .join("");
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if ([r, g, b].every(Number.isFinite)) return `rgba(${r},${g},${b},${alpha})`;
  }
  const m = c.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const [r, g, b] = m[1].split(",").map((p) => p.trim());
    return `rgba(${r},${g},${b},${alpha})`;
  }
  return c;
}

function glow(
  ctx: Ctx2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  alpha: number,
  w: number,
  h: number,
) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, withAlpha(color, alpha));
  g.addColorStop(0.5, withAlpha(color, alpha * 0.35));
  g.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function linearGradient(
  ctx: Ctx2D,
  x: number,
  y: number,
  w: number,
  h: number,
  angle: number,
  from: string,
  to: string,
) {
  const rad = ((angle - 90) * Math.PI) / 180;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const len = (Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))) / 2;
  const g = ctx.createLinearGradient(
    cx - Math.cos(rad) * len,
    cy - Math.sin(rad) * len,
    cx + Math.cos(rad) * len,
    cy + Math.sin(rad) * len,
  );
  g.addColorStop(0, from);
  g.addColorStop(1, to);
  return g;
}

function drawCover(
  ctx: Ctx2D,
  img: Drawable,
  x: number,
  y: number,
  w: number,
  h: number,
  fit: "cover" | "contain",
) {
  const iw = img.width || 1;
  const ih = img.height || 1;
  const ratio = fit === "cover" ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
  const dw = iw * ratio;
  const dh = ih * ratio;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/** Paints the artboard background. All presets are resolution- and height-independent. */
export function drawBackground(
  ctx: Ctx2D,
  bg: Background,
  w: number,
  h: number,
  getImage: ImageLookup,
) {
  ctx.save();
  if (bg.kind === "solid") {
    ctx.fillStyle = bg.color;
    ctx.fillRect(0, 0, w, h);
  } else if (bg.kind === "linear") {
    ctx.fillStyle = linearGradient(ctx, 0, 0, w, h, bg.angle, bg.from, bg.to);
    ctx.fillRect(0, 0, w, h);
  } else if (bg.kind === "image") {
    ctx.fillStyle = bg.base;
    ctx.fillRect(0, 0, w, h);
    const img = bg.src ? getImage(bg.src) : null;
    if (img) drawCover(ctx, img, 0, 0, w, h, "cover");
  } else {
    const { base, accent } = bg;
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    // Preset geometry is expressed relative to width so desktop/mobile match.
    const u = w / 600;
    switch (bg.preset) {
      case "aurora": {
        glow(ctx, w * 0.1, 40 * u, 420 * u, accent, 0.5, w, h);
        glow(ctx, w * 0.95, 260 * u, 360 * u, "#2b6bff", 0.22, w, h);
        glow(ctx, w * 0.2, h - 80 * u, 460 * u, accent, 0.26, w, h);
        glow(ctx, w * 0.9, h - 20 * u, 300 * u, "#b14cff", 0.16, w, h);
        break;
      }
      case "spotlight": {
        glow(ctx, w / 2, -60 * u, 560 * u, accent, 0.62, w, h);
        glow(ctx, w / 2, 0, 260 * u, "#ffffff", 0.1, w, h);
        const v = ctx.createLinearGradient(0, h - 320 * u, 0, h);
        v.addColorStop(0, withAlpha(accent, 0));
        v.addColorStop(1, withAlpha(accent, 0.16));
        ctx.fillStyle = v;
        ctx.fillRect(0, 0, w, h);
        break;
      }
      case "grid": {
        glow(ctx, w / 2, -40 * u, 520 * u, accent, 0.42, w, h);
        const step = 40 * u;
        ctx.lineWidth = Math.max(0.5, u);
        for (let x = 0; x <= w + 0.5; x += step) {
          ctx.strokeStyle = "rgba(255,255,255,0.045)";
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
        for (let y = 0; y <= h + 0.5; y += step) {
          ctx.strokeStyle = "rgba(255,255,255,0.045)";
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
        // Fade the grid out toward the bottom so content stays readable.
        const fade = ctx.createLinearGradient(0, 0, 0, h);
        fade.addColorStop(0, withAlpha(base, 0));
        fade.addColorStop(Math.min(0.9, (520 * u) / h), withAlpha(base, 0.55));
        fade.addColorStop(1, withAlpha(base, 0.9));
        ctx.fillStyle = fade;
        ctx.fillRect(0, 0, w, h);
        break;
      }
      case "candles": {
        glow(ctx, w * 0.8, 0, 480 * u, accent, 0.4, w, h);
        // Faint candlestick chart rising across the header — on-theme for trading.
        const rnd = mulberry32(1337);
        const n = 26;
        const cw = w / n;
        const top = 30 * u;
        const band = 250 * u;
        let price = 0.72;
        for (let i = 0; i < n; i++) {
          const drift = (rnd() - 0.42) * 0.16;
          const open = price;
          const close = Math.min(0.96, Math.max(0.06, price - drift));
          const hi = Math.min(open, close) - rnd() * 0.07;
          const lo = Math.max(open, close) + rnd() * 0.07;
          price = close;
          const up = close < open;
          const x = i * cw + cw / 2;
          const fadeIn = 0.25 + 0.75 * (i / (n - 1));
          ctx.strokeStyle = withAlpha(up ? accent : "#ffffff", (up ? 0.5 : 0.16) * fadeIn);
          ctx.fillStyle = withAlpha(up ? accent : "#ffffff", (up ? 0.4 : 0.11) * fadeIn);
          ctx.lineWidth = Math.max(1, 1.2 * u);
          ctx.beginPath();
          ctx.moveTo(x, top + hi * band);
          ctx.lineTo(x, top + lo * band);
          ctx.stroke();
          const y0 = top + Math.min(open, close) * band;
          const bh = Math.max(2 * u, Math.abs(close - open) * band);
          ctx.fillRect(x - cw * 0.3, y0, cw * 0.6, bh);
        }
        const fade = ctx.createLinearGradient(0, top, 0, top + band + 90 * u);
        fade.addColorStop(0, withAlpha(base, 0));
        fade.addColorStop(1, base);
        ctx.fillStyle = fade;
        ctx.fillRect(0, top, w, band + 90 * u);
        break;
      }
      case "mesh": {
        glow(ctx, 0, 0, 480 * u, accent, 0.55, w, h);
        glow(ctx, w, 120 * u, 420 * u, "#ff4fa3", 0.26, w, h);
        glow(ctx, w * 0.5, h * 0.5, 520 * u, "#1fb6ff", 0.14, w, h);
        glow(ctx, 0, h, 460 * u, "#ff4fa3", 0.2, w, h);
        glow(ctx, w, h, 460 * u, accent, 0.4, w, h);
        break;
      }
      case "paper": {
        glow(ctx, w / 2, -80 * u, 520 * u, accent, 0.16, w, h);
        ctx.strokeStyle = withAlpha(accent, 0.18);
        ctx.lineWidth = 6 * u;
        ctx.beginPath();
        ctx.moveTo(0, 3 * u);
        ctx.lineTo(w, 3 * u);
        ctx.stroke();
        break;
      }
    }
  }
  ctx.restore();
}

function roundedPath(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (rr <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function paintShape(
  ctx: Ctx2D,
  style: ShapeStyle,
  x: number,
  y: number,
  w: number,
  h: number,
  path: () => void,
  unit: number,
) {
  ctx.save();
  if (style.shadow && (style.shadowBlur ?? 0) > 0) {
    ctx.shadowColor = style.shadow;
    ctx.shadowBlur = (style.shadowBlur ?? 0) * unit;
    ctx.shadowOffsetY = 0;
  }
  ctx.fillStyle = style.fill2
    ? linearGradient(ctx, x, y, w, h, style.angle ?? 90, style.fill, style.fill2)
    : style.fill;
  path();
  if (style.fill !== "transparent" || style.fill2) ctx.fill();
  ctx.restore();
  if (style.stroke && (style.strokeWidth ?? 0) > 0) {
    ctx.save();
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.strokeWidth ?? 1;
    path();
    ctx.stroke();
    ctx.restore();
  }
}

function drawLines(
  ctx: Ctx2D,
  lines: string[],
  x: number,
  y: number,
  w: number,
  size: number,
  lineHeight: number,
  align: "left" | "center" | "right",
) {
  const m = ctx.measureText("Hg");
  const asc = m.fontBoundingBoxAscent ?? size * 0.8;
  const desc = m.fontBoundingBoxDescent ?? size * 0.2;
  const lh = size * lineHeight;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = align;
  const tx = align === "center" ? x + w / 2 : align === "right" ? x + w : x;
  lines.forEach((line, i) => {
    const baseline = y + i * lh + (lh - (asc + desc)) / 2 + asc;
    ctx.fillText(line, tx, baseline);
  });
}

function drawItem(ctx: Ctx2D, it: Laid, layout: Layout, opts: DrawOptions) {
  const el = it.el;
  const { x, y, w, h } = it;
  // Shadows / strokes authored on desktop shrink with the mobile artboard.
  const unit = layout.variant === "mobile" ? layout.width / 600 : 1;
  ctx.save();
  ctx.globalAlpha = el.opacity ?? 1;
  switch (el.type) {
    case "rect":
      paintShape(ctx, el, x, y, w, h, () => roundedPath(ctx, x, y, w, h, el.radius * unit), unit);
      break;
    case "ellipse":
      paintShape(
        ctx,
        el,
        x,
        y,
        w,
        h,
        () => {
          ctx.beginPath();
          ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        },
        unit,
      );
      break;
    case "line":
      ctx.fillStyle = el.color;
      ctx.fillRect(x, y, w, h);
      break;
    case "image": {
      const img = el.src ? opts.getImage(el.src) : null;
      roundedPath(ctx, x, y, w, h, el.radius * unit);
      ctx.clip();
      if (img) {
        drawCover(ctx, img, x, y, w, h, el.fit);
      } else if (opts.placeholders) {
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 5]);
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(255,255,255,0.5)";
        ctx.font = `500 ${Math.min(13, h / 3)}px "DM Sans", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(el.src ? "Loading image…" : "Image — choose a file", x + w / 2, y + h / 2);
      }
      break;
    }
    case "button": {
      paintShape(ctx, el, x, y, w, h, () => roundedPath(ctx, x, y, w, h, el.radius * unit), unit);
      const scale = it.size / el.size;
      applyTextStyle(ctx, el.weight, it.size, el.font, (el.letterSpacing ?? 0) * scale);
      ctx.fillStyle = el.color;
      const label = el.upper ? el.label.toUpperCase() : el.label;
      drawLines(ctx, [label], x, y, w, it.size, h / it.size, "center");
      break;
    }
    case "text": {
      if (opts.skipTextId === el.id) break;
      const scale = it.size / el.size;
      applyTextStyle(ctx, el.weight, it.size, el.font, el.letterSpacing * scale);
      ctx.fillStyle = el.color;
      drawLines(ctx, it.lines ?? [], x, y, w, it.size, el.lineHeight, el.align);
      break;
    }
  }
  ctx.restore();
}

/** Draws a laid-out design at (0,0) in the current transform. */
export function drawDesign(ctx: Ctx2D, design: Design, layout: Layout, opts: DrawOptions) {
  ctx.save();
  ctx.scale(opts.scale, opts.scale);
  ctx.beginPath();
  ctx.rect(0, 0, layout.width, layout.height);
  ctx.clip();
  drawBackground(ctx, design.background, layout.width, layout.height, opts.getImage);
  for (const it of layout.items) {
    if (it.hidden) continue;
    drawItem(ctx, it, layout, opts);
  }
  ctx.restore();
}

/** Every image URL a design needs, for preloading. */
export function designImageSources(design: Design): string[] {
  const out = new Set<string>();
  if (design.background.kind === "image" && design.background.src) {
    out.add(design.background.src);
  }
  for (const el of design.elements) {
    if (el.type === "image" && el.src) out.add(el.src);
  }
  return Array.from(out);
}
