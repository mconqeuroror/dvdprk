/**
 * Single source of truth for the email platform's surface.
 * Every entry here is simultaneously:
 *   • a REST endpoint under /api/v1 (method + path),
 *   • an MCP tool on /api/mcp (name + inputSchema),
 *   • a section of docs/email-api.md and /api/v1/openapi.json.
 */
import { Prisma } from "@prisma/client";
import { loadImage } from "@napi-rs/canvas";
import { fetchRemoteImage, measureContext } from "@/lib/newsletter/server-render";
import { buildTemplate, getTemplate, TEMPLATES, type TemplateContent } from "@/lib/newsletter/templates";
import { normalizeDesign, type Design, type El } from "@/lib/newsletter/types";
import { prisma } from "@/lib/prisma";
import { generateKey, type Actor, type Scope } from "./api-auth";
import { ApiError, badRequest, notFound } from "./errors";
import { emailProviderStatus } from "./provider";
import { ATTRIBUTE_OPS, audienceWhere, SEGMENT_FIELDS, segmentWhere } from "./segments";
import {
  approveCampaign,
  campaignAudienceCount,
  campaignProblems,
  campaignStats,
  cancelCampaign,
  ensureDesignRendered,
  processQueue,
  sendTest,
  startCampaign,
} from "./sending";
import { getEmailSettings, isValidEmail, normalizeEmail, saveEmailSettings } from "./settings";
import { storeImage } from "./storage";

export type Ctx = { actor: Actor; origin: string };

type Prop = {
  type: "string" | "integer" | "number" | "boolean" | "array" | "object";
  description: string;
  enum?: string[];
  items?: { type: string; [k: string]: unknown };
  default?: unknown;
  minimum?: number;
  maximum?: number;
  [k: string]: unknown;
};

export type Operation = {
  name: string;
  title: string;
  group: "Account" | "Contacts" | "Segments" | "Designs" | "Campaigns" | "Analytics" | "Admin";
  description: string;
  scope: Scope;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** Path under /api/v1, `:name` marks a path parameter. */
  path: string;
  input: { properties: Record<string, Prop>; required?: string[] };
  /** Hidden from MCP (admin-only plumbing). */
  mcp?: false;
  /** Irreversible or outward-facing. */
  destructive?: boolean;
  example?: { input: unknown; note?: string };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (input: any, ctx: Ctx) => Promise<unknown>;
};

// ───────────────────────── serializers ─────────────────────────

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

type ContactRow = Prisma.EmailContactGetPayload<object>;
function contactOut(c: ContactRow) {
  return {
    id: c.id,
    email: c.email,
    name: c.name,
    status: c.status,
    source: c.source,
    tags: c.tags,
    attributes: c.attributes,
    utm: { source: c.utmSource, medium: c.utmMedium, campaign: c.utmCampaign },
    sent_count: c.sentCount,
    open_count: c.openCount,
    click_count: c.clickCount,
    last_sent_at: iso(c.lastSentAt),
    last_opened_at: iso(c.lastOpenedAt),
    last_clicked_at: iso(c.lastClickedAt),
    subscribed_at: iso(c.subscribedAt),
    unsubscribed_at: iso(c.unsubscribedAt),
    created_at: iso(c.createdAt),
  };
}

type SegmentRow = Prisma.EmailSegmentGetPayload<object>;
function segmentOut(s: SegmentRow) {
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    rules: s.rules,
    created_by: s.createdBy,
    created_at: iso(s.createdAt),
    updated_at: iso(s.updatedAt),
  };
}

type DesignRow = Prisma.EmailDesignGetPayload<object>;
function designOut(d: DesignRow, full: boolean) {
  const doc = normalizeDesign(d.doc);
  const rendered = d.rendered as { hash?: string; desktop?: { preview: string; height: number }; mobile?: { preview: string; height: number }; links?: string[]; warnings?: string[] } | null;
  return {
    id: d.id,
    name: d.name,
    thumbnail_url: d.thumbnailUrl,
    height: doc.height,
    element_count: doc.elements.length,
    preview: rendered?.desktop
      ? {
          desktop_image_url: rendered.desktop.preview,
          mobile_image_url: rendered.mobile?.preview ?? null,
          links: rendered.links ?? [],
          warnings: rendered.warnings ?? [],
        }
      : null,
    created_by: d.createdBy,
    created_at: iso(d.createdAt),
    updated_at: iso(d.updatedAt),
    ...(full ? { doc } : {}),
  };
}

type CampaignRow = Prisma.EmailCampaignGetPayload<object>;
function campaignOut(c: CampaignRow, origin: string) {
  return {
    id: c.id,
    name: c.name,
    status: c.status,
    subject: c.subject,
    preheader: c.preheader,
    from_name: c.fromName,
    reply_to: c.replyTo,
    design_id: c.designId,
    segment_id: c.segmentId,
    scheduled_at: iso(c.scheduledAt),
    sent_at: iso(c.sentAt),
    recipients: c.recipients,
    notes: c.notes,
    web_view_url: `${origin}/n/${c.id}`,
    admin_url: `${origin}/admin/email?campaign=${c.id}`,
    created_by: c.createdBy,
    created_at: iso(c.createdAt),
    updated_at: iso(c.updatedAt),
  };
}

// ───────────────────────── helpers ─────────────────────────

function cleanTags(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return Array.from(
    new Set(
      v
        .map((t) => String(t).trim().toLowerCase().replace(/\s+/g, "-").slice(0, 60))
        .filter(Boolean),
    ),
  ).slice(0, 50);
}

function cleanAttributes(v: unknown): Record<string, string | number | boolean> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 60)) {
    if (!/^[\w .-]{1,60}$/.test(k)) continue;
    if (typeof val === "string") out[k] = val.slice(0, 500);
    else if (typeof val === "number" && Number.isFinite(val)) out[k] = val;
    else if (typeof val === "boolean") out[k] = val;
  }
  return out;
}

async function findContact(idOrEmail: string) {
  const key = String(idOrEmail).trim();
  const contact = key.includes("@")
    ? await prisma.emailContact.findUnique({ where: { email: normalizeEmail(key) } })
    : await prisma.emailContact.findUnique({ where: { id: key } });
  if (!contact) throw notFound("Contact");
  return contact;
}

function clampLimit(v: unknown, def: number, max: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.floor(n)) : def;
}

function parseDate(v: unknown, field: string): Date {
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw badRequest(`${field} must be an ISO 8601 date-time.`);
  return d;
}

async function getCampaign(id: string) {
  const c = await prisma.emailCampaign.findUnique({ where: { id: String(id) } });
  if (!c) throw notFound("Campaign");
  return c;
}

function assertDraft(c: CampaignRow) {
  if (c.status !== "draft") {
    throw new ApiError(
      409,
      "invalid_state",
      `Campaign is "${c.status}". Only drafts can be edited — cancel it first (pending/scheduled) or duplicate it (sent).`,
    );
  }
}

async function campaignFields(input: Record<string, unknown>) {
  const data: Prisma.EmailCampaignUncheckedUpdateInput = {};
  if (input.name !== undefined) data.name = String(input.name).slice(0, 200);
  if (input.subject !== undefined) data.subject = String(input.subject).replace(/[\r\n]+/g, " ").slice(0, 300);
  if (input.preheader !== undefined) data.preheader = String(input.preheader).replace(/[\r\n]+/g, " ").slice(0, 300);
  if (input.from_name !== undefined) data.fromName = String(input.from_name).slice(0, 100) || null;
  if (input.reply_to !== undefined) {
    const r = String(input.reply_to).trim();
    if (r && !isValidEmail(r)) throw badRequest("reply_to is not a valid email address.");
    data.replyTo = r || null;
  }
  if (input.notes !== undefined) data.notes = String(input.notes).slice(0, 4000) || null;
  if (input.design_id !== undefined) {
    if (input.design_id) {
      const d = await prisma.emailDesign.findUnique({ where: { id: String(input.design_id) } });
      if (!d) throw badRequest("design_id does not match any design.");
    }
    data.designId = input.design_id ? String(input.design_id) : null;
  }
  if (input.segment_id !== undefined) {
    if (input.segment_id) {
      const s = await prisma.emailSegment.findUnique({ where: { id: String(input.segment_id) } });
      if (!s) throw badRequest("segment_id does not match any segment.");
    }
    data.segmentId = input.segment_id ? String(input.segment_id) : null;
  }
  return data;
}

function designFromInput(input: Record<string, unknown>, placeholders: boolean): Design | null {
  if (input.doc !== undefined) {
    if (!input.doc || typeof input.doc !== "object") throw badRequest("doc must be a design document object.");
    return normalizeDesign(input.doc);
  }
  if (input.template !== undefined) {
    const t = getTemplate(String(input.template));
    if (!t) {
      throw badRequest(`Unknown template "${input.template}". Valid: ${TEMPLATES.map((x) => x.id).join(", ")}.`);
    }
    const content = (input.content && typeof input.content === "object" ? input.content : t.sample) as TemplateContent;
    return normalizeDesign(buildTemplate(measureContext(), t.id, content, { placeholders }));
  }
  return null;
}

const P = {
  limit: (max: number, def: number): Prop => ({
    type: "integer",
    description: `Page size (default ${def}, max ${max}).`,
    minimum: 1,
    maximum: max,
    default: def,
  }),
  cursor: {
    type: "string",
    description: "Opaque cursor from a previous response's `next_cursor`. Omit for the first page.",
  } as Prop,
};

const RULES_DOC =
  'Segment rules: { "match": "all" | "any", "rules": [ { "field", "op", "value" } | nested group ] }. Call get_segment_fields for every field, operator and the values that actually exist in the data.';

const CONTENT_PROPS = {
  type: "object",
  description:
    "Template copy. All keys optional; sections without content are omitted. Keys: eyebrow, headline, subheadline, body (paragraphs separated by a blank line), image_url (https URL — use upload_image first for your own files), image_alt, stats ([{value,label}], max 3), bullets (string[], max 6), cta_label, cta_url, secondary_label, secondary_url, quote, quote_author, footer_note, accent (#rrggbb), logo (boolean, default true).",
} as Prop;

// ───────────────────────── operations ─────────────────────────

