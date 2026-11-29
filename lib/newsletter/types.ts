/**
 * Newsletter design document — the JSON the composer edits, the API accepts and the
 * renderer turns into images. Coordinates are CSS pixels on the desktop artboard
 * (600 wide, the email standard). The mobile artboard (375 wide) is derived
 * automatically; any element may carry an `m` override for mobile.
 */

export const DESKTOP_WIDTH = 600;
export const MOBILE_WIDTH = 375;
export const MAX_HEIGHT = 6000;
export const MAX_ELEMENTS = 300;

export type Variant = "desktop" | "mobile";

export type BackgroundPreset =
  | "aurora"
  | "spotlight"
  | "grid"
  | "candles"
  | "mesh"
  | "paper";

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  "aurora",
  "spotlight",
  "grid",
  "candles",
  "mesh",
  "paper",
];

export type Background =
  | { kind: "solid"; color: string }
  | { kind: "linear"; angle: number; from: string; to: string }
  | { kind: "preset"; preset: BackgroundPreset; base: string; accent: string }
  | { kind: "image"; src: string; base: string };

export type ElementType = "text" | "rect" | "ellipse" | "image" | "button" | "line";

export type MobileOverride = {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  size?: number;
  hidden?: boolean;
};

type Base = {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0–1 */
  opacity?: number;
  hidden?: boolean;
  locked?: boolean;
  /** Clicking this area in the email opens this URL. */
  link?: string;
  /** Alt text for screen readers / images-off (defaults to the element's text). */
  alt?: string;
  /** Mobile-only overrides; anything unset is auto-derived from the desktop layout. */
  m?: MobileOverride;
};

export type TextEl = Base & {
  type: "text";
  text: string;
  font: string;
  weight: number;
  size: number;
  color: string;
  align: "left" | "center" | "right";
  /** Multiplier of font size. */
  lineHeight: number;
  /** Pixels. */
  letterSpacing: number;
  upper?: boolean;
  /** Height follows the wrapped text (default true). */
  autoHeight?: boolean;
};

export type ShapeStyle = {
  fill: string;
  /** Second colour → linear gradient from `fill` to `fill2` at `angle` degrees. */
  fill2?: string;
  angle?: number;
  stroke?: string;
  strokeWidth?: number;
  /** Soft drop shadow / glow colour and blur radius. */
  shadow?: string;
  shadowBlur?: number;
};

export type RectEl = Base & ShapeStyle & { type: "rect"; radius: number };
export type EllipseEl = Base & ShapeStyle & { type: "ellipse" };
export type ImageEl = Base & {
  type: "image";
  src: string;
  fit: "cover" | "contain";
  radius: number;
};
export type ButtonEl = Base &
  ShapeStyle & {
    type: "button";
    label: string;
    font: string;
    weight: number;
    size: number;
    color: string;
    radius: number;
    letterSpacing?: number;
    upper?: boolean;
  };
export type LineEl = Base & { type: "line"; color: string };

export type El = TextEl | RectEl | EllipseEl | ImageEl | ButtonEl | LineEl;

export type Design = {
  v: 1;
  /** Desktop artboard height in px (width is always 600). */
  height: number;
  /** Fixed mobile artboard height; null/undefined = automatic. */
  mobileHeight?: number | null;
  /** Colour of the email body around the artboard. */
  outer: string;
  background: Background;
  elements: El[];
  /** Ruler guides dragged out by the user (desktop px). */
  guides?: { x: number[]; y: number[] };
  /** Export format. JPEG is far smaller for gradients/photos. */
  format?: "jpeg" | "png";
};

export const FONT_FAMILIES = [
  "Syne",
  "DM Sans",
  "Inter",
  "Playfair Display",
  "Bebas Neue",
  "JetBrains Mono",
] as const;

export const BRAND = {
  bg: "#010409",
  surface: "#14113a",
  card: "#0f1117",
  accent: "#6243ff",
  text: "#f3f0fe",
  muted: "#a9a6b8",
};

