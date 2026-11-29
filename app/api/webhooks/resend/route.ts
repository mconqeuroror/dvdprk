import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { recordProviderEvent } from "@/lib/email/sending";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Verifies the Svix signature Resend attaches to webhooks. */
function verify(body: string, headers: Headers, secret: string): boolean {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !timestamp || !signatures) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signatures.split(" ").some((part) => {
    const sig = Buffer.from(part.split(",")[1] ?? "", "base64");
    return sig.length === expected.length && timingSafeEqual(sig, expected);
  });
}

/**
 * Resend → delivery / bounce / complaint updates.
 * Configure the webhook URL in Resend and put its signing secret in RESEND_WEBHOOK_SECRET.
 */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook secret not configured" }, { status: 503 });
  const body = await request.text();
  if (!verify(body, request.headers, secret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }
  try {
    const event = JSON.parse(body) as { type?: string; data?: { email_id?: string; bounce?: unknown } };
    if (event.type && event.data?.email_id) {
      await recordProviderEvent(event.type, event.data.email_id, {
        provider: "resend",
        ...(event.data.bounce ? { bounce: event.data.bounce } : {}),
      });
    }
  } catch (e) {
    console.error("[resend webhook]", e);
  }
  return NextResponse.json({ ok: true });
}