export const OPERATIONS: Operation[] = [
  // ── Account ──
  {
    name: "get_account",
    title: "Get account & capabilities",
    group: "Account",
    scope: "read",
    method: "GET",
    path: "/account",
    description:
      "Call this first. Returns who you are (key name, scopes), whether sending is configured, the sender identity, the approval policy for API-initiated sends, and headline counts (contacts, segments, designs, campaigns).",
    input: { properties: {} },
    handler: async (_input, ctx) => {
      const [settings, contacts, subscribed, segments, designs, campaigns] = await Promise.all([
        getEmailSettings(),
        prisma.emailContact.count(),
        prisma.emailContact.count({ where: { status: "subscribed" } }),
        prisma.emailSegment.count(),
        prisma.emailDesign.count(),
        prisma.emailCampaign.count(),
      ]);
      const provider = emailProviderStatus();
      return {
        actor: { kind: ctx.actor.kind, name: ctx.actor.label, scopes: ctx.actor.scopes },
        sending: {
          ready: provider.ready && isValidEmail(settings.fromEmail),
          provider: provider.mode,
          problem: !provider.ready
            ? provider.reason
            : !isValidEmail(settings.fromEmail)
              ? "Sender address not configured."
              : null,
          from: settings.fromEmail ? `${settings.fromName} <${settings.fromEmail}>` : null,
          reply_to: settings.replyTo || null,
          api_sends_require_approval: settings.requireApprovalForApiSends,
          test_recipients_allowlist: settings.testRecipients,
        },
        counts: { contacts, subscribed, segments, designs, campaigns },
        site: ctx.origin,
        merge_tags: ["{{first_name}}", "{{first_name|there}}", "{{name}}", "{{email}}"],
        notes: [
          "Newsletters are image-based: a design is rendered to images on the server; subject and preheader are text and support merge tags.",
          "Campaigns only ever go to contacts with status=subscribed, whatever the segment says.",
          "Open rates are inflated by Apple Mail Privacy Protection; prefer click metrics when judging engagement.",
        ],
      };
    },
  },

  // ── Contacts ──
  {
    name: "list_contacts",
    title: "List / search contacts",
    group: "Contacts",
    scope: "read",
    method: "GET",
    path: "/contacts",
    description:
      "Page through the mailing list with full per-contact data: status, tags, custom attributes, signup source and UTM attribution, engagement counters and timestamps. Combine filters freely; `segment_id` or inline `rules` apply the segment DSL. Returns `total` for the filter and `next_cursor` when more pages exist.",
    input: {
      properties: {
        q: { type: "string", description: "Case-insensitive substring match on email or name." },
        status: {
          type: "string",
          description: "Filter by status.",
          enum: ["subscribed", "unsubscribed", "bounced", "complained"],
        },
        tag: { type: "string", description: "Only contacts carrying this tag." },
        source: { type: "string", description: "Only contacts from this source (site-form, import, api, admin, …)." },
        segment_id: { type: "string", description: "Only contacts matching this saved segment (any status unless `status` is given)." },
        rules: { type: "object", description: `Ad-hoc filter without saving a segment. ${RULES_DOC}` },
        created_after: { type: "string", description: "ISO date-time; only contacts created after it." },
        sort: {
          type: "string",
          description: "Ordering.",
          enum: ["newest", "oldest", "most_clicks", "most_opens", "recently_active"],
          default: "newest",
        },
        limit: P.limit(500, 50),
        cursor: P.cursor,
      },
    },
    example: { input: { status: "subscribed", tag: "course", sort: "most_clicks", limit: 100 } },
    handler: async (input) => {
      const and: Prisma.EmailContactWhereInput[] = [];
      if (input.q) {
        const q = String(input.q);
        and.push({
          OR: [
            { email: { contains: q, mode: "insensitive" } },
            { name: { contains: q, mode: "insensitive" } },
          ],
        });
      }
      if (input.status) and.push({ status: String(input.status) });
      if (input.tag) and.push({ tags: { has: String(input.tag).toLowerCase() } });
      if (input.source) and.push({ source: String(input.source) });
      if (input.created_after) and.push({ createdAt: { gt: parseDate(input.created_after, "created_after") } });
      if (input.segment_id) {
        const seg = await prisma.emailSegment.findUnique({ where: { id: String(input.segment_id) } });
        if (!seg) throw notFound("Segment");
        and.push(segmentWhere(seg.rules));
      }
      if (input.rules) and.push(segmentWhere(input.rules));
      const where: Prisma.EmailContactWhereInput = and.length ? { AND: and } : {};
      const orderBy: Prisma.EmailContactOrderByWithRelationInput[] =
        input.sort === "oldest"
          ? [{ createdAt: "asc" }, { id: "asc" }]
          : input.sort === "most_clicks"
            ? [{ clickCount: "desc" }, { id: "asc" }]
            : input.sort === "most_opens"
              ? [{ openCount: "desc" }, { id: "asc" }]
              : input.sort === "recently_active"
                ? [{ lastOpenedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }]
                : [{ createdAt: "desc" }, { id: "asc" }];
      const limit = clampLimit(input.limit, 50, 500);
      const [rows, total] = await Promise.all([
        prisma.emailContact.findMany({
          where,
          orderBy,
          take: limit + 1,
          ...(input.cursor ? { cursor: { id: String(input.cursor) }, skip: 1 } : {}),
        }),
        prisma.emailContact.count({ where }),
      ]);
      const page = rows.slice(0, limit);
      return {
        total,
        contacts: page.map(contactOut),
        next_cursor: rows.length > limit ? page[page.length - 1].id : null,
      };
    },
  },
  {
    name: "get_contact",
    title: "Get one contact with history",
    group: "Contacts",
    scope: "read",
    method: "GET",
    path: "/contacts/:id",
    description:
      "Full profile for one contact by id or email address, including every campaign they were sent (with open/click state) and their most recent activity events.",
    input: {
      properties: { id: { type: "string", description: "Contact id or email address." } },
      required: ["id"],
    },
    handler: async (input) => {
      const contact = await findContact(input.id);
      const [sends, events] = await Promise.all([
        prisma.emailSend.findMany({
          where: { contactId: contact.id },
          orderBy: { createdAt: "desc" },
          take: 50,
          include: { campaign: { select: { name: true, subject: true } } },
        }),
        prisma.emailEvent.findMany({ where: { contactId: contact.id }, orderBy: { createdAt: "desc" }, take: 50 }),
      ]);
      return {
        contact: contactOut(contact),
        campaigns: sends.map((s) => ({
          campaign_id: s.campaignId,
          campaign_name: s.campaign.name,
          subject: s.campaign.subject,
          status: s.status,
          sent_at: iso(s.sentAt),
          opened_at: iso(s.openedAt),
          clicked_at: iso(s.clickedAt),
          open_count: s.openCount,
          click_count: s.clickCount,
        })),
        events: events.map((e) => ({ type: e.type, at: iso(e.createdAt), campaign_id: e.campaignId, url: e.url })),
      };
    },
  },
  {
    name: "upsert_contact",
    title: "Create or update a contact",
    group: "Contacts",
    scope: "write",
    method: "POST",
    path: "/contacts",
    description:
      "Adds a contact, or updates the existing one with the same email. Tags are merged (union) and attributes are merged key-by-key unless `replace` is true. Setting status to `unsubscribed` is always allowed. Re-subscribing someone who unsubscribed, bounced or complained is refused for API keys — only the person themselves (or an admin in the dashboard) may do that.",
    input: {
      properties: {
        email: { type: "string", description: "Email address (case-insensitive, unique)." },
        name: { type: "string", description: "Full name. The first word feeds the {{first_name}} merge tag." },
        tags: { type: "array", items: { type: "string" }, description: "Tags to add (lower-cased, spaces → dashes)." },
        attributes: {
          type: "object",
          description: "Custom fields (string / number / boolean values), e.g. { \"plan\": \"mentorship\", \"country\": \"SK\" }. Filterable in segments as attr.<key>.",
        },
        status: { type: "string", description: "Explicit status change.", enum: ["subscribed", "unsubscribed"] },
        source: { type: "string", description: "Origin label for new contacts (default \"api\")." },
        replace: {
          type: "boolean",
          description: "Replace tags and attributes instead of merging.",
          default: false,
        },
      },
      required: ["email"],
    },
    example: { input: { email: "ana@example.com", name: "Ana Novak", tags: ["webinar-nov"], attributes: { country: "SI" } } },
    handler: async (input, ctx) => {
      if (!isValidEmail(input.email)) throw badRequest("email is not a valid email address.");
      const email = normalizeEmail(input.email);
      const tags = cleanTags(input.tags);
      const attrs = cleanAttributes(input.attributes);
      const existing = await prisma.emailContact.findUnique({ where: { email } });
      if (!existing) {
        const created = await prisma.emailContact.create({
          data: {
            email,
            name: input.name ? String(input.name).slice(0, 200) : null,
            tags,
            attributes: attrs,
            status: input.status === "unsubscribed" ? "unsubscribed" : "subscribed",
            unsubscribedAt: input.status === "unsubscribed" ? new Date() : null,
            source: input.source ? String(input.source).slice(0, 60) : ctx.actor.kind === "key" ? "api" : "admin",
          },
        });
        await prisma.emailEvent.create({
          data: { type: "subscribe", contactId: created.id, meta: { via: ctx.actor.label } },
        });
        return { created: true, contact: contactOut(created) };
      }
      const data: Prisma.EmailContactUpdateInput = {};
      if (input.name !== undefined) data.name = String(input.name).slice(0, 200) || null;
      if (input.tags !== undefined) {
        data.tags = input.replace ? tags : Array.from(new Set([...existing.tags, ...tags]));
      }
      if (input.attributes !== undefined) {
        data.attributes = (input.replace
          ? attrs
          : { ...((existing.attributes as Record<string, unknown>) ?? {}), ...attrs }) as Prisma.InputJsonValue;
      }
      if (input.status === "unsubscribed" && existing.status === "subscribed") {
        data.status = "unsubscribed";
        data.unsubscribedAt = new Date();
      } else if (input.status === "subscribed" && existing.status !== "subscribed") {
        if (ctx.actor.kind !== "admin") {
          throw new ApiError(
            403,
            "consent_required",
            `This contact is "${existing.status}". Only the contact themselves or an admin in the dashboard can re-subscribe them.`,
          );
        }
        data.status = "subscribed";
        data.unsubscribedAt = null;
        data.subscribedAt = new Date();
      }
      const updated = await prisma.emailContact.update({ where: { id: existing.id }, data });
      return { created: false, contact: contactOut(updated) };
    },
  },
  {
    name: "import_contacts",
    title: "Bulk import contacts",
    group: "Contacts",
    scope: "write",
    method: "POST",
    path: "/contacts/import",
    description:
      "Upserts up to 2,000 contacts per call. New contacts are created as subscribed — only import people who have agreed to receive email. Existing contacts keep their status (an unsubscribed person is never re-subscribed by an import); their tags/attributes are merged when `update_existing` is true. Returns counts plus the list of rejected rows.",
    input: {
      properties: {
        contacts: {
          type: "array",
          items: { type: "object" },
          description: "Rows of { email, name?, tags?, attributes? }.",
        },
        tags: { type: "array", items: { type: "string" }, description: "Tags applied to every row in this import." },
        source: { type: "string", description: "Source label for newly created contacts (default \"import\")." },
        update_existing: { type: "boolean", description: "Merge name/tags/attributes into existing contacts.", default: true },
      },
      required: ["contacts"],
    },
    handler: async (input) => {
      if (!Array.isArray(input.contacts)) throw badRequest("contacts must be an array.");
      if (input.contacts.length > 2000) throw badRequest("At most 2,000 contacts per call — split the import.");
      const common = cleanTags(input.tags);
      const source = input.source ? String(input.source).slice(0, 60) : "import";
      const invalid: { row: number; email: unknown; reason: string }[] = [];
      const rows = new Map<string, { name: string | null; tags: string[]; attrs: Record<string, string | number | boolean> }>();
      input.contacts.forEach((raw: unknown, i: number) => {
        const r = (raw && typeof raw === "object" ? raw : { email: raw }) as Record<string, unknown>;
        if (!isValidEmail(r.email)) {
          invalid.push({ row: i, email: r.email, reason: "invalid email" });
          return;
        }
        rows.set(normalizeEmail(r.email), {
          name: r.name ? String(r.name).slice(0, 200) : null,
          tags: Array.from(new Set([...common, ...cleanTags(r.tags)])),
          attrs: cleanAttributes(r.attributes),
        });
      });
      const emails = Array.from(rows.keys());
      const existing = await prisma.emailContact.findMany({ where: { email: { in: emails } } });
      const existingByEmail = new Map(existing.map((c) => [c.email, c]));
      const fresh = emails.filter((e) => !existingByEmail.has(e));
      const created = await prisma.emailContact.createMany({
        data: fresh.map((email) => {
          const r = rows.get(email)!;
          return { email, name: r.name, tags: r.tags, attributes: r.attrs, source };
        }),
        skipDuplicates: true,
      });
      let updated = 0;
      if (input.update_existing !== false) {
        for (const c of existing) {
          const r = rows.get(c.email)!;
          const tags = Array.from(new Set([...c.tags, ...r.tags]));
          const attrs = { ...((c.attributes as Record<string, unknown>) ?? {}), ...r.attrs };
          const changed =
            tags.length !== c.tags.length ||
            Object.keys(r.attrs).length > 0 ||
            (r.name !== null && r.name !== c.name);
          if (!changed) continue;
          await prisma.emailContact.update({
            where: { id: c.id },
            data: { tags, attributes: attrs as Prisma.InputJsonValue, ...(r.name ? { name: r.name } : {}) },
          });
          updated += 1;
        }
      }
      return {
        received: input.contacts.length,
        created: created.count,
        updated,
        unchanged: existing.length - updated,
        invalid,
      };
    },
  },
  {
    name: "tag_contacts",
    title: "Add / remove tags in bulk",
    group: "Contacts",
    scope: "write",
    method: "POST",
    path: "/contacts/tags",
    description:
      "Adds and/or removes tags on many contacts at once. Target them by `emails`, by `ids`, or by everyone matching a `segment_id` / inline `rules`. Useful for marking an audience before a campaign (e.g. tag the people who clicked last week).",
    input: {
      properties: {
        emails: { type: "array", items: { type: "string" }, description: "Target contacts by email." },
        ids: { type: "array", items: { type: "string" }, description: "Target contacts by id." },
        segment_id: { type: "string", description: "Target every contact matching this segment." },
        rules: { type: "object", description: `Target by ad-hoc rules. ${RULES_DOC}` },
        add: { type: "array", items: { type: "string" }, description: "Tags to add." },
        remove: { type: "array", items: { type: "string" }, description: "Tags to remove." },
      },
    },
    handler: async (input) => {
      const add = cleanTags(input.add);
      const remove = cleanTags(input.remove);
      if (!add.length && !remove.length) throw badRequest("Provide `add` and/or `remove`.");
      const or: Prisma.EmailContactWhereInput[] = [];
      if (Array.isArray(input.emails) && input.emails.length) {
        or.push({ email: { in: input.emails.map((e: unknown) => normalizeEmail(String(e))) } });
      }
      if (Array.isArray(input.ids) && input.ids.length) or.push({ id: { in: input.ids.map(String) } });
      if (input.segment_id) {
        const seg = await prisma.emailSegment.findUnique({ where: { id: String(input.segment_id) } });
        if (!seg) throw notFound("Segment");
        or.push(segmentWhere(seg.rules));
      }
      if (input.rules) or.push(segmentWhere(input.rules));
      if (!or.length) throw badRequest("Provide a target: emails, ids, segment_id or rules.");
      const targets = await prisma.emailContact.findMany({ where: { OR: or }, select: { id: true }, take: 50_000 });
      const ids = targets.map((t) => t.id);
      if (ids.length) {
        if (add.length) {
          await prisma.$executeRaw`UPDATE email_contacts SET tags = ARRAY(SELECT DISTINCT unnest(tags || ${add}::text[])), updated_at = now() WHERE id = ANY(${ids}::text[])`;
        }
        if (remove.length) {
          await prisma.$executeRaw`UPDATE email_contacts SET tags = ARRAY(SELECT t FROM unnest(tags) AS t WHERE t <> ALL(${remove}::text[])), updated_at = now() WHERE id = ANY(${ids}::text[])`;
        }
      }
      return { matched: ids.length, added: add, removed: remove };
    },
  },
  {
    name: "delete_contact",
    title: "Delete a contact permanently",
    group: "Contacts",
    scope: "write",
    method: "DELETE",
    path: "/contacts/:id",
    destructive: true,
    description:
      "Erases a contact and their send/event history (use for data-erasure requests). This cannot be undone. To simply stop emailing someone, use upsert_contact with status \"unsubscribed\" instead — that keeps the suppression record so they are not re-imported later.",
    input: {
      properties: { id: { type: "string", description: "Contact id or email address." } },
      required: ["id"],
    },
    handler: async (input) => {
      const contact = await findContact(input.id);
      await prisma.emailContact.delete({ where: { id: contact.id } });
      return { deleted: true, email: contact.email };
    },
  },

  // ── Segments ──
  {
    name: "get_segment_fields",
    title: "Segment field reference + live values",
    group: "Segments",
    scope: "read",
    method: "GET",
    path: "/segments/fields",
    description:
      "Everything needed to write segment rules: each filterable field with its operators, plus the values that actually exist in the data right now — all tags with counts, signup sources, UTM values, custom attribute keys with sample values, and sent campaigns (for engagement rules). Call before creating a segment so rules reference real values.",
    input: { properties: {} },
    handler: async () => {
      const [tags, sources, utm, attrs, campaigns] = await Promise.all([
        prisma.$queryRaw<{ tag: string; count: bigint }[]>`SELECT t AS tag, count(*) AS count FROM email_contacts, unnest(tags) AS t GROUP BY t ORDER BY count DESC LIMIT 200`,
        prisma.emailContact.groupBy({ by: ["source"], _count: true, orderBy: { _count: { source: "desc" } } }),
        prisma.emailContact.groupBy({
          by: ["utmSource", "utmCampaign"],
          _count: true,
          where: { utmSource: { not: null } },
          orderBy: { _count: { utmSource: "desc" } },
          take: 50,
        }),
        prisma.$queryRaw<{ key: string; count: bigint; samples: string[] }[]>`SELECT k AS key, count(*) AS count, (array_agg(DISTINCT attributes->>k))[1:8] AS samples FROM email_contacts, jsonb_object_keys(attributes) AS k GROUP BY k ORDER BY count DESC LIMIT 100`,
        prisma.emailCampaign.findMany({
          where: { status: { in: ["sent", "sending"] } },
          orderBy: { sentAt: "desc" },
          take: 50,
          select: { id: true, name: true, subject: true, sentAt: true },
        }),
      ]);
      return {
        syntax: {
          group: { match: "all | any", rules: "array of rules or nested groups (max depth 4)" },
          rule: { field: "see fields", op: "see ops per field", value: "string | number | array | ISO date" },
          example: {
            match: "all",
            rules: [
              { field: "tags", op: "has", value: "course" },
              { field: "last_clicked_at", op: "within_days", value: 30 },
              { match: "any", rules: [{ field: "attr.country", op: "eq", value: "SK" }, { field: "attr.country", op: "eq", value: "CZ" }] },
            ],
          },
        },
        fields: [
          ...Object.entries(SEGMENT_FIELDS).map(([field, d]) => ({ field, type: d.kind, ops: d.ops, description: d.description })),
          { field: "attr.<key>", type: "attribute", ops: ATTRIBUTE_OPS, description: "Any custom attribute, e.g. attr.country. gt/gte/lt/lte compare numerically." },
        ],
        values: {
          tags: tags.map((t) => ({ tag: t.tag, contacts: Number(t.count) })),
          sources: sources.map((s) => ({ source: s.source, contacts: s._count })),
          utm: utm.map((u) => ({ utm_source: u.utmSource, utm_campaign: u.utmCampaign, contacts: u._count })),
          attributes: attrs.map((a) => ({ key: a.key, contacts: Number(a.count), sample_values: a.samples })),
          campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, subject: c.subject, sent_at: iso(c.sentAt) })),
        },
      };
    },
  },
  {
    name: "preview_segment",
    title: "Preview rules without saving",
    group: "Segments",
    scope: "read",
    method: "POST",
    path: "/segments/preview",
    description:
      "Evaluates segment rules and returns how many contacts match (total, and how many of those are subscribed and would actually receive a campaign) plus a sample of 10. Use to iterate on rules before create_segment.",
    input: {
      properties: { rules: { type: "object", description: RULES_DOC } },
      required: ["rules"],
    },
    example: { input: { rules: { match: "all", rules: [{ field: "open_count", op: "gte", value: 3 }, { field: "tags", op: "has_not", value: "mentorship" }] } } },
    handler: async (input) => {
      const where = segmentWhere(input.rules);
      const [matching, sendable, sample] = await Promise.all([
        prisma.emailContact.count({ where }),
        prisma.emailContact.count({ where: audienceWhere(input.rules) }),
        prisma.emailContact.findMany({ where: audienceWhere(input.rules), take: 10, orderBy: { createdAt: "desc" } }),
      ]);
      return { matching, sendable, sample: sample.map(contactOut) };
    },
  },
  {
    name: "list_segments",
    title: "List segments",
    group: "Segments",
    scope: "read",
    method: "GET",
    path: "/segments",
    description: "All saved segments with their rules and current sendable size (subscribed contacts matching).",
    input: { properties: {} },
    handler: async () => {
      const segments = await prisma.emailSegment.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
      const sizes = await Promise.all(
        segments.map((s) => prisma.emailContact.count({ where: audienceWhere(s.rules) }).catch(() => -1)),
      );
      return { segments: segments.map((s, i) => ({ ...segmentOut(s), sendable: sizes[i] })) };
    },
  },
  {
    name: "get_segment",
    title: "Get a segment",
    group: "Segments",
    scope: "read",
    method: "GET",
    path: "/segments/:id",
    description: "One segment with its rules, live size and a sample of 10 matching subscribed contacts.",
    input: { properties: { id: { type: "string", description: "Segment id." } }, required: ["id"] },
    handler: async (input) => {
      const s = await prisma.emailSegment.findUnique({ where: { id: String(input.id) } });
      if (!s) throw notFound("Segment");
      const [matching, sendable, sample] = await Promise.all([
        prisma.emailContact.count({ where: segmentWhere(s.rules) }),
        prisma.emailContact.count({ where: audienceWhere(s.rules) }),
        prisma.emailContact.findMany({ where: audienceWhere(s.rules), take: 10, orderBy: { createdAt: "desc" } }),
      ]);
      return { segment: segmentOut(s), matching, sendable, sample: sample.map(contactOut) };
    },
  },
  {
    name: "create_segment",
    title: "Create a segment",
    group: "Segments",
    scope: "write",
    method: "POST",
    path: "/segments",
    description:
      "Saves a dynamic audience. Segments are evaluated at send time, so membership stays current. Rules are validated — an unknown field or operator returns a 400 naming the valid options.",
    input: {
      properties: {
        name: { type: "string", description: "Short human name, e.g. \"Engaged — clicked in last 30 days\"." },
        description: { type: "string", description: "Why this audience exists / what it is for." },
        rules: { type: "object", description: RULES_DOC },
      },
      required: ["name", "rules"],
    },
    example: {
      input: {
        name: "Warm leads without mentorship",
        description: "Clicked in the last 30 days, not yet a mentorship client",
        rules: { match: "all", rules: [{ field: "last_clicked_at", op: "within_days", value: 30 }, { field: "tags", op: "has_not", value: "mentorship" }] },
      },
    },
    handler: async (input, ctx) => {
      segmentWhere(input.rules);
      const s = await prisma.emailSegment.create({
        data: {
          name: String(input.name).slice(0, 200),
          description: input.description ? String(input.description).slice(0, 1000) : null,
          rules: input.rules,
          createdBy: ctx.actor.label,
        },
      });
      const sendable = await prisma.emailContact.count({ where: audienceWhere(s.rules) });
      return { segment: segmentOut(s), sendable };
    },
  },
  {
    name: "update_segment",
    title: "Update a segment",
    group: "Segments",
    scope: "write",
    method: "PATCH",
    path: "/segments/:id",
    description: "Changes a segment's name, description and/or rules. Scheduled campaigns using it will pick up the new rules when they send.",
    input: {
      properties: {
        id: { type: "string", description: "Segment id." },
        name: { type: "string", description: "New name." },
        description: { type: "string", description: "New description." },
        rules: { type: "object", description: RULES_DOC },
      },
      required: ["id"],
    },
    handler: async (input) => {
      if (input.rules !== undefined) segmentWhere(input.rules);
      const exists = await prisma.emailSegment.findUnique({ where: { id: String(input.id) } });
      if (!exists) throw notFound("Segment");
      const s = await prisma.emailSegment.update({
        where: { id: exists.id },
        data: {
          ...(input.name !== undefined ? { name: String(input.name).slice(0, 200) } : {}),
          ...(input.description !== undefined ? { description: String(input.description).slice(0, 1000) || null } : {}),
          ...(input.rules !== undefined ? { rules: input.rules } : {}),
        },
      });
      const sendable = await prisma.emailContact.count({ where: audienceWhere(s.rules) });
      return { segment: segmentOut(s), sendable };
    },
  },
  {
    name: "delete_segment",
    title: "Delete a segment",
    group: "Segments",
    scope: "write",
    method: "DELETE",
    path: "/segments/:id",
    destructive: true,
    description: "Deletes a saved segment (contacts are untouched). Refused while a pending, scheduled or sending campaign targets it.",
    input: { properties: { id: { type: "string", description: "Segment id." } }, required: ["id"] },
    handler: async (input) => {
      const inUse = await prisma.emailCampaign.count({
        where: { segmentId: String(input.id), status: { in: ["pending_approval", "scheduled", "sending"] } },
      });
      if (inUse) throw new ApiError(409, "in_use", "A pending, scheduled or sending campaign targets this segment.");
      await prisma.emailSegment.delete({ where: { id: String(input.id) } }).catch(() => {
        throw notFound("Segment");
      });
      return { deleted: true };
    },
  },

  // ── Designs ──
  {
    name: "list_templates",
    title: "List design templates",
    group: "Designs",
    scope: "read",
    method: "GET",
    path: "/templates",
    description:
      "The built-in, on-brand newsletter layouts. Each lists the content keys it uses and a sample payload. Pass a template id plus your own `content` to create_design and the server lays it out, sizes it and renders it.",
    input: { properties: {} },
    handler: async () => ({
      templates: TEMPLATES.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        sections: t.sections,
        sample_content: t.sample,
      })),
    }),
  },
  {
    name: "upload_image",
    title: "Upload an image for use in designs",
    group: "Designs",
    scope: "write",
    method: "POST",
    path: "/images",
    description:
      "Stores an image and returns a permanent public URL to use as `image_url` in template content or as an image element's `src`. Give either a public `url` to fetch (preferred — no size limit issues) or `data_base64` (max ~3 MB). PNG, JPEG, WebP, GIF and SVG are accepted.",
    input: {
      properties: {
        url: { type: "string", description: "Public http(s) URL of the image to copy." },
        data_base64: { type: "string", description: "Base64-encoded file contents (no data: prefix needed)." },
        content_type: { type: "string", description: "MIME type when using data_base64, e.g. image/png." },
      },
    },
    handler: async (input, ctx) => {
      let bytes: Buffer;
      let contentType: string;
      if (input.url) {
        try {
          const fetched = await fetchRemoteImage(String(input.url));
          bytes = fetched.bytes;
          contentType = fetched.contentType;
        } catch (e) {
          throw badRequest(`Could not fetch image: ${e instanceof Error ? e.message : "error"}`);
        }
      } else if (input.data_base64) {
        const b64 = String(input.data_base64).replace(/^data:([^;]+);base64,/, (_m, t) => {
          input.content_type = input.content_type ?? t;
          return "";
        });
        bytes = Buffer.from(b64, "base64");
        contentType = String(input.content_type ?? "image/png");
      } else {
        throw badRequest("Provide `url` or `data_base64`.");
      }
      if (bytes.length > 10 * 1024 * 1024) throw badRequest("Image is larger than 10 MB.");
      if (!/^image\/(png|jpe?g|webp|gif|svg\+xml)$/.test(contentType)) {
        throw badRequest(`Unsupported content type "${contentType}".`);
      }
      let width = 0;
      let height = 0;
      try {
        const img = await loadImage(bytes);
        width = img.width;
        height = img.height;
      } catch {
        throw badRequest("The file could not be decoded as an image.");
      }
      const ext = contentType.split("/")[1].replace("+xml", "").replace("jpeg", "jpg");
      const url = await storeImage(bytes, contentType, `upload-${Date.now()}.${ext}`, ctx.origin);
      return { url, width, height, bytes: bytes.length };
    },
  },
  {
    name: "list_designs",
    title: "List designs",
    group: "Designs",
    scope: "read",
    method: "GET",
    path: "/designs",
    description: "Saved newsletter designs, newest first, with thumbnail and (when rendered) preview image URLs.",
    input: { properties: { limit: P.limit(100, 30), cursor: P.cursor } },
    handler: async (input) => {
      const limit = clampLimit(input.limit, 30, 100);
      const rows = await prisma.emailDesign.findMany({
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: limit + 1,
        ...(input.cursor ? { cursor: { id: String(input.cursor) }, skip: 1 } : {}),
      });
      const page = rows.slice(0, limit);
      return {
        designs: page.map((d) => designOut(d, false)),
        next_cursor: rows.length > limit ? page[page.length - 1].id : null,
      };
    },
  },
  {
    name: "get_design",
    title: "Get a design document",
    group: "Designs",
    scope: "read",
    method: "GET",
    path: "/designs/:id",
    description:
      "Returns the full design document (`doc`): artboard height, background and every element with its geometry, style, text and link. See the Design document reference for the schema. Use the element ids with update_design to change copy or links.",
    input: { properties: { id: { type: "string", description: "Design id." } }, required: ["id"] },
    handler: async (input) => {
      const d = await prisma.emailDesign.findUnique({ where: { id: String(input.id) } });
      if (!d) throw notFound("Design");
      return { design: designOut(d, true) };
    },
  },
  {
    name: "create_design",
    title: "Create a newsletter design",
    group: "Designs",
    scope: "write",
    method: "POST",
    path: "/designs",
    description:
      "Creates an image newsletter. Easiest path: pass `template` (see list_templates) and `content` — the server lays out the copy on the brand background, auto-sizes the artboard, derives the mobile layout and renders both. Advanced path: pass a full `doc` (design document) to place every element yourself. The response includes preview image URLs for desktop and mobile — look at them to check the result, then refine with update_design.",
    input: {
      properties: {
        name: { type: "string", description: "Internal name of the design." },
        template: {
          type: "string",
          description: "Template id.",
          enum: TEMPLATES.map((t) => t.id),
        },
        content: CONTENT_PROPS,
        doc: { type: "object", description: "Full design document (alternative to template+content). Unknown/unsafe values are normalised, never rejected." },
        render: { type: "boolean", description: "Render immediately and return preview URLs.", default: true },
      },
      required: ["name"],
    },
    example: {
      input: {
        name: "Recap — week 48",
        template: "market-recap",
        content: {
          eyebrow: "Weekly market recap",
          headline: "Gold breaks out while the dollar stalls",
          subheadline: "Three trades, two lessons and next week's levels.",
          stats: [{ value: "+3.1%", label: "Account week" }, { value: "5 / 6", label: "Winning trades" }, { value: "1 : 3.2", label: "Avg. risk-reward" }],
          body: "Monday's sweep of the Asian low set the tone…",
          bullets: ["XAUUSD — bullish above 2,645", "EURUSD — waiting for 1.0820"],
          cta_label: "Watch the breakdown",
          cta_url: "https://www.davidperk.com/basic-course",
        },
      },
    },
    handler: async (input, ctx) => {
      const doc = designFromInput(input, ctx.actor.kind === "admin") ??
        normalizeDesign(buildTemplate(measureContext(), "blank", {}, { placeholders: true }));
      const d = await prisma.emailDesign.create({
        data: { name: String(input.name).slice(0, 200), doc: doc as object, createdBy: ctx.actor.label },
      });
      if (input.render !== false) await ensureDesignRendered(d.id, ctx.origin);
      const fresh = await prisma.emailDesign.findUniqueOrThrow({ where: { id: d.id } });
      return { design: designOut(fresh, true), editor_url: `${ctx.origin}/admin/email/designs/${d.id}` };
    },
  },
  {
    name: "update_design",
    title: "Update a design",
    group: "Designs",
    scope: "write",
    method: "PATCH",
    path: "/designs/:id",
    description:
      "Edits a design. Three ways, combinable: (1) `elements` — patch existing elements by id (e.g. change text, link, colour, position); (2) `add` / `remove` — append new elements or delete by id; (3) replace everything with `doc`, or rebuild from `template` + `content`. Also accepts `height`, `background` and `name`. Re-renders and returns fresh preview URLs. Campaigns already sent or approved keep their frozen render.",
    input: {
      properties: {
        id: { type: "string", description: "Design id." },
        name: { type: "string", description: "New name." },
        elements: {
          type: "array",
          items: { type: "object" },
          description: "Partial element objects; each must include the `id` of an existing element, other keys overwrite.",
        },
        add: { type: "array", items: { type: "object" }, description: "New elements appended on top (see Design document reference)." },
        remove: { type: "array", items: { type: "string" }, description: "Element ids to delete." },
        height: { type: "integer", description: "New desktop artboard height in px." },
        background: { type: "object", description: "New background object." },
        doc: { type: "object", description: "Replace the whole document." },
        template: { type: "string", description: "Rebuild from this template (with `content`).", enum: TEMPLATES.map((t) => t.id) },
        content: CONTENT_PROPS,
        render: { type: "boolean", description: "Re-render and return previews.", default: true },
      },
      required: ["id"],
    },
    example: {
      input: { id: "DESIGN_ID", elements: [{ id: "e1abc", text: "New headline goes here" }, { id: "e1abd", link: "https://www.davidperk.com/book" }] },
      note: "Element ids come from get_design.",
    },
    handler: async (input, ctx) => {
      const existing = await prisma.emailDesign.findUnique({ where: { id: String(input.id) } });
      if (!existing) throw notFound("Design");
      let doc = designFromInput(input, false) ?? normalizeDesign(existing.doc);
      const raw = JSON.parse(JSON.stringify(doc)) as Design & { elements: (El & Record<string, unknown>)[] };
      const unknown: string[] = [];
      if (Array.isArray(input.elements)) {
        for (const patch of input.elements as Record<string, unknown>[]) {
          const i = raw.elements.findIndex((e) => e.id === patch?.id);
          if (i < 0) {
            unknown.push(String(patch?.id));
            continue;
          }
          raw.elements[i] = { ...raw.elements[i], ...patch, type: raw.elements[i].type } as El & Record<string, unknown>;
        }
      }
      if (unknown.length) throw badRequest(`Unknown element id(s): ${unknown.join(", ")}. Call get_design for current ids.`);
      if (Array.isArray(input.remove)) {
        const drop = new Set(input.remove.map(String));
        raw.elements = raw.elements.filter((e) => !drop.has(e.id));
      }
      if (Array.isArray(input.add)) raw.elements.push(...(input.add as (El & Record<string, unknown>)[]));
      if (input.height !== undefined) raw.height = Number(input.height);
      if (input.background !== undefined) raw.background = input.background;
      doc = normalizeDesign(raw);
      await prisma.emailDesign.update({
        where: { id: existing.id },
        data: {
          doc: doc as object,
          ...(input.name !== undefined ? { name: String(input.name).slice(0, 200) } : {}),
        },
      });
      if (input.render !== false) await ensureDesignRendered(existing.id, ctx.origin);
      const fresh = await prisma.emailDesign.findUniqueOrThrow({ where: { id: existing.id } });
      return { design: designOut(fresh, true), editor_url: `${ctx.origin}/admin/email/designs/${existing.id}` };
    },
  },
  {
    name: "render_design",
    title: "Render a design to images",
    group: "Designs",
    scope: "write",
    method: "POST",
    path: "/designs/:id/render",
    description:
      "Renders the design on the server and returns preview image URLs (whole desktop artboard at 1200px wide, whole mobile artboard at 750px wide), the list of clickable links, and any warnings such as images that failed to load. Cached until the design changes.",
    input: {
      properties: {
        id: { type: "string", description: "Design id." },
        force: { type: "boolean", description: "Ignore the cache.", default: false },
      },
      required: ["id"],
    },
    handler: async (input, ctx) => {
      const r = await ensureDesignRendered(String(input.id), ctx.origin, Boolean(input.force));
      return {
        desktop: { image_url: r.desktop.preview, width: r.desktop.width, height: r.desktop.height, slices: r.desktop.bands.length },
        mobile: { image_url: r.mobile.preview, width: r.mobile.width, height: r.mobile.height, slices: r.mobile.bands.length },
        links: r.links,
        warnings: r.warnings,
      };
    },
  },
  {
    name: "duplicate_design",
    title: "Duplicate a design",
    group: "Designs",
    scope: "write",
    method: "POST",
    path: "/designs/:id/duplicate",
    description: "Copies a design so last week's layout can be reused with new copy.",
    input: {
      properties: {
        id: { type: "string", description: "Design id to copy." },
        name: { type: "string", description: "Name of the copy (default: original name + \" copy\")." },
      },
      required: ["id"],
    },
    handler: async (input, ctx) => {
      const d = await prisma.emailDesign.findUnique({ where: { id: String(input.id) } });
      if (!d) throw notFound("Design");
      const copy = await prisma.emailDesign.create({
        data: {
          name: input.name ? String(input.name).slice(0, 200) : `${d.name} copy`,
          doc: d.doc as object,
          rendered: (d.rendered as object | null) ?? Prisma.JsonNull,
          thumbnailUrl: d.thumbnailUrl,
          createdBy: ctx.actor.label,
        },
      });
      return { design: designOut(copy, true), editor_url: `${ctx.origin}/admin/email/designs/${copy.id}` };
    },
  },
  {
    name: "delete_design",
    title: "Delete a design",
    group: "Designs",
    scope: "write",
    method: "DELETE",
    path: "/designs/:id",
    destructive: true,
    description: "Deletes a design. Campaigns that already sent keep their frozen images; draft campaigns using it lose their design.",
    input: { properties: { id: { type: "string", description: "Design id." } }, required: ["id"] },
    handler: async (input) => {
      await prisma.emailDesign.delete({ where: { id: String(input.id) } }).catch(() => {
        throw notFound("Design");
      });
      return { deleted: true };
    },
  },

  // ── Campaigns ──
  {
    name: "list_campaigns",
    title: "List campaigns",
    group: "Campaigns",
    scope: "read",
    method: "GET",
    path: "/campaigns",
    description: "Campaigns newest first, optionally filtered by status, each with headline performance numbers once sent.",
    input: {
      properties: {
        status: {
          type: "string",
          description: "Filter by status.",
          enum: ["draft", "pending_approval", "scheduled", "sending", "sent", "canceled", "failed"],
        },
        limit: P.limit(100, 30),
        cursor: P.cursor,
      },
    },
    handler: async (input, ctx) => {
      const limit = clampLimit(input.limit, 30, 100);
      const rows = await prisma.emailCampaign.findMany({
        where: input.status ? { status: String(input.status) } : {},
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: limit + 1,
        ...(input.cursor ? { cursor: { id: String(input.cursor) }, skip: 1 } : {}),
        include: { design: { select: { thumbnailUrl: true, name: true } }, segment: { select: { name: true } } },
      });
      const page = rows.slice(0, limit);
      const stats = await Promise.all(
        page.map((c) => (["sent", "sending", "canceled", "failed"].includes(c.status) ? campaignStats(c.id) : null)),
      );
      return {
        campaigns: page.map((c, i) => ({
          ...campaignOut(c, ctx.origin),
          design_name: c.design?.name ?? null,
          thumbnail_url: c.design?.thumbnailUrl ?? null,
          segment_name: c.segment?.name ?? (c.segmentId ? null : "All subscribers"),
          stats: stats[i]
            ? {
                sent: stats[i]!.sent,
                queued: stats[i]!.queued,
                open_rate: stats[i]!.open_rate,
                click_rate: stats[i]!.click_rate,
                unsubscribes: stats[i]!.unsubscribes,
              }
            : null,
        })),
        next_cursor: rows.length > limit ? page[page.length - 1].id : null,
      };
    },
  },
  {
    name: "get_campaign",
    title: "Get a campaign with stats",
    group: "Campaigns",
    scope: "read",
    method: "GET",
    path: "/campaigns/:id",
    description:
      "One campaign with its design previews, current audience size, a readiness checklist (`problems` — empty means it can be sent) and full statistics: sent, delivered, bounced, unique opens/clicks, rates, unsubscribes and clicks per link.",
    input: { properties: { id: { type: "string", description: "Campaign id." } }, required: ["id"] },
    handler: async (input, ctx) => {
      const c = await getCampaign(input.id);
      const [settings, design, segment] = await Promise.all([
        getEmailSettings(),
        c.designId ? prisma.emailDesign.findUnique({ where: { id: c.designId } }) : null,
        c.segmentId ? prisma.emailSegment.findUnique({ where: { id: c.segmentId } }) : null,
      ]);
      const [problems, audience, stats] = await Promise.all([
        campaignProblems(c, settings),
        campaignAudienceCount(c).catch(() => 0),
        campaignStats(c.id),
      ]);
      return {
        campaign: campaignOut(c, ctx.origin),
        design: design ? designOut(design, false) : null,
        segment: segment ? segmentOut(segment) : null,
        audience: { name: segment?.name ?? "All subscribers", sendable_now: audience },
        problems,
        stats,
      };
    },
  },
  {
    name: "create_campaign",
    title: "Create a draft campaign",
    group: "Campaigns",
    scope: "write",
    method: "POST",
    path: "/campaigns",
    description:
      "Creates a draft tying together a design, an audience and the inbox copy. Nothing is sent. `subject` and `preheader` support merge tags: {{first_name}}, {{first_name|there}} (with fallback), {{name}}, {{email}}. Omit `segment_id` to target every subscribed contact.",
    input: {
      properties: {
        name: { type: "string", description: "Internal campaign name." },
        subject: { type: "string", description: "Subject line (≤ 60 characters reads best)." },
        preheader: { type: "string", description: "Preview text shown after the subject in the inbox (40–100 characters)." },
        design_id: { type: "string", description: "Design to send." },
        segment_id: { type: "string", description: "Audience segment. Omit / empty for all subscribers." },
        from_name: { type: "string", description: "Override the sender display name for this campaign." },
        reply_to: { type: "string", description: "Override the reply-to address." },
        notes: { type: "string", description: "Internal notes: the reasoning behind audience, timing and angle. Shown to the human approver." },
      },
      required: ["name"],
    },
    example: {
      input: {
        name: "Recap wk 48 → engaged",
        subject: "{{first_name|Trader}}, gold just did the thing",
        preheader: "Three trades, two lessons and next week's levels.",
        design_id: "DESIGN_ID",
        segment_id: "SEGMENT_ID",
        notes: "Engaged segment only; last recap had 41% CTOR with this angle.",
      },
    },
    handler: async (input, ctx) => {
      const data = await campaignFields(input);
      const c = await prisma.emailCampaign.create({
        data: { ...(data as Prisma.EmailCampaignUncheckedCreateInput), name: String(input.name).slice(0, 200), createdBy: ctx.actor.label },
      });
      return { campaign: campaignOut(c, ctx.origin) };
    },
  },
  {
    name: "update_campaign",
    title: "Update a draft campaign",
    group: "Campaigns",
    scope: "write",
    method: "PATCH",
    path: "/campaigns/:id",
    description: "Changes any field of a draft campaign. Campaigns that are pending approval, scheduled, sending or sent cannot be edited — cancel or duplicate them first.",
    input: {
      properties: {
        id: { type: "string", description: "Campaign id." },
        name: { type: "string", description: "Internal name." },
        subject: { type: "string", description: "Subject line." },
        preheader: { type: "string", description: "Preview text." },
        design_id: { type: "string", description: "Design id (empty string to detach)." },
        segment_id: { type: "string", description: "Segment id (empty string = all subscribers)." },
        from_name: { type: "string", description: "Sender display name override." },
        reply_to: { type: "string", description: "Reply-to override." },
        notes: { type: "string", description: "Internal notes." },
      },
      required: ["id"],
    },
    handler: async (input, ctx) => {
      const c = await getCampaign(input.id);
      assertDraft(c);
      const updated = await prisma.emailCampaign.update({ where: { id: c.id }, data: await campaignFields(input) });
      return { campaign: campaignOut(updated, ctx.origin) };
    },
  },
  {
    name: "send_test_email",
    title: "Send a test email",
    group: "Campaigns",
    scope: "send",
    method: "POST",
    path: "/campaigns/:id/test",
    description:
      "Sends the campaign as it currently stands to up to 10 addresses with a [TEST] subject prefix. No tracking, no effect on statistics or contact history. If the account has a test-recipient allowlist, API keys may only use addresses on it.",
    input: {
      properties: {
        id: { type: "string", description: "Campaign id." },
        to: { type: "array", items: { type: "string" }, description: "Recipient email addresses (max 10)." },
      },
      required: ["id", "to"],
    },
    handler: async (input, ctx) => {
      const to = (Array.isArray(input.to) ? input.to : [input.to]).map(String);
      if (ctx.actor.kind === "key") {
        const allow = (await getEmailSettings()).testRecipients.map(normalizeEmail);
        const blocked = allow.length ? to.filter((t: string) => !allow.includes(normalizeEmail(t))) : [];
        if (blocked.length) {
          throw new ApiError(403, "recipient_not_allowed", `Not on the test-recipient allowlist: ${blocked.join(", ")}. Allowed: ${allow.join(", ")}.`);
        }
      }
      return sendTest(String(input.id), to, ctx.origin);
    },
  },
  {
    name: "send_campaign",
    title: "Send or schedule a campaign",
    group: "Campaigns",
    scope: "send",
    method: "POST",
    path: "/campaigns/:id/send",
    destructive: true,
    description:
      "Submits a campaign for delivery to its whole audience. This emails real people and cannot be undone once sending starts. Behaviour depends on account policy: when `api_sends_require_approval` is on (default, see get_account), calls made with an API key move the campaign to `pending_approval` and a human approves it in the dashboard; otherwise it sends immediately, or at `scheduled_at`. Fails with `not_ready` listing every problem (missing subject, design, sender…) or `empty_audience`. As a safety interlock you must pass `expected_recipients` — the audience size you believe you are sending to (from get_campaign) — and the call is refused if reality differs by more than 10%.",
    input: {
      properties: {
        id: { type: "string", description: "Campaign id." },
        expected_recipients: { type: "integer", description: "Audience size you expect (from get_campaign → audience.sendable_now)." },
        scheduled_at: { type: "string", description: "ISO 8601 date-time to send at. Omit to send as soon as possible." },
      },
      required: ["id", "expected_recipients"],
    },
    example: { input: { id: "CAMPAIGN_ID", expected_recipients: 1840, scheduled_at: "2026-12-06T08:30:00+01:00" } },
    handler: async (input, ctx) => {
      const c = await getCampaign(input.id);
      const audience = await campaignAudienceCount(c);
      const expected = Number(input.expected_recipients);
      if (!Number.isFinite(expected) || Math.abs(audience - expected) > Math.max(1, audience * 0.1)) {
        throw new ApiError(
          409,
          "audience_mismatch",
          `The audience is currently ${audience} subscribed contacts but expected_recipients was ${input.expected_recipients}. Re-check the segment with get_campaign and retry with the right number.`,
          { audience },
        );
      }
      const settings = await getEmailSettings();
      const needsApproval = ctx.actor.kind === "key" && settings.requireApprovalForApiSends;
      const scheduledAt = input.scheduled_at ? parseDate(input.scheduled_at, "scheduled_at") : null;
      const started = await startCampaign(c.id, { scheduledAt, needsApproval, origin: ctx.origin });
      let progress = null;
      if (started.status === "sending") progress = await processQueue(ctx.origin, 20_000);
      const fresh = await getCampaign(c.id);
      return {
        campaign: campaignOut(fresh, ctx.origin),
        audience,
        progress,
        message:
          fresh.status === "pending_approval"
            ? `Submitted for approval. A human must approve it at ${ctx.origin}/admin/email?campaign=${c.id} before anything is sent.`
            : fresh.status === "scheduled"
              ? `Scheduled for ${iso(fresh.scheduledAt)}.`
              : fresh.status === "sent"
                ? "Sent to the whole audience."
                : "Sending started; large lists continue in the background. Poll get_campaign for progress.",
      };
    },
  },
  {
    name: "cancel_campaign",
    title: "Cancel a pending / scheduled / sending campaign",
    group: "Campaigns",
    scope: "send",
    method: "POST",
    path: "/campaigns/:id/cancel",
    description:
      "Pending-approval and scheduled campaigns go back to draft. A campaign that is mid-send stops: emails not yet handed to the provider are dropped; already-sent ones cannot be recalled.",
    input: { properties: { id: { type: "string", description: "Campaign id." } }, required: ["id"] },
    handler: async (input, ctx) => {
      const c = await cancelCampaign(String(input.id));
      return { campaign: campaignOut(c, ctx.origin), dropped: (c as { _dropped?: number })._dropped ?? 0 };
    },
  },
  {
    name: "duplicate_campaign",
    title: "Duplicate a campaign",
    group: "Campaigns",
    scope: "write",
    method: "POST",
    path: "/campaigns/:id/duplicate",
    description: "Creates a new draft with the same subject, preheader, design and segment — e.g. to resend to non-openers with a new subject.",
    input: {
      properties: {
        id: { type: "string", description: "Campaign id to copy." },
        name: { type: "string", description: "Name of the new draft." },
      },
      required: ["id"],
    },
    handler: async (input, ctx) => {
      const c = await getCampaign(input.id);
      const copy = await prisma.emailCampaign.create({
        data: {
          name: input.name ? String(input.name).slice(0, 200) : `${c.name} copy`,
          subject: c.subject,
          preheader: c.preheader,
          fromName: c.fromName,
          replyTo: c.replyTo,
          designId: c.designId,
          segmentId: c.segmentId,
          notes: c.notes,
          createdBy: ctx.actor.label,
        },
      });
      return { campaign: campaignOut(copy, ctx.origin) };
    },
  },
  {
    name: "delete_campaign",
    title: "Delete a campaign",
    group: "Campaigns",
    scope: "write",
    method: "DELETE",
    path: "/campaigns/:id",
    destructive: true,
    description: "Deletes a campaign and its statistics. Refused while it is sending.",
    input: { properties: { id: { type: "string", description: "Campaign id." } }, required: ["id"] },
    handler: async (input) => {
      const c = await getCampaign(input.id);
      if (c.status === "sending") throw new ApiError(409, "invalid_state", "Cancel the campaign before deleting it.");
      await prisma.emailCampaign.delete({ where: { id: c.id } });
      return { deleted: true };
    },
  },
  {
    name: "list_campaign_recipients",
    title: "List a campaign's recipients",
    group: "Campaigns",
    scope: "read",
    method: "GET",
    path: "/campaigns/:id/recipients",
    description:
      "Per-recipient outcome for a campaign: who it was sent to, who opened, who clicked, who bounced. Filter with `engagement` to pull e.g. the non-openers for a follow-up.",
    input: {
      properties: {
        id: { type: "string", description: "Campaign id." },
        engagement: {
          type: "string",
          description: "Filter by outcome.",
          enum: ["opened", "not_opened", "clicked", "not_clicked", "bounced", "failed", "queued"],
        },
        limit: P.limit(500, 100),
        cursor: P.cursor,
      },
      required: ["id"],
    },
    handler: async (input) => {
      const campaignId = String(input.id);
      const f: Prisma.EmailSendWhereInput =
        input.engagement === "opened"
          ? { openedAt: { not: null } }
          : input.engagement === "not_opened"
            ? { sentAt: { not: null }, openedAt: null }
            : input.engagement === "clicked"
              ? { clickedAt: { not: null } }
              : input.engagement === "not_clicked"
                ? { sentAt: { not: null }, clickedAt: null }
                : input.engagement === "bounced"
                  ? { status: "bounced" }
                  : input.engagement === "failed"
                    ? { status: "failed" }
                    : input.engagement === "queued"
                      ? { status: { in: ["queued", "sending"] } }
                      : {};
      const limit = clampLimit(input.limit, 100, 500);
      const where = { campaignId, ...f };
      const [rows, total] = await Promise.all([
        prisma.emailSend.findMany({
          where,
          orderBy: { id: "asc" },
          take: limit + 1,
          ...(input.cursor ? { cursor: { id: String(input.cursor) }, skip: 1 } : {}),
          include: { contact: { select: { name: true, tags: true } } },
        }),
        prisma.emailSend.count({ where }),
      ]);
      const page = rows.slice(0, limit);
      return {
        total,
        recipients: page.map((s) => ({
          contact_id: s.contactId,
          email: s.email,
          name: s.contact.name,
          tags: s.contact.tags,
          status: s.status,
          error: s.error,
          sent_at: iso(s.sentAt),
          opened_at: iso(s.openedAt),
          clicked_at: iso(s.clickedAt),
          open_count: s.openCount,
          click_count: s.clickCount,
        })),
        next_cursor: rows.length > limit ? page[page.length - 1].id : null,
      };
    },
  },

  // ── Analytics ──
  {
    name: "get_overview",
    title: "Email performance overview",
    group: "Analytics",
    scope: "read",
    method: "GET",
    path: "/stats/overview",
    description:
      "The big picture for planning: list size by status, daily subscriber growth and unsubscribes over the window, where subscribers come from, engagement distribution (active / lapsing / never engaged), every campaign sent in the window with its rates, account-wide averages to benchmark against, and the most-clicked links.",
    input: {
      properties: { days: { type: "integer", description: "Look-back window in days (default 30, max 365).", default: 30, minimum: 1, maximum: 365 } },
    },
    handler: async (input, ctx) => {
      const days = clampLimit(input.days, 30, 365);
      const since = new Date(Date.now() - days * 86_400_000);
      const [byStatus, growth, unsubs, sources, engaged30, engaged90, never, campaigns, topLinks] = await Promise.all([
        prisma.emailContact.groupBy({ by: ["status"], _count: true }),
        prisma.$queryRaw<{ day: Date; count: bigint }[]>`SELECT date_trunc('day', created_at) AS day, count(*) AS count FROM email_contacts WHERE created_at >= ${since} GROUP BY 1 ORDER BY 1`,
        prisma.$queryRaw<{ day: Date; count: bigint }[]>`SELECT date_trunc('day', created_at) AS day, count(*) AS count FROM email_events WHERE type = 'unsubscribe' AND created_at >= ${since} GROUP BY 1 ORDER BY 1`,
        prisma.emailContact.groupBy({
          by: ["source"],
          _count: true,
          where: { createdAt: { gte: since } },
          orderBy: { _count: { source: "desc" } },
        }),
        prisma.emailContact.count({
          where: { status: "subscribed", OR: [{ lastOpenedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, { lastClickedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }] },
        }),
        prisma.emailContact.count({
          where: { status: "subscribed", OR: [{ lastOpenedAt: { gte: new Date(Date.now() - 90 * 86_400_000) } }, { lastClickedAt: { gte: new Date(Date.now() - 90 * 86_400_000) } }] },
        }),
        prisma.emailContact.count({ where: { status: "subscribed", sentCount: { gt: 0 }, lastOpenedAt: null, lastClickedAt: null } }),
        prisma.emailCampaign.findMany({
          where: { status: { in: ["sent", "sending"] }, sentAt: { gte: since } },
          orderBy: { sentAt: "desc" },
          take: 50,
          include: { segment: { select: { name: true } } },
        }),
        prisma.emailEvent.groupBy({
          by: ["url"],
          where: { type: "click", createdAt: { gte: since } },
          _count: true,
          orderBy: { _count: { url: "desc" } },
          take: 15,
        }),
      ]);
      const stats = await Promise.all(campaigns.map((c) => campaignStats(c.id)));
      const totals = stats.reduce(
        (a, s) => ({ sent: a.sent + s.sent, opens: a.opens + s.unique_opens, clicks: a.clicks + s.unique_clicks, unsub: a.unsub + s.unsubscribes, bounced: a.bounced + s.bounced }),
        { sent: 0, opens: 0, clicks: 0, unsub: 0, bounced: 0 },
      );
      const pct = (n: number) => (totals.sent ? Math.round((n / totals.sent) * 10000) / 100 : 0);
      const status = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
      const day = (d: Date) => d.toISOString().slice(0, 10);
      return {
        window_days: days,
        contacts: {
          total: byStatus.reduce((a, b) => a + b._count, 0),
          subscribed: status("subscribed"),
          unsubscribed: status("unsubscribed"),
          bounced: status("bounced"),
          complained: status("complained"),
          new_in_window: growth.reduce((a, g) => a + Number(g.count), 0),
          unsubscribed_in_window: unsubs.reduce((a, g) => a + Number(g.count), 0),
        },
        growth_by_day: growth.map((g) => ({ date: day(g.day), new_contacts: Number(g.count) })),
        unsubscribes_by_day: unsubs.map((g) => ({ date: day(g.day), unsubscribes: Number(g.count) })),
        new_contacts_by_source: sources.map((s) => ({ source: s.source, contacts: s._count })),
        engagement: {
          active_last_30_days: engaged30,
          active_last_90_days: engaged90,
          never_engaged_but_emailed: never,
        },
        averages: {
          campaigns: campaigns.length,
          emails_sent: totals.sent,
          open_rate: pct(totals.opens),
          click_rate: pct(totals.clicks),
          unsubscribe_rate: pct(totals.unsub),
          bounce_rate: pct(totals.bounced),
        },
        campaigns: campaigns.map((c, i) => ({
          id: c.id,
          name: c.name,
          subject: c.subject,
          sent_at: iso(c.sentAt),
          audience: c.segment?.name ?? "All subscribers",
          sent: stats[i].sent,
          open_rate: stats[i].open_rate,
          click_rate: stats[i].click_rate,
          click_to_open_rate: stats[i].click_to_open_rate,
          unsubscribes: stats[i].unsubscribes,
          web_view_url: `${ctx.origin}/n/${c.id}`,
        })),
        top_links: topLinks.map((l) => ({ url: l.url, clicks: l._count })),
      };
    },
  },
  {
    name: "list_events",
    title: "Activity event log",
    group: "Analytics",
    scope: "read",
    method: "GET",
    path: "/events",
    description:
      "Raw activity stream, newest first: subscribe, open (first open per send), click (with URL), unsubscribe, bounce, complaint. Filter by type, contact, campaign or time to answer questions like \"who clicked the mentorship link this week\".",
    input: {
      properties: {
        type: { type: "string", description: "Event type.", enum: ["subscribe", "open", "click", "unsubscribe", "bounce", "complaint"] },
        contact: { type: "string", description: "Contact id or email." },
        campaign_id: { type: "string", description: "Campaign id." },
        url_contains: { type: "string", description: "For clicks: substring of the destination URL." },
        since: { type: "string", description: "ISO date-time lower bound." },
        limit: P.limit(500, 100),
        cursor: P.cursor,
      },
    },
    handler: async (input) => {
      const where: Prisma.EmailEventWhereInput = {};
      if (input.type) where.type = String(input.type);
      if (input.contact) where.contactId = (await findContact(input.contact)).id;
      if (input.campaign_id) where.campaignId = String(input.campaign_id);
      if (input.url_contains) where.url = { contains: String(input.url_contains), mode: "insensitive" };
      if (input.since) where.createdAt = { gte: parseDate(input.since, "since") };
      const limit = clampLimit(input.limit, 100, 500);
      const rows = await prisma.emailEvent.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: limit + 1,
        ...(input.cursor ? { cursor: { id: String(input.cursor) }, skip: 1 } : {}),
        include: { contact: { select: { email: true, name: true } }, campaign: { select: { name: true } } },
      });
      const page = rows.slice(0, limit);
      return {
        events: page.map((e) => ({
          id: e.id,
          type: e.type,
          at: iso(e.createdAt),
          contact_id: e.contactId,
          email: e.contact?.email ?? null,
          name: e.contact?.name ?? null,
          campaign_id: e.campaignId,
          campaign_name: e.campaign?.name ?? null,
          url: e.url,
        })),
        next_cursor: rows.length > limit ? page[page.length - 1].id : null,
      };
    },
  },
  {
    name: "list_tracked_links",
    title: "Site UTM links & clicks",
    group: "Analytics",
    scope: "read",
    method: "GET",
    path: "/tracked-links",
    description:
      "The website's UTM short links (/r/{slug}) with click totals for the window. Use a short link as a newsletter CTA to attribute site traffic to a campaign, or read them to see which channels currently drive visits.",
    input: {
      properties: { days: { type: "integer", description: "Window for `clicks_in_window` (default 30).", default: 30, minimum: 1, maximum: 365 } },
    },
    handler: async (input, ctx) => {
      const since = new Date(Date.now() - clampLimit(input.days, 30, 365) * 86_400_000);
      const links = await prisma.utmTrackedLink.findMany({
        orderBy: { createdAt: "desc" },
        take: 200,
        include: { _count: { select: { clicks: true } } },
      });
      const recent = await prisma.utmLinkClick.groupBy({ by: ["linkId"], where: { createdAt: { gte: since } }, _count: true });
      const recentBy = new Map(recent.map((r) => [r.linkId, r._count]));
      return {
        links: links.map((l) => ({
          id: l.id,
          name: l.name,
          short_url: `${ctx.origin}/r/${l.slug}`,
          destination_url: l.destinationUrl,
          utm: { source: l.utmSource, medium: l.utmMedium, campaign: l.utmCampaign, content: l.utmContent, term: l.utmTerm },
          clicks_total: l._count.clicks,
          clicks_in_window: recentBy.get(l.id) ?? 0,
          created_at: iso(l.createdAt),
        })),
      };
    },
  },

  // ── Admin (dashboard only — not exposed over MCP, not available to API keys) ──
  {
    name: "approve_campaign",
    title: "Approve a pending campaign",
    group: "Admin",
    scope: "admin",
    method: "POST",
    path: "/campaigns/:id/approve",
    mcp: false,
    destructive: true,
    description: "Human approval of a campaign submitted through the API. Sends immediately, or at its scheduled time.",
    input: { properties: { id: { type: "string", description: "Campaign id." } }, required: ["id"] },
    handler: async (input, ctx) => {
      const started = await approveCampaign(String(input.id), ctx.origin);
      const progress = started.status === "sending" ? await processQueue(ctx.origin, 20_000) : null;
      return { campaign: campaignOut(await getCampaign(input.id), ctx.origin), progress };
    },
  },
  {
    name: "process_queue",
    title: "Drain the send queue",
    group: "Admin",
    scope: "send",
    method: "POST",
    path: "/queue/process",
    mcp: false,
    description: "Sends queued emails for up to ~40 seconds and starts due scheduled campaigns. The cron endpoint and the dashboard call this; API clients normally never need to.",
    input: { properties: {} },
    handler: async (_input, ctx) => processQueue(ctx.origin, 40_000),
  },
  {
    name: "get_settings",
    title: "Get email settings",
    group: "Admin",
    scope: "admin",
    method: "GET",
    path: "/settings",
    mcp: false,
    description: "Sender identity, footer address and approval policy.",
    input: { properties: {} },
    handler: async () => ({ settings: await getEmailSettings(), provider: emailProviderStatus() }),
  },
  {
    name: "update_settings",
    title: "Update email settings",
    group: "Admin",
    scope: "admin",
    method: "PATCH",
    path: "/settings",
    mcp: false,
    description: "Updates sender identity, footer address, approval policy and the test-recipient allowlist.",
    input: {
      properties: {
        fromName: { type: "string", description: "Sender display name." },
        fromEmail: { type: "string", description: "Sender address on a verified domain." },
        replyTo: { type: "string", description: "Reply-to address." },
        brandName: { type: "string", description: "Brand name used in the footer." },
        postalAddress: { type: "string", description: "Physical mailing address shown in the footer." },
        requireApprovalForApiSends: { type: "boolean", description: "Hold API-initiated sends for human approval." },
        testRecipients: { type: "array", items: { type: "string" }, description: "Addresses API keys may send tests to." },
      },
    },
    handler: async (input) => {
      const patch: Record<string, unknown> = {};
      for (const k of ["fromName", "brandName", "postalAddress"] as const) {
        if (input[k] !== undefined) patch[k] = String(input[k]).slice(0, 300);
      }
      for (const k of ["fromEmail", "replyTo"] as const) {
        if (input[k] === undefined) continue;
        const v = String(input[k]).trim();
        if (v && !isValidEmail(v)) throw badRequest(`${k} is not a valid email address.`);
        patch[k] = v;
      }
      if (input.requireApprovalForApiSends !== undefined) {
        patch.requireApprovalForApiSends = Boolean(input.requireApprovalForApiSends);
      }
      if (Array.isArray(input.testRecipients)) {
        patch.testRecipients = input.testRecipients.map((e: unknown) => normalizeEmail(String(e))).filter(isValidEmail).slice(0, 20);
      }
      return { settings: await saveEmailSettings(patch) };
    },
  },
  {
    name: "list_api_keys",
    title: "List API keys",
    group: "Admin",
    scope: "admin",
    method: "GET",
    path: "/api-keys",
    mcp: false,
    description: "API keys (prefix only — the secret is shown once at creation).",
    input: { properties: {} },
    handler: async () => {
      const keys = await prisma.emailApiKey.findMany({ orderBy: { createdAt: "desc" } });
      return {
        keys: keys.map((k) => ({
          id: k.id,
          name: k.name,
          prefix: k.prefix,
          scopes: k.scopes,
          last_used_at: iso(k.lastUsedAt),
          revoked_at: iso(k.revokedAt),
          created_at: iso(k.createdAt),
        })),
      };
    },
  },
  {
    name: "create_api_key",
    title: "Create an API key",
    group: "Admin",
    scope: "admin",
    method: "POST",
    path: "/api-keys",
    mcp: false,
    description: "Creates a bearer key for the REST API and MCP server. The secret is returned once.",
    input: {
      properties: {
        name: { type: "string", description: "Who/what uses this key, e.g. \"David's agent\"." },
        scopes: { type: "array", items: { type: "string", enum: ["read", "write", "send"] }, description: "Granted scopes." },
      },
      required: ["name"],
    },
    handler: async (input) => {
      const scopes = (Array.isArray(input.scopes) ? input.scopes : ["read"]).filter((s: unknown) =>
        ["read", "write", "send"].includes(String(s)),
      );
      if (!scopes.includes("read")) scopes.unshift("read");
      const { raw, prefix, hash } = generateKey();
      const key = await prisma.emailApiKey.create({
        data: { name: String(input.name).slice(0, 80), prefix, hash, scopes },
      });
      return { id: key.id, name: key.name, scopes: key.scopes, key: raw };
    },
  },
  {
    name: "revoke_api_key",
    title: "Revoke an API key",
    group: "Admin",
    scope: "admin",
    method: "DELETE",
    path: "/api-keys/:id",
    mcp: false,
    description: "Immediately disables a key.",
    input: { properties: { id: { type: "string", description: "Key id." } }, required: ["id"] },
    handler: async (input) => {
      await prisma.emailApiKey
        .update({ where: { id: String(input.id) }, data: { revokedAt: new Date() } })
        .catch(() => {
          throw notFound("API key");
        });
      return { revoked: true };
    },
  },
];

