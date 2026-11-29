import { NextResponse } from "next/server";
import { requestOrigin } from "@/lib/email/api-auth";
import { processQueue } from "@/lib/email/sending";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Starts due scheduled campaigns and drains the send queue.
 * Call every minute or so with `Authorization: Bearer $CRON_SECRET` (Vercel Cron does this
 * automatically when CRON_SECRET is set).
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await processQueue(requestOrigin(request), 45_000));
}
