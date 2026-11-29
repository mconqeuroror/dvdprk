/**
 * Server-side rendering of a design into email-ready image slices.
 * Node runtime only (uses @napi-rs/canvas).
 */
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { createCanvas, GlobalFonts, loadImage, type Canvas, type Image } from "@napi-rs/canvas";
import { localAssetId, storeImage } from "@/lib/email/storage";
import { prisma } from "@/lib/prisma";
import { FONT_FILES } from "./fonts";
import { computeBands, computeLayout, type Ctx2D } from "./layout";
import { designImageSources, drawDesign, type Drawable } from "./render";
import type { Design, Variant } from "./types";

/** Bump when drawing code changes in a way that should invalidate cached renders. */
const RENDERER_VERSION = 3;
const SCALE = 2;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

export type RenderedCell = {
  /** Width in artboard px (the <img width> attribute). */
  w: number;
  h: number;
  url: string;
  /** Index into `Rendered.links`, when this slice is clickable. */
  link?: number;
  alt: string;
};
export type RenderedVariant = {
  width: number;
  height: number;
  /** One un-sliced image of the whole artboard, for previews. */
  preview: string;
  bands: { h: number; cells: RenderedCell[] }[];
};
export type Rendered = {
  hash: string;
  outer: string;
  /** Distinct destination URLs; click tracking refers to them by index. */
  links: string[];
  desktop: RenderedVariant;
  mobile: RenderedVariant;
  /** Images that could not be loaded while rendering (drawn as empty space). */
  warnings: string[];
};

let fontsReady = false;
function ensureFonts() {
  if (fontsReady) return;
  const dir = path.join(process.cwd(), "public", "fonts", "nl");
  for (const f of FONT_FILES) {
    for (const suffix of ["", "-ext"]) {
      try {
        GlobalFonts.registerFromPath(path.join(dir, `${f.file}${suffix}.woff2`), f.family);
      } catch (e) {
        console.error("[newsletter] font register failed", f.file, e);
      }
    }
  }
  fontsReady = true;
}

/** A context that is only used for measuring text (templates, layout). */
export function measureContext(): Ctx2D {
  ensureFonts();
  return createCanvas(8, 8).getContext("2d") as unknown as Ctx2D;
}

export function designHash(design: Design): string {
  return createHash("sha256")
    .update(`v${RENDERER_VERSION}:` + JSON.stringify(design))
    .digest("hex")
    .slice(0, 32);
}

function isPrivateAddress(ip: string): boolean {
  if (ip.includes(":")) {
    const l = ip.toLowerCase();
    return (
      l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80") || l.startsWith("::ffff:")
    );
  }
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

/** Downloads a remote image, refusing internal/private hosts (SSRF guard). */
export async function fetchRemoteImage(src: string): Promise<{ bytes: Buffer; contentType: string }> {
  const url = new URL(src);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("unsupported protocol");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) {
    throw new Error("host not allowed");
  }
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(12_000),
    headers: { accept: "image/*" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_IMAGE_BYTES) throw new Error("image too large");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("image too large");
  return { bytes, contentType: res.headers.get("content-type")?.split(";")[0] ?? "image/png" };
}

async function loadSource(src: string): Promise<Image> {
  const assetId = localAssetId(src);
  if (assetId) {
    const asset = await prisma.emailAsset.findUnique({ where: { id: assetId } });
    if (!asset) throw new Error("asset missing");
    return loadImage(Buffer.from(asset.bytes));
  }
  if (src.startsWith("/")) {
    const root = path.join(process.cwd(), "public");
    const file = path.normalize(path.join(root, decodeURIComponent(src.split("?")[0])));
    if (!file.startsWith(root + path.sep)) throw new Error("bad path");
    return loadImage(await readFile(file));
  }
  const { bytes } = await fetchRemoteImage(src);
  return loadImage(bytes);
}