let idCounter = 0;
export function newId(): string {
  idCounter += 1;
  return (
    "e" +
    Date.now().toString(36).slice(-5) +
    Math.floor(Math.random() * 46656)
      .toString(36)
      .padStart(3, "0") +
    idCounter.toString(36)
  );
}

// ───────────────────────── validation / normalisation ─────────────────────────

const COLOR_RE =
  /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\)|transparent)$/;

function color(v: unknown, fallback: string): string {
  return typeof v === "string" && COLOR_RE.test(v.trim()) ? v.trim() : fallback;
}
function optColor(v: unknown): string | undefined {
  return typeof v === "string" && COLOR_RE.test(v.trim()) ? v.trim() : undefined;
}
function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
function str(v: unknown, fallback: string, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : fallback;
}
function font(v: unknown): string {
  return (FONT_FAMILIES as readonly string[]).includes(v as string)
    ? (v as string)
    : "DM Sans";
}

/** Only http(s), mailto and tel links survive; everything else is dropped. */
export function safeLink(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (!s) return undefined;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(s)) return s.slice(0, 2000);
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(s)) return ("https://" + s).slice(0, 2000);
  return undefined;
}

/** Image sources: absolute http(s) URLs or site-relative paths. */
export function safeSrc(v: unknown): string {
  if (typeof v !== "string") return "";
  const s = v.trim();
  if (/^https?:\/\//i.test(s) || (s.startsWith("/") && !s.startsWith("//"))) {
    return s.slice(0, 2000);
  }
  return "";
}

function shape(o: Record<string, unknown>, fallbackFill: string): ShapeStyle {
  return {
    fill: color(o.fill, fallbackFill),
    fill2: optColor(o.fill2),
    angle: o.fill2 ? num(o.angle, 90, 0, 360) : undefined,
    stroke: optColor(o.stroke),
    strokeWidth: o.stroke ? num(o.strokeWidth, 1, 0, 40) : undefined,
    shadow: optColor(o.shadow),
    shadowBlur: o.shadow ? num(o.shadowBlur, 24, 0, 200) : undefined,
  };
}

function mobile(v: unknown): MobileOverride | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const out: MobileOverride = {};
  if (o.x !== undefined) out.x = num(o.x, 0, -2000, 2000);
  if (o.y !== undefined) out.y = num(o.y, 0, -2000, MAX_HEIGHT);
  if (o.w !== undefined) out.w = num(o.w, 10, 1, 2000);
  if (o.h !== undefined) out.h = num(o.h, 10, 1, MAX_HEIGHT);
  if (o.size !== undefined) out.size = num(o.size, 14, 4, 400);
  if (o.hidden !== undefined) out.hidden = Boolean(o.hidden);
  return Object.keys(out).length ? out : undefined;
}

