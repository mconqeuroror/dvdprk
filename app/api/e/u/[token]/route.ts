import { NextResponse } from "next/server";
import { unsubscribeByToken } from "@/lib/email/sending";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** RFC 8058 one-click unsubscribe (mail clients POST here from the List-Unsubscribe header). */
export async function POST(_request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  await unsubscribeByToken(token, "one-click").catch((e) => console.error("[unsubscribe]", e));
  return new NextResponse(null, { status: 200 });
}

/** Humans who follow the header link land on the confirmation page. */
export async function GET(request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  return NextResponse.redirect(new URL(`/unsubscribe/${encodeURIComponent(token)}`, request.url), 302);
}
