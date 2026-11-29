import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

/** Serves images stored in Postgres (fallback when Vercel Blob is not configured). Immutable → CDN-cached. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const asset = await prisma.emailAsset
    .findUnique({ where: { id: id.replace(/\.\w+$/, "") } })
    .catch(() => null);
  if (!asset) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(asset.bytes), {
    headers: {
      "content-type": asset.contentType,
      "cache-control": "public, max-age=31536000, s-maxage=31536000, immutable",
      "x-content-type-options": "nosniff",
      // SVG uploads are served as images only — never as an executable document.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