function element(raw: unknown, index: number, seen: Set<string>): El | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const type = o.type as ElementType;
  let id = typeof o.id === "string" && /^[\w-]{1,40}$/.test(o.id) ? o.id : newId();
  if (seen.has(id)) id = newId();
  seen.add(id);
  const base: Base = {
    id,
    name: str(o.name, `${type} ${index + 1}`, 80) || `${type} ${index + 1}`,
    x: num(o.x, 0, -2000, 2000),
    y: num(o.y, 0, -2000, MAX_HEIGHT),
    w: num(o.w, 100, 1, 2000),
    h: num(o.h, 40, 1, MAX_HEIGHT),
  };
  if (o.opacity !== undefined && o.opacity !== 1) base.opacity = num(o.opacity, 1, 0, 1);
  if (o.hidden) base.hidden = true;
  if (o.locked) base.locked = true;
  const link = safeLink(o.link);
  if (link) base.link = link;
  if (typeof o.alt === "string" && o.alt.trim()) base.alt = o.alt.slice(0, 300);
  const m = mobile(o.m);
  if (m) base.m = m;

  switch (type) {
    case "text":
      return {
        ...base,
        type,
        text: str(o.text, "Text", 5000),
        font: font(o.font),
        weight: num(o.weight, 400, 100, 900),
        size: num(o.size, 16, 4, 400),
        color: color(o.color, "#ffffff"),
        align: o.align === "center" || o.align === "right" ? o.align : "left",
        lineHeight: num(o.lineHeight, 1.4, 0.7, 4),
        letterSpacing: num(o.letterSpacing, 0, -10, 60),
        upper: o.upper ? true : undefined,
        autoHeight: o.autoHeight === false ? false : true,
      };
    case "rect":
      return { ...base, type, ...shape(o, "#14113a"), radius: num(o.radius, 0, 0, 1000) };
    case "ellipse":
      return { ...base, type, ...shape(o, "#6243ff") };
    case "image":
      return {
        ...base,
        type,
        src: safeSrc(o.src),
        fit: o.fit === "contain" ? "contain" : "cover",
        radius: num(o.radius, 0, 0, 1000),
      };
    case "button":
      return {
        ...base,
        type,
        ...shape(o, "#6243ff"),
        label: str(o.label, "Button", 200),
        font: font(o.font),
        weight: num(o.weight, 700, 100, 900),
        size: num(o.size, 16, 4, 200),
        color: color(o.color, "#ffffff"),
        radius: num(o.radius, 999, 0, 1000),
        letterSpacing: o.letterSpacing ? num(o.letterSpacing, 0, -10, 60) : undefined,
        upper: o.upper ? true : undefined,
      };
    case "line":
      return { ...base, type, color: color(o.color, "rgba(255,255,255,0.14)") };
    default:
      return null;
  }
}

function background(raw: unknown): Background {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  switch (o.kind) {
    case "solid":
      return { kind: "solid", color: color(o.color, BRAND.bg) };
    case "linear":
      return {
        kind: "linear",
        angle: num(o.angle, 180, 0, 360),
        from: color(o.from, BRAND.surface),
        to: color(o.to, BRAND.bg),
      };
    case "image":
      return { kind: "image", src: safeSrc(o.src), base: color(o.base, BRAND.bg) };
    case "preset":
    default:
      return {
        kind: "preset",
        preset: BACKGROUND_PRESETS.includes(o.preset as BackgroundPreset)
          ? (o.preset as BackgroundPreset)
          : "aurora",
        base: color(o.base, BRAND.bg),
        accent: color(o.accent, BRAND.accent),
      };
  }
}

/**
 * Coerces arbitrary JSON into a valid Design. Never throws: unknown elements are dropped,
 * out-of-range numbers are clamped, unsafe links/sources are removed.
 */
export function normalizeDesign(raw: unknown): Design {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const list = Array.isArray(o.elements) ? o.elements.slice(0, MAX_ELEMENTS) : [];
  const elements = list
    .map((e, i) => element(e, i, seen))
    .filter((e): e is El => e !== null);
  const g = (o.guides && typeof o.guides === "object" ? o.guides : {}) as Record<
    string,
    unknown
  >;
  const guideList = (v: unknown, max: number) =>
    Array.isArray(v)
      ? v
          .map((n) => num(n, NaN, 0, max))
          .filter((n) => Number.isFinite(n))
          .slice(0, 40)
      : [];
  const bg = background(o.background);
  const baseColor =
    bg.kind === "solid" ? bg.color : bg.kind === "linear" ? bg.to : bg.base;
  return {
    v: 1,
    height: Math.round(num(o.height, 900, 100, MAX_HEIGHT)),
    mobileHeight:
      o.mobileHeight === null || o.mobileHeight === undefined
        ? null
        : Math.round(num(o.mobileHeight, 900, 100, MAX_HEIGHT)),
    outer: color(o.outer, baseColor),
    background: bg,
    elements,
    guides: { x: guideList(g.x, DESKTOP_WIDTH), y: guideList(g.y, MAX_HEIGHT) },
    format: o.format === "png" ? "png" : "jpeg",
  };
}

export function elementText(el: El): string {
  if (el.type === "text") return el.upper ? el.text.toUpperCase() : el.text;
  if (el.type === "button") return el.upper ? el.label.toUpperCase() : el.label;
  return "";
}
