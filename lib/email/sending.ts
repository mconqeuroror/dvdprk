/**
 * Campaign send engine: freeze the render, build the audience queue, drain it in
 * batches, and record opens / clicks / unsubscribes.
 */
import type { EmailCampaign, EmailContact } from "@prisma/client";
import { buildEmail } from "@/lib/newsletter/email-html";
import { designHash, renderDesign, type Rendered } from "@/lib/newsletter/server-render";
import { normalizeDesign } from "@/lib/newsletter/types";
import { prisma } from "@/lib/prisma";
import { ApiError, badRequest, notFound } from "./errors";
import { emailProviderStatus, sendBatch, type OutboundEmail } from "./provider";
import { audienceWhere } from "./segments";
import { getEmailSettings, isValidEmail, normalizeEmail, type EmailSettings } from "./settings";

const BATCH = 100;

export function siteOrigin(fallback?: string): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (env) return env.replace(/\/$/, "");
  if (fallback) return fallback.replace(/\/$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  return vercel ? `https://${vercel}` : "https://www.davidperk.com";
}

/** Renders a design (or reuses the cached render when the document is unchanged). */
export async function ensureDesignRendered(designId: string, origin: string, force = false): Promise<Rendered> {
  const design = await prisma.emailDesign.findUnique({ where: { id: designId } });
  if (!design) throw notFound("Design");
  const doc = normalizeDesign(design.doc);
  const cached = design.rendered as Rendered | null;
  if (!force && cached && cached.hash === designHash(doc)) return cached;
  const rendered = await renderDesign(doc, origin);
  await prisma.emailDesign.update({
    where: { id: designId },
    data: { rendered: rendered as object, thumbnailUrl: rendered.desktop.preview },
  });
  return rendered;
}

function personalize(template: string, contact: Pick<EmailContact, "name" | "email">): string {
  const first = (contact.name ?? "").trim().split(/\s+/)[0] ?? "";
  return template
    .replace(/\{\{\s*first_name\s*(?:\|\s*([^}]*))?\}\}/gi, (_m, fb) => first || (fb ?? "").trim())
    .replace(/\{\{\s*name\s*(?:\|\s*([^}]*))?\}\}/gi, (_m, fb) => (contact.name ?? "").trim() || (fb ?? "").trim())
    .replace(/\{\{\s*email\s*\}\}/gi, contact.email)
    .replace(/\s{2,}/g, " ")
    .trim();
}