async function encode(
  canvas: Canvas,
  format: "jpeg" | "png",
): Promise<{ bytes: Buffer; contentType: string; ext: string }> {
  if (format === "png") {
    return { bytes: await canvas.encode("png"), contentType: "image/png", ext: "png" };
  }
  return { bytes: await canvas.encode("jpeg", 90), contentType: "image/jpeg", ext: "jpg" };
}

/**
 * Renders both variants, slices them along link boundaries, uploads every slice and
 * returns the manifest the email HTML is built from.
 */
export async function renderDesign(design: Design, origin: string): Promise<Rendered> {
  ensureFonts();
  const hash = designHash(design);
  const warnings: string[] = [];
  const images = new Map<string, Drawable>();
  await Promise.all(
    designImageSources(design).map(async (src) => {
      try {
        images.set(src, (await loadSource(src)) as unknown as Drawable);
      } catch (e) {
        warnings.push(`Could not load image ${src}: ${e instanceof Error ? e.message : "error"}`);
      }
    }),
  );
  const getImage = (src: string) => images.get(src) ?? null;
  const links: string[] = [];
  const linkIndex = (url: string) => {
    let i = links.indexOf(url);
    if (i < 0) i = links.push(url) - 1;
    return i;
  };
  const format = design.format === "png" ? "png" : "jpeg";

  const renderVariant = async (variant: Variant): Promise<RenderedVariant> => {
    const layout = computeLayout(measureContext(), design, variant);
    const full = createCanvas(layout.width * SCALE, layout.height * SCALE);
    const ctx = full.getContext("2d") as unknown as Ctx2D;
    drawDesign(ctx, design, layout, { scale: SCALE, getImage });

    const previewEncoded = await encode(full, "jpeg");
    const preview = await storeImage(
      previewEncoded.bytes,
      previewEncoded.contentType,
      `${hash}-${variant}-full.jpg`,
      origin,
    );

    const bands = await Promise.all(
      computeBands(layout).map(async (band, bi) => ({
        h: band.h,
        cells: await Promise.all(
          band.cells.map(async (cell, ci): Promise<RenderedCell> => {
            const c = createCanvas(cell.w * SCALE, cell.h * SCALE);
            c.getContext("2d").drawImage(
              full,
              cell.x * SCALE,
              cell.y * SCALE,
              cell.w * SCALE,
              cell.h * SCALE,
              0,
              0,
              cell.w * SCALE,
              cell.h * SCALE,
            );
            const enc = await encode(c, format);
            const url = await storeImage(
              enc.bytes,
              enc.contentType,
              `${hash}-${variant}-${bi}-${ci}.${enc.ext}`,
              origin,
            );
            return {
              w: cell.w,
              h: cell.h,
              url,
              link: cell.link ? linkIndex(cell.link) : undefined,
              alt: cell.alt,
            };
          }),
        ),
      })),
    );
    return { width: layout.width, height: layout.height, preview, bands };
  };

  const desktop = await renderVariant("desktop");
  const mobile = await renderVariant("mobile");
  return { hash, outer: design.outer, links, desktop, mobile, warnings };
}

/** Small JPEG of the desktop artboard for lists. */
export async function renderThumbnail(design: Design, origin: string): Promise<string> {
  ensureFonts();
  const images = new Map<string, Drawable>();
  await Promise.all(
    designImageSources(design).map(async (src) => {
      try {
        images.set(src, (await loadSource(src)) as unknown as Drawable);
      } catch {
        /* thumbnail only */
      }
    }),
  );
  const layout = computeLayout(measureContext(), design, "desktop");
  const scale = 0.6;
  const visible = Math.min(layout.height, 760);
  const canvas = createCanvas(Math.round(layout.width * scale), Math.round(visible * scale));
  drawDesign(canvas.getContext("2d") as unknown as Ctx2D, design, layout, {
    scale,
    getImage: (src) => images.get(src) ?? null,
  });
  return storeImage(await canvas.encode("jpeg", 82), "image/jpeg", `thumb-${designHash(design)}.jpg`, origin);
}
