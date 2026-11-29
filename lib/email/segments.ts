/**
 * Segment DSL → Prisma filter.
 *
 *   { "match": "all", "rules": [
 *       { "field": "tags", "op": "has", "value": "course" },
 *       { "field": "last_opened_at", "op": "within_days", "value": 30 },
 *       { "match": "any", "rules": [ … nested group … ] } ] }
 */
import { Prisma } from "@prisma/client";
import { badRequest } from "./errors";

export type Rule = { field: string; op: string; value?: unknown };
export type RuleGroup = { match: "all" | "any"; rules: (Rule | RuleGroup)[] };

const STRING_OPS = ["eq", "neq", "contains", "not_contains", "starts_with", "ends_with", "in", "not_in", "is_set", "is_not_set"];
const DATE_OPS = ["before", "after", "within_days", "not_within_days", "is_set", "is_not_set"];
const NUMBER_OPS = ["eq", "neq", "gt", "gte", "lt", "lte"];

type FieldDef = { column: string; kind: "string" | "date" | "number" | "tags" | "campaign"; ops: string[]; description: string };

export const SEGMENT_FIELDS: Record<string, FieldDef> = {
  email: { column: "email", kind: "string", ops: STRING_OPS, description: "Email address (lower-case). Use ends_with '@gmail.com' for domain filters." },
  name: { column: "name", kind: "string", ops: STRING_OPS, description: "Contact name." },
  status: { column: "status", kind: "string", ops: ["eq", "neq", "in", "not_in"], description: "subscribed | unsubscribed | bounced | complained. Campaigns only ever go to subscribed contacts regardless of this rule." },
  source: { column: "source", kind: "string", ops: STRING_OPS, description: "Where the contact came from: site-form, import, api, admin, or a custom value." },
  utm_source: { column: "utmSource", kind: "string", ops: STRING_OPS, description: "utm_source captured at signup." },
  utm_medium: { column: "utmMedium", kind: "string", ops: STRING_OPS, description: "utm_medium captured at signup." },
  utm_campaign: { column: "utmCampaign", kind: "string", ops: STRING_OPS, description: "utm_campaign captured at signup." },
  tags: { column: "tags", kind: "tags", ops: ["has", "has_not", "has_any", "has_all", "is_empty", "is_not_empty"], description: "Contact tags. has/has_not take one tag; has_any/has_all take an array." },
  created_at: { column: "createdAt", kind: "date", ops: DATE_OPS, description: "When the contact was first created." },
  subscribed_at: { column: "subscribedAt", kind: "date", ops: DATE_OPS, description: "When the contact (re)subscribed." },
  last_sent_at: { column: "lastSentAt", kind: "date", ops: DATE_OPS, description: "Last time any campaign was sent to the contact." },
  last_opened_at: { column: "lastOpenedAt", kind: "date", ops: DATE_OPS, description: "Last recorded open." },
  last_clicked_at: { column: "lastClickedAt", kind: "date", ops: DATE_OPS, description: "Last recorded click." },
  sent_count: { column: "sentCount", kind: "number", ops: NUMBER_OPS, description: "Total campaigns sent to the contact." },
  open_count: { column: "openCount", kind: "number", ops: NUMBER_OPS, description: "Total opens recorded." },
  click_count: { column: "clickCount", kind: "number", ops: NUMBER_OPS, description: "Total clicks recorded." },
  campaign: { column: "", kind: "campaign", ops: ["received", "not_received", "opened", "not_opened", "clicked", "not_clicked"], description: "Engagement with one campaign; value is the campaign id." },
};

export const ATTRIBUTE_OPS = ["eq", "neq", "contains", "gt", "gte", "lt", "lte", "is_set", "is_not_set"];

type Where = Prisma.EmailContactWhereInput;

function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 86_400_000);
}

