import { NextResponse } from "next/server";
import { isValidEmail, normalizeEmail } from "@/lib/email/settings";
import { hasDatabaseUrl, prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const hits = new Map<string, { n: number; reset: number }>();
/** Best-effort per-instance throttle: 8 signups / 10 min per IP. */
function limited(ip: string): boolean {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.reset < now) {
    hits.set(ip, { n: 1, reset: now + 600_000 });
    if (hits.size > 5000) hits.clear();
    return false;
  }
  h.n += 1;
  return h.n > 8;
}

/**
 * Public newsletter signup.
 * POST JSON or form data: { email, name?, tag?, utm_source?, utm_medium?, utm_campaign?, company? }
 * (`company` is a honeypot — leave it empty and hidden.)
 */
export async function POST(request: Request) {
  if (!hasDatabaseUrl()) return NextResponse.json({ error: "Signup unavailable" }, { status: 503 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (limited(ip)) return NextResponse.json({ error: "Too many attempts, try later." }, { status: 429 });

  let data: Record<string, unknown> = {};
  try {
    if (request.headers.get("content-type")?.includes("application/json")) {
      data = (await request.json()) as Record<string, unknown>;
    } else {
      (await request.formData()).forEach((v, k) => {
        data[k] = typeof v === "string" ? v : "";
      });
    }
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  // Bots fill every field; pretend success so they learn nothing.
  if (typeof data.company === "string" && data.company.trim()) return NextResponse.json({ ok: true });
  if (!isValidEmail(data.email)) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });

  const email = normalizeEmail(data.email);
  const s = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const tag = s(data.tag, 60)?.toLowerCase().replace(/\s+/g, "-");
  try {
    const existing = await prisma.emailContact.findUnique({ where: { email } });
    if (!existing) {
      const created = await prisma.emailContact.create({
        data: {
          email,
          name: s(data.name, 200),
          source: "site-form",
          tags: tag ? [tag] : [],
          utmSource: s(data.utm_source, 120),
          utmMedium: s(data.utm_medium, 120),
          utmCampaign: s(data.utm_campaign, 120),
        },
      });
      await prisma.emailEvent.create({ data: { type: "subscribe", contactId: created.id, meta: { via: "site-form" } } });
    } else {
      // The person is asking again themselves, so an earlier unsubscribe is lifted. Bounced /
      // complained addresses stay suppressed.
      const resub = existing.status === "unsubscribed";
      await prisma.emailContact.update({
        where: { id: existing.id },
        data: {
          ...(resub ? { status: "subscribed", unsubscribedAt: null, subscribedAt: new Date() } : {}),
          ...(tag && !existing.tags.includes(tag) ? { tags: { push: tag } } : {}),
          ...(s(data.name, 200) && !existing.name ? { name: s(data.name, 200) } : {}),
        },
      });
      if (resub) {
        await prisma.emailEvent.create({ data: { type: "subscribe", contactId: existing.id, meta: { via: "site-form" } } });
      }
    }
  } catch (e) {
    console.error("[subscribe]", e);
    return NextResponse.json({ error: "Could not subscribe right now." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
