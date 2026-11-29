import { NextResponse } from "next/server";
import { recordClick } from "@/lib/email/sending";
import { getPublicSiteOriginFromRequest } from "@/lib/public-site-url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Click tracking. The destination is looked up from the campaign's frozen link list by
 * index, so this endpoint can never be abused as an open redirect.
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string; idx: string }> }) {
  const { id, idx } = await ctx.params;
  let url: string | null = null;
  try {
    url = await recordClick(id, Number(idx));
  } catch (e) {
    console.error("[email click]", e);
  }
  return NextResponse.redirect(url ?? getPublicSiteOriginFromRequest(request), 302);
}