function ruleToWhere(rule: Rule): Where {
  const { field, op, value } = rule;
  if (typeof field !== "string" || typeof op !== "string") {
    throw badRequest("Each rule needs string `field` and `op`.");
  }

  if (field.startsWith("attr.")) {
    const key = field.slice(5);
    if (!/^[\w .-]{1,60}$/.test(key)) throw badRequest(`Invalid attribute key in "${field}".`);
    if (!ATTRIBUTE_OPS.includes(op)) throw badRequest(`Operator "${op}" is not valid for attributes. Use: ${ATTRIBUTE_OPS.join(", ")}.`);
    const path = [key];
    const json = value as Prisma.InputJsonValue;
    switch (op) {
      case "eq":
        return { attributes: { path, equals: json } };
      case "neq":
        return { NOT: { attributes: { path, equals: json } } };
      case "contains":
        return { attributes: { path, string_contains: String(value) } };
      case "gt":
      case "gte":
      case "lt":
      case "lte":
        return { attributes: { path, [op]: Number(value) } as Prisma.JsonFilter<"EmailContact"> };
      case "is_set":
        return { NOT: { attributes: { path, equals: Prisma.AnyNull } } };
      default:
        return { attributes: { path, equals: Prisma.AnyNull } };
    }
  }

  const def = SEGMENT_FIELDS[field];
  if (!def) {
    throw badRequest(`Unknown segment field "${field}". Valid: ${Object.keys(SEGMENT_FIELDS).join(", ")}, attr.<key>.`);
  }
  if (!def.ops.includes(op)) {
    throw badRequest(`Operator "${op}" is not valid for "${field}". Use: ${def.ops.join(", ")}.`);
  }
  const col = def.column;

  if (def.kind === "string") {
    const s = String(value ?? "");
    const list = Array.isArray(value) ? value.map(String) : [s];
    const ci = { mode: "insensitive" as const };
    switch (op) {
      case "eq": return { [col]: { equals: s, ...ci } };
      case "neq": return { NOT: { [col]: { equals: s, ...ci } } };
      case "contains": return { [col]: { contains: s, ...ci } };
      case "not_contains": return { NOT: { [col]: { contains: s, ...ci } } };
      case "starts_with": return { [col]: { startsWith: s, ...ci } };
      case "ends_with": return { [col]: { endsWith: s, ...ci } };
      case "in": return { [col]: { in: list } };
      case "not_in": return { NOT: { [col]: { in: list } } };
      case "is_set": return { AND: [{ NOT: { [col]: null } }, { NOT: { [col]: "" } }] };
      default: return { OR: [{ [col]: null }, { [col]: "" }] };
    }
  }

  if (def.kind === "number") {
    const n = Number(value);
    if (!Number.isFinite(n)) throw badRequest(`"${field}" needs a numeric value.`);
    if (op === "eq") return { [col]: n };
    if (op === "neq") return { NOT: { [col]: n } };
    return { [col]: { [op]: n } };
  }

  if (def.kind === "date") {
    if (op === "is_set") return { NOT: { [col]: null } };
    if (op === "is_not_set") return { [col]: null };
    if (op === "within_days" || op === "not_within_days") {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) throw badRequest(`"${field} ${op}" needs a number of days.`);
      return op === "within_days"
        ? { [col]: { gte: daysAgo(n) } }
        : { OR: [{ [col]: null }, { [col]: { lt: daysAgo(n) } }] };
    }
    const d = new Date(String(value));
    if (Number.isNaN(d.getTime())) throw badRequest(`"${field} ${op}" needs an ISO date.`);
    return op === "before" ? { [col]: { lt: d } } : { [col]: { gt: d } };
  }

  if (def.kind === "tags") {
    const list = (Array.isArray(value) ? value : [value]).filter((v) => v !== undefined && v !== null).map(String);
    switch (op) {
      case "has": return { tags: { has: list[0] ?? "" } };
      case "has_not": return { NOT: { tags: { has: list[0] ?? "" } } };
      case "has_any": return { tags: { hasSome: list } };
      case "has_all": return { tags: { hasEvery: list } };
      case "is_empty": return { tags: { isEmpty: true } };
      default: return { tags: { isEmpty: false } };
    }
  }

  // campaign engagement
  const campaignId = String(value ?? "");
  if (!campaignId) throw badRequest(`"campaign ${op}" needs a campaign id as value.`);
  switch (op) {
    case "received": return { sends: { some: { campaignId, sentAt: { not: null } } } };
    case "not_received": return { sends: { none: { campaignId, sentAt: { not: null } } } };
    case "opened": return { sends: { some: { campaignId, openedAt: { not: null } } } };
    case "not_opened": return { sends: { some: { campaignId, sentAt: { not: null }, openedAt: null } } };
    case "clicked": return { sends: { some: { campaignId, clickedAt: { not: null } } } };
    default: return { sends: { some: { campaignId, sentAt: { not: null }, clickedAt: null } } };
  }
}

function groupToWhere(group: RuleGroup, depth: number): Where {
  if (depth > 4) throw badRequest("Segment rules are nested too deeply (max 4 levels).");
  if (!group || typeof group !== "object" || !Array.isArray(group.rules)) {
    throw badRequest('Segment rules must look like { "match": "all" | "any", "rules": [...] }.');
  }
  if (group.rules.length > 50) throw badRequest("Too many rules in one group (max 50).");
  const parts = group.rules.map((r) =>
    r && typeof r === "object" && "rules" in r ? groupToWhere(r as RuleGroup, depth + 1) : ruleToWhere(r as Rule),
  );
  if (!parts.length) return {};
  return group.match === "any" ? { OR: parts } : { AND: parts };
}

/** Throws ApiError(400) with a precise message when the rules are invalid. */
export function segmentWhere(rules: unknown): Where {
  return groupToWhere(rules as RuleGroup, 0);
}

/** What campaigns actually send to: the segment AND currently subscribed. */
export function audienceWhere(rules: unknown | null): Where {
  const base: Where = { status: "subscribed" };
  return rules ? { AND: [base, segmentWhere(rules)] } : base;
}
