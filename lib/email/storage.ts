import { put } from "@vercel/blob";
import { prisma } from "@/lib/prisma";

/**
 * Stores a public image and returns its absolute URL.
 * Uses Vercel Blob when BLOB_READ_WRITE_TOKEN is set; otherwise falls back to Postgres
 * (served, CDN-cacheable, from /api/e/img/{id}).
 */
export async function storeImage(
  bytes: Buffer,
  contentType: string,
  name: string,
  origin: string,
): Promise<string> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (token) {
    const blob = await put(`newsletter/${name}`, bytes, {
      access: "public",
      token,
      contentType,
      addRandomSuffix: true,
    });
    return blob.url;
  }
  const asset = await prisma.emailAsset.create({ data: { contentType, bytes } });
  const ext = contentType === "image/png" ? "png" : contentType === "image/jpeg" ? "jpg" : "img";
  return `${origin}/api/e/img/${asset.id}.${ext}`;
}

/** Extracts the asset id from one of our own /api/e/img URLs (absolute or relative). */
export function localAssetId(src: string): string | null {
  const m = src.match(/\/api\/e\/img\/([a-z0-9]+)(?:\.\w+)?(?:\?.*)?$/i);
  return m ? m[1] : null;
}