export function findOperation(name: string): Operation | undefined {
  return OPERATIONS.find((o) => o.name === name);
}

// ───────────────────────── dispatch ─────────────────────────

function coerce(value: unknown, prop: Prop, key: string): unknown {
  if (value === undefined || value === null) return undefined;
  switch (prop.type) {
    case "integer":
    case "number": {
      const n = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(n)) throw badRequest(`"${key}" must be a number.`);
      return prop.type === "integer" ? Math.trunc(n) : n;
    }
    case "boolean":
      if (typeof value === "boolean") return value;
      if (value === "true" || value === "1") return true;
      if (value === "false" || value === "0") return false;
      throw badRequest(`"${key}" must be true or false.`);
    case "array":
      if (Array.isArray(value)) return value;
      if (typeof value === "string") {
        if (value.trim().startsWith("[")) {
          try {
            return JSON.parse(value);
          } catch {
            throw badRequest(`"${key}" must be an array.`);
          }
        }
        return value.split(",").map((s) => s.trim()).filter(Boolean);
      }
      throw badRequest(`"${key}" must be an array.`);
    case "object":
      if (typeof value === "string") {
        try {
          return JSON.parse(value);
        } catch {
          throw badRequest(`"${key}" must be a JSON object.`);
        }
      }
      if (typeof value !== "object" || Array.isArray(value)) throw badRequest(`"${key}" must be an object.`);
      return value;
    default: {
      if (typeof value === "object") throw badRequest(`"${key}" must be a string.`);
      const s = String(value);
      if (prop.enum && s !== "" && !prop.enum.includes(s)) {
        throw badRequest(`"${key}" must be one of: ${prop.enum.join(", ")}.`);
      }
      return s;
    }
  }
}

/** Validates/coerces input against the operation schema, checks scope, runs the handler. */
export async function runOperation(op: Operation, rawInput: Record<string, unknown>, ctx: Ctx): Promise<unknown> {
  if (!ctx.actor.scopes.includes(op.scope)) {
    throw new ApiError(
      403,
      "insufficient_scope",
      op.scope === "admin"
        ? "This action is only available to a signed-in admin in the dashboard."
        : `This key lacks the "${op.scope}" scope required by ${op.name}. Its scopes: ${ctx.actor.scopes.join(", ") || "none"}.`,
    );
  }
  const input: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(op.input.properties)) {
    const v = coerce(rawInput?.[key], prop, key);
    if (v !== undefined) input[key] = v;
  }
  for (const key of op.input.required ?? []) {
    if (input[key] === undefined || input[key] === "") throw badRequest(`Missing required parameter "${key}".`);
  }
  try {
    return await op.handler(input, ctx);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e instanceof Prisma.PrismaClientValidationError) {
      throw badRequest("A filter value has the wrong type for its field.");
    }
    throw e;
  }
}

export function jsonSchemaFor(op: Operation) {
  return {
    type: "object" as const,
    properties: op.input.properties,
    required: op.input.required ?? [],
    additionalProperties: false,
  };
}
