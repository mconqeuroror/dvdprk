/**
 * Outbound email via Resend's batch endpoint (plain fetch — no SDK).
 * Set EMAIL_DRY_RUN=1 to log instead of sending (local development / staging).
 */
export type OutboundEmail = {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
  /** Used as an idempotency reference and for webhook correlation. */
  sendId: string;
};

export type OutboundResult = { sendId: string; ok: boolean; providerId?: string; error?: string };

export function emailProviderStatus(): { ready: boolean; mode: "resend" | "dry-run" | "none"; reason?: string } {
  if (process.env.EMAIL_DRY_RUN === "1") return { ready: true, mode: "dry-run" };
  if (process.env.RESEND_API_KEY) return { ready: true, mode: "resend" };
  return { ready: false, mode: "none", reason: "RESEND_API_KEY is not set (or set EMAIL_DRY_RUN=1 to simulate)." };
}

/** Sends up to 100 emails in one request. Never throws: failures are reported per message. */
export async function sendBatch(batch: OutboundEmail[]): Promise<OutboundResult[]> {
  if (!batch.length) return [];
  const status = emailProviderStatus();
  if (status.mode === "dry-run") {
    console.log(`[email dry-run] ${batch.length} message(s): ${batch.map((m) => m.to).join(", ").slice(0, 400)}`);
    return batch.map((m) => ({ sendId: m.sendId, ok: true, providerId: `dry_${m.sendId}` }));
  }
  if (status.mode === "none") {
    return batch.map((m) => ({ sendId: m.sendId, ok: false, error: status.reason }));
  }
  try {
    const res = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "content-type": "application/json",
        "idempotency-key": `dp-${batch[0].sendId}-${batch.length}`,
      },
      body: JSON.stringify(
        batch.map((m) => ({
          from: m.from,
          to: [m.to],
          subject: m.subject,
          html: m.html,
          text: m.text,
          reply_to: m.replyTo || undefined,
          headers: m.headers,
          tags: [{ name: "send_id", value: m.sendId }],
        })),
      ),
      signal: AbortSignal.timeout(30_000),
    });
    const json = (await res.json().catch(() => null)) as
      | { data?: { id: string }[]; message?: string; name?: string }
      | null;
    if (!res.ok || !json?.data) {
      const error = `Resend ${res.status}: ${json?.message ?? json?.name ?? "request failed"}`.slice(0, 300);
      return batch.map((m) => ({ sendId: m.sendId, ok: false, error }));
    }
    return batch.map((m, i) => ({
      sendId: m.sendId,
      ok: Boolean(json.data?.[i]?.id),
      providerId: json.data?.[i]?.id,
      error: json.data?.[i]?.id ? undefined : "No id returned for this message",
    }));
  } catch (e) {
    const error = `Send failed: ${e instanceof Error ? e.message : "network error"}`.slice(0, 300);
    return batch.map((m) => ({ sendId: m.sendId, ok: false, error }));
  }
}
