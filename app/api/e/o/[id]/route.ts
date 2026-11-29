import { recordOpen } from "@/lib/email/sending";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** Open-tracking pixel. Always answers with the image, whatever happens. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    await recordOpen(id.replace(/\.gif$/, ""));
  } catch (e) {
    console.error("[email open]", e);
  }
  return new Response(GIF, {
    headers: { "content-type": "image/gif", "cache-control": "no-store, max-age=0" },
  });
}