function fromHeader(campaign: EmailCampaign, settings: EmailSettings): string {
  const email = campaign.fromEmail || settings.fromEmail;
  const name = (campaign.fromName || settings.fromName).replace(/["<>\r\n]/g, "");
  return name ? `${name} <${email}>` : email;
}

function buildMessage(
  campaign: EmailCampaign,
  rendered: Rendered,
  settings: EmailSettings,
  origin: string,
  recipient: { sendId: string; contact: Pick<EmailContact, "name" | "email" | "unsubToken"> },
  opts: { track: boolean; subjectPrefix?: string },
): OutboundEmail {
  const unsubscribeUrl = `${origin}/unsubscribe/${recipient.contact.unsubToken}`;
  const subject = (opts.subjectPrefix ?? "") + personalize(campaign.subject, recipient.contact);
  const { html, text } = buildEmail(rendered, {
    subject,
    preheader: personalize(campaign.preheader, recipient.contact),
    brandName: settings.brandName,
    postalAddress: settings.postalAddress,
    href: (i) => (opts.track ? `${origin}/api/e/c/${recipient.sendId}/${i}` : rendered.links[i]),
    unsubscribeUrl,
    viewUrl: `${origin}/n/${campaign.id}`,
    openPixelUrl: opts.track ? `${origin}/api/e/o/${recipient.sendId}` : undefined,
  });
  return {
    sendId: recipient.sendId,
    from: fromHeader(campaign, settings),
    to: recipient.contact.email,
    subject,
    html,
    text,
    replyTo: campaign.replyTo || settings.replyTo || undefined,
    headers: {
      "List-Unsubscribe": `<${origin}/api/e/u/${recipient.contact.unsubToken}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

/** Everything that must be true before a campaign can go out. Returns human-readable problems. */
export async function campaignProblems(campaign: EmailCampaign, settings: EmailSettings): Promise<string[]> {
  const problems: string[] = [];
  if (!campaign.subject.trim()) problems.push("Subject is empty.");
  if (!campaign.designId) problems.push("No design attached.");
  if (!isValidEmail(campaign.fromEmail || settings.fromEmail)) {
    problems.push("Sender address is not configured (Email settings → From email, or EMAIL_FROM).");
  }
  if (!settings.postalAddress.trim()) {
    problems.push("Postal address is empty (Email settings). It is legally required in the footer of marketing email.");
  }
  const provider = emailProviderStatus();
  if (!provider.ready) problems.push(provider.reason ?? "Email provider not configured.");
  return problems;
}

async function loadCampaign(id: string): Promise<EmailCampaign> {
  const campaign = await prisma.emailCampaign.findUnique({ where: { id } });
  if (!campaign) throw notFound("Campaign");
  return campaign;
}

export async function campaignAudienceCount(campaign: Pick<EmailCampaign, "segmentId">): Promise<number> {
  const segment = campaign.segmentId
    ? await prisma.emailSegment.findUnique({ where: { id: campaign.segmentId } })
    : null;
  if (campaign.segmentId && !segment) throw badRequest("The campaign's segment no longer exists.");
  return prisma.emailContact.count({ where: audienceWhere(segment?.rules ?? null) });
}

/** Sends the campaign to specific addresses only, prefixed [TEST]. No tracking, no stats. */
export async function sendTest(campaignId: string, to: string[], origin: string) {
  const campaign = await loadCampaign(campaignId);
  const settings = await getEmailSettings();
  const problems = (await campaignProblems(campaign, settings)).filter((p) => !p.startsWith("Postal"));
  if (problems.length) throw new ApiError(409, "not_ready", problems.join(" "), { problems });
  const recipients = Array.from(new Set(to.map(normalizeEmail))).filter(isValidEmail);
  if (!recipients.length) throw badRequest("Provide at least one valid email in `to`.");
  if (recipients.length > 10) throw badRequest("A test can go to at most 10 addresses.");
  const rendered = await ensureDesignRendered(campaign.designId as string, origin);
  const results = await sendBatch(
    recipients.map((email, i) =>
      buildMessage(
        campaign,
        rendered,
        settings,
        origin,
        { sendId: `test-${campaign.id}-${Date.now()}-${i}`, contact: { email, name: "Test Recipient", unsubToken: "test" } },
        { track: false, subjectPrefix: "[TEST] " },
      ),
    ),
  );
  return {
    sent: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).map((r, i) => ({ to: recipients[i], error: r.error })),
    preview: { desktop: rendered.desktop.preview, mobile: rendered.mobile.preview },
    warnings: rendered.warnings,
  };
}

export type StartMode = "send" | "schedule" | "request_approval";

/**
 * Moves a campaign out of draft. Depending on policy it becomes
 * `pending_approval`, `scheduled`, or `sending` (with the queue built immediately).
 */
export async function startCampaign(
  campaignId: string,
  opts: { scheduledAt?: Date | null; needsApproval: boolean; origin: string },
) {
  const campaign = await loadCampaign(campaignId);
  if (!["draft", "pending_approval", "scheduled"].includes(campaign.status)) {
    throw new ApiError(409, "invalid_state", `Campaign is "${campaign.status}" and cannot be sent again. Duplicate it instead.`);
  }
  const settings = await getEmailSettings();
  const problems = await campaignProblems(campaign, settings);
  if (problems.length) throw new ApiError(409, "not_ready", problems.join(" "), { problems });
  const audience = await campaignAudienceCount(campaign);
  if (audience === 0) throw new ApiError(409, "empty_audience", "No subscribed contacts match this campaign's audience.");
  if (opts.scheduledAt && opts.scheduledAt.getTime() < Date.now() - 60_000) {
    throw badRequest("scheduled_at is in the past.");
  }

  // Freeze the render now so later edits to the design don't change what was approved.
  const rendered = await ensureDesignRendered(campaign.designId as string, opts.origin);

  if (opts.needsApproval) {
    return prisma.emailCampaign.update({
      where: { id: campaignId },
      data: {
        status: "pending_approval",
        scheduledAt: opts.scheduledAt ?? null,
        rendered: rendered as object,
        recipients: audience,
      },
    });
  }
  if (opts.scheduledAt && opts.scheduledAt.getTime() > Date.now() + 30_000) {
    return prisma.emailCampaign.update({
      where: { id: campaignId },
      data: { status: "scheduled", scheduledAt: opts.scheduledAt, rendered: rendered as object, recipients: audience },
    });
  }
  return enqueueCampaign(campaignId, rendered);
}

/** Builds the per-recipient queue and flips the campaign to `sending`. */
async function enqueueCampaign(campaignId: string, rendered: Rendered) {
  const campaign = await loadCampaign(campaignId);
  const segment = campaign.segmentId
    ? await prisma.emailSegment.findUnique({ where: { id: campaign.segmentId } })
    : null;
  const where = audienceWhere(segment?.rules ?? null);

  // Claim the campaign first so two concurrent triggers can't both enqueue.
  const claimed = await prisma.emailCampaign.updateMany({
    where: { id: campaignId, status: { in: ["draft", "pending_approval", "scheduled"] } },
    data: { status: "sending", rendered: rendered as object, sentAt: new Date() },
  });
  if (claimed.count === 0) throw new ApiError(409, "invalid_state", "Campaign is already being sent.");

  let cursor: string | undefined;
  let total = 0;
  for (;;) {
    const page = await prisma.emailContact.findMany({
      where,
      select: { id: true, email: true },
      orderBy: { id: "asc" },
      take: 2000,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (!page.length) break;
    const res = await prisma.emailSend.createMany({
      data: page.map((c) => ({ campaignId, contactId: c.id, email: c.email })),
      skipDuplicates: true,
    });
    total += res.count;
    cursor = page[page.length - 1].id;
    if (page.length < 2000) break;
  }
  return prisma.emailCampaign.update({ where: { id: campaignId }, data: { recipients: total } });
}

/** Approve a campaign an agent submitted (admin only). */
export async function approveCampaign(campaignId: string, origin: string) {
  const campaign = await loadCampaign(campaignId);
  if (campaign.status !== "pending_approval") {
    throw new ApiError(409, "invalid_state", `Campaign is "${campaign.status}", not pending approval.`);
  }
  return startCampaign(campaignId, { scheduledAt: campaign.scheduledAt, needsApproval: false, origin });
}

export async function cancelCampaign(campaignId: string) {
  const campaign = await loadCampaign(campaignId);
  if (["pending_approval", "scheduled"].includes(campaign.status)) {
    return prisma.emailCampaign.update({ where: { id: campaignId }, data: { status: "draft", scheduledAt: null } });
  }
  if (campaign.status === "sending") {
    const dropped = await prisma.emailSend.deleteMany({ where: { campaignId, status: "queued" } });
    const updated = await prisma.emailCampaign.update({ where: { id: campaignId }, data: { status: "canceled" } });
    return { ...updated, _dropped: dropped.count };
  }
  throw new ApiError(409, "invalid_state", `Campaign is "${campaign.status}" and cannot be canceled.`);
}

/**
 * Drains the queue for up to `budgetMs`. Safe to call concurrently and repeatedly
 * (cron, admin UI polling, API): each send row is claimed atomically before sending.
 */
export async function processQueue(origin: string, budgetMs = 45_000) {
  const started = Date.now();
  const out = { started_scheduled: 0, sent: 0, failed: 0, remaining: 0, finished_campaigns: [] as string[] };

  // 1. Start scheduled campaigns that are due.
  const due = await prisma.emailCampaign.findMany({
    where: { status: "scheduled", scheduledAt: { lte: new Date() } },
    select: { id: true, rendered: true },
  });
  for (const c of due) {
    try {
      await enqueueCampaign(c.id, c.rendered as unknown as Rendered);
      out.started_scheduled += 1;
    } catch (e) {
      console.error("[email] failed to start scheduled campaign", c.id, e);
    }
  }

  // 2. Rows stuck in "sending" (function died mid-batch) are failed, never re-sent blindly.
  await prisma.emailSend.updateMany({
    where: { status: "sending", updatedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
    data: { status: "failed", error: "Interrupted while sending" },
  });

  const settings = await getEmailSettings();
  const sending = await prisma.emailCampaign.findMany({ where: { status: "sending" } });

  for (const campaign of sending) {
    const rendered = campaign.rendered as unknown as Rendered | null;
    if (!rendered) continue;
    while (Date.now() - started < budgetMs) {
      const rows = await prisma.emailSend.findMany({
        where: { campaignId: campaign.id, status: "queued" },
        take: BATCH,
        orderBy: { id: "asc" },
        include: { contact: { select: { id: true, name: true, email: true, unsubToken: true, status: true } } },
      });
      if (!rows.length) break;
      const claim = await prisma.emailSend.updateMany({
        where: { id: { in: rows.map((r) => r.id) }, status: "queued" },
        data: { status: "sending" },
      });
      if (claim.count !== rows.length) {
        // Another worker took some of these; release ours and re-read.
        await prisma.emailSend.updateMany({
          where: { id: { in: rows.map((r) => r.id) }, status: "sending", providerId: null },
          data: { status: "queued" },
        });
        await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
        continue;
      }
      // People who unsubscribed after the queue was built are skipped.
      const live = rows.filter((r) => r.contact.status === "subscribed");
      const skipped = rows.filter((r) => r.contact.status !== "subscribed");
      if (skipped.length) {
        await prisma.emailSend.deleteMany({ where: { id: { in: skipped.map((r) => r.id) } } });
      }
      const results = await sendBatch(
        live.map((r) =>
          buildMessage(campaign, rendered, settings, origin, { sendId: r.id, contact: r.contact }, { track: true }),
        ),
      );
      const now = new Date();
      const ok = results.filter((r) => r.ok);
      const bad = results.filter((r) => !r.ok);
      await prisma.$transaction([
        ...ok.map((r) =>
          prisma.emailSend.update({
            where: { id: r.sendId },
            data: { status: "sent", providerId: r.providerId, sentAt: now },
          }),
        ),
        ...bad.map((r) =>
          prisma.emailSend.update({ where: { id: r.sendId }, data: { status: "failed", error: r.error } }),
        ),
      ]);
      if (ok.length) {
        const byId = new Map(live.map((r) => [r.id, r.contactId]));
        await prisma.emailContact.updateMany({
          where: { id: { in: ok.map((r) => byId.get(r.sendId) as string) } },
          data: { lastSentAt: now, sentCount: { increment: 1 } },
        });
      }
      out.sent += ok.length;
      out.failed += bad.length;
      // A whole batch failing means a config/provider problem — stop hammering.
      if (bad.length && !ok.length) break;
      await new Promise((r) => setTimeout(r, 550));
    }
    const left = await prisma.emailSend.count({ where: { campaignId: campaign.id, status: { in: ["queued", "sending"] } } });
    out.remaining += left;
    if (left === 0) {
      const delivered = await prisma.emailSend.count({ where: { campaignId: campaign.id, sentAt: { not: null } } });
      await prisma.emailCampaign.update({
        where: { id: campaign.id },
        data: { status: delivered > 0 ? "sent" : "failed" },
      });
      out.finished_campaigns.push(campaign.id);
    }
    if (Date.now() - started >= budgetMs) break;
  }
  return out;
}

// ───────────────────────── tracking ─────────────────────────

export async function recordOpen(sendId: string) {
  const send = await prisma.emailSend.findUnique({ where: { id: sendId } });
  if (!send) return;
  const now = new Date();
  await prisma.$transaction([
    prisma.emailSend.update({
      where: { id: sendId },
      data: { openCount: { increment: 1 }, openedAt: send.openedAt ?? now },
    }),
    prisma.emailContact.update({
      where: { id: send.contactId },
      data: { lastOpenedAt: now, ...(send.openedAt ? {} : { openCount: { increment: 1 } }) },
    }),
    // Only the first open per send is logged as an event to keep the log small.
    ...(send.openedAt
      ? []
      : [prisma.emailEvent.create({ data: { type: "open", sendId, campaignId: send.campaignId, contactId: send.contactId } })]),
  ]);
}

/** Returns the destination URL for a tracked click (or null when unknown). */
export async function recordClick(sendId: string, linkIndex: number): Promise<string | null> {
  const send = await prisma.emailSend.findUnique({
    where: { id: sendId },
    include: { campaign: { select: { rendered: true } } },
  });
  const links = (send?.campaign.rendered as Rendered | null)?.links ?? [];
  const url = links[linkIndex];
  if (!send || !url) return null;
  const now = new Date();
  await prisma.$transaction([
    prisma.emailSend.update({
      where: { id: sendId },
      data: {
        clickCount: { increment: 1 },
        clickedAt: send.clickedAt ?? now,
        // A click proves an open even when the pixel was blocked.
        openedAt: send.openedAt ?? now,
      },
    }),
    prisma.emailContact.update({
      where: { id: send.contactId },
      data: {
        lastClickedAt: now,
        clickCount: { increment: 1 },
        ...(send.openedAt ? {} : { lastOpenedAt: now, openCount: { increment: 1 } }),
      },
    }),
    prisma.emailEvent.create({
      data: { type: "click", sendId, campaignId: send.campaignId, contactId: send.contactId, url },
    }),
  ]);
  return url;
}

export async function unsubscribeByToken(token: string, via: string): Promise<{ email: string } | null> {
  const contact = await prisma.emailContact.findUnique({ where: { unsubToken: token } });
  if (!contact) return null;
  if (contact.status === "subscribed") {
    // Attribute the unsubscribe to the most recent campaign they received.
    const last = await prisma.emailSend.findFirst({
      where: { contactId: contact.id, sentAt: { not: null } },
      orderBy: { sentAt: "desc" },
    });
    await prisma.$transaction([
      prisma.emailContact.update({
        where: { id: contact.id },
        data: { status: "unsubscribed", unsubscribedAt: new Date() },
      }),
      prisma.emailEvent.create({
        data: { type: "unsubscribe", contactId: contact.id, campaignId: last?.campaignId, sendId: last?.id, meta: { via } },
      }),
    ]);
  }
  return { email: contact.email };
}

export async function resubscribeByToken(token: string): Promise<boolean> {
  const contact = await prisma.emailContact.findUnique({ where: { unsubToken: token } });
  if (!contact || contact.status !== "unsubscribed") return false;
  await prisma.$transaction([
    prisma.emailContact.update({
      where: { id: contact.id },
      data: { status: "subscribed", unsubscribedAt: null, subscribedAt: new Date() },
    }),
    prisma.emailEvent.create({ data: { type: "subscribe", contactId: contact.id, meta: { via: "resubscribe-page" } } }),
  ]);
  return true;
}

/** Provider webhook → delivery state. `type` is Resend's event name (email.delivered, …). */
export async function recordProviderEvent(type: string, providerId: string, meta: Record<string, unknown>) {
  const send = await prisma.emailSend.findFirst({ where: { providerId } });
  if (!send) return false;
  const now = new Date();
  const log = (t: string) =>
    prisma.emailEvent.create({
      data: { type: t, sendId: send.id, campaignId: send.campaignId, contactId: send.contactId, meta: meta as object },
    });
  if (type === "email.delivered") {
    await prisma.emailSend.update({
      where: { id: send.id },
      data: { deliveredAt: now, ...(send.status === "sent" ? { status: "delivered" } : {}) },
    });
  } else if (type === "email.bounced") {
    await prisma.$transaction([
      prisma.emailSend.update({ where: { id: send.id }, data: { status: "bounced", error: "Bounced" } }),
      prisma.emailContact.update({ where: { id: send.contactId }, data: { status: "bounced" } }),
      log("bounce"),
    ]);
  } else if (type === "email.complained") {
    await prisma.$transaction([
      prisma.emailSend.update({ where: { id: send.id }, data: { status: "complained" } }),
      prisma.emailContact.update({
        where: { id: send.contactId },
        data: { status: "complained", unsubscribedAt: now },
      }),
      log("complaint"),
    ]);
  } else {
    return false;
  }
  return true;
}

export async function campaignStats(campaignId: string) {
  const [byStatus, opened, clicked, unsub, links] = await Promise.all([
    prisma.emailSend.groupBy({ by: ["status"], where: { campaignId }, _count: true }),
    prisma.emailSend.count({ where: { campaignId, openedAt: { not: null } } }),
    prisma.emailSend.count({ where: { campaignId, clickedAt: { not: null } } }),
    prisma.emailEvent.count({ where: { campaignId, type: "unsubscribe" } }),
    prisma.emailEvent.groupBy({
      by: ["url"],
      where: { campaignId, type: "click" },
      _count: true,
      orderBy: { _count: { url: "desc" } },
      take: 50,
    }),
  ]);
  const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
  const queued = count("queued") + count("sending");
  const failed = count("failed");
  const bounced = count("bounced");
  const complained = count("complained");
  const sent = count("sent") + count("delivered") + bounced + complained;
  const rate = (n: number) => (sent > 0 ? Math.round((n / sent) * 10000) / 100 : 0);
  return {
    recipients: sent + queued + failed,
    queued,
    sent,
    delivered: count("delivered"),
    failed,
    bounced,
    complained,
    unique_opens: opened,
    unique_clicks: clicked,
    unsubscribes: unsub,
    open_rate: rate(opened),
    click_rate: rate(clicked),
    click_to_open_rate: opened > 0 ? Math.round((clicked / opened) * 10000) / 100 : 0,
    bounce_rate: rate(bounced),
    unsubscribe_rate: rate(unsub),
    links: links.map((l) => ({ url: l.url, clicks: l._count })),
  };
}
