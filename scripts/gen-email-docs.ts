/**
 * Generates docs/email-api.md and docs/email-mcp.md from the operation registry, so the
 * reference can never drift from the code.   Run:  npm run docs:email
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { MCP_INSTRUCTIONS } from "../lib/email/mcp-instructions";
import { OPERATIONS, type Operation } from "../lib/email/operations";
import { ATTRIBUTE_OPS, SEGMENT_FIELDS } from "../lib/email/segments";
import { FONT_FILES } from "../lib/newsletter/fonts";
import { TEMPLATES } from "../lib/newsletter/templates";
import { BACKGROUND_PRESETS } from "../lib/newsletter/types";

const BASE = "https://www.davidperk.com";
const GROUPS = ["Account", "Contacts", "Segments", "Designs", "Campaigns", "Analytics", "Admin"] as const;

function paramTable(op: Operation): string {
  const props = Object.entries(op.input.properties);
  if (!props.length) return "_No parameters._\n";
  const pathParams = (op.path.match(/:(\w+)/g) ?? []).map((p) => p.slice(1));
  const inQuery = op.method === "GET" || op.method === "DELETE";
  const rows = props.map(([name, p]) => {
    const where = pathParams.includes(name) ? "path" : inQuery ? "query" : "body";
    const type = p.type === "array" ? `${(p.items?.type as string) ?? "any"}[]` : p.type;
    const extra = [
      p.enum ? `One of: ${p.enum.map((e) => `\`${e}\``).join(", ")}.` : "",
      p.default !== undefined ? `Default \`${JSON.stringify(p.default)}\`.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const req = (op.input.required ?? []).includes(name) ? "**yes**" : "no";
    return `| \`${name}\` | ${type} | ${where} | ${req} | ${p.description.replace(/\|/g, "\\|")} ${extra} |`;
  });
  return `| Parameter | Type | In | Required | Description |\n|---|---|---|---|---|\n${rows.join("\n")}\n`;
}

function curl(op: Operation): string {
  const input = (op.example?.input ?? {}) as Record<string, unknown>;
  const pathParams = (op.path.match(/:(\w+)/g) ?? []).map((p) => p.slice(1));
  let path = op.path;
  for (const p of pathParams) path = path.replace(`:${p}`, String(input[p] ?? p.toUpperCase()));
  const rest = Object.fromEntries(Object.entries(input).filter(([k]) => !pathParams.includes(k)));
  const lines = [`curl -X ${op.method} "${BASE}/api/v1${path}${
    (op.method === "GET" || op.method === "DELETE") && Object.keys(rest).length
      ? "?" + new URLSearchParams(Object.entries(rest).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)])).toString()
      : ""
  }" \\`, `  -H "Authorization: Bearer $DP_EMAIL_KEY"`];
  if (op.method !== "GET" && op.method !== "DELETE") {
    lines[lines.length - 1] += " \\";
    lines.push(`  -H "Content-Type: application/json" \\`, `  -d '${JSON.stringify(rest, null, 2).replace(/'/g, "'\\''")}'`);
  }
  return "```bash\n" + lines.join("\n") + "\n```\n";
}

function opSection(op: Operation, mcp: boolean): string {
  const flags = [
    `scope \`${op.scope}\``,
    op.destructive ? "⚠️ irreversible / outward-facing" : "",
    !mcp && op.mcp === false ? "dashboard / REST only (not an MCP tool)" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const head = mcp ? `### \`${op.name}\`` : `### ${op.title}\n\n\`${op.method} /api/v1${op.path}\` — operation \`${op.name}\``;
  const example = mcp
    ? op.example
      ? `Example arguments:\n\n\`\`\`json\n${JSON.stringify(op.example.input, null, 2)}\n\`\`\`\n${op.example.note ? `\n${op.example.note}\n` : ""}`
      : ""
    : curl(op);
  return `${head}\n\n${mcp ? `**${op.title}** · ` : ""}${flags}\n\n${op.description}\n\n${paramTable(op)}\n${example}`;
}

const segmentReference = `## Segment rules reference

A segment is a JSON filter evaluated live against the contact list.

\`\`\`json
{
  "match": "all",
  "rules": [
    { "field": "tags", "op": "has", "value": "course" },
    { "field": "last_clicked_at", "op": "within_days", "value": 30 },
    { "match": "any", "rules": [
      { "field": "attr.country", "op": "eq", "value": "SK" },
      { "field": "attr.country", "op": "eq", "value": "CZ" }
    ] }
  ]
}
\`\`\`

- \`match\`: \`all\` (AND) or \`any\` (OR). Groups nest up to 4 levels, max 50 rules per group.
- String comparisons are case-insensitive. Dates are ISO 8601. \`within_days: 30\` means "in the last 30 days"; \`not_within_days\` also matches contacts where the date is empty.
- Whatever the rules say, **campaigns are only delivered to contacts whose status is \`subscribed\`** — \`sendable\` in responses is that number.
- An unknown field or operator returns \`400 invalid_request\` naming the valid options.

| Field | Type | Operators | Meaning |
|---|---|---|---|
${Object.entries(SEGMENT_FIELDS)
  .map(([f, d]) => `| \`${f}\` | ${d.kind} | ${d.ops.map((o) => `\`${o}\``).join(" ")} | ${d.description} |`)
  .join("\n")}
| \`attr.<key>\` | attribute | ${ATTRIBUTE_OPS.map((o) => `\`${o}\``).join(" ")} | Any custom attribute stored on contacts, e.g. \`attr.country\`. \`gt\`/\`lt\` compare numerically. |

Ready-made audiences:

| Goal | Rules |
|---|---|
| Engaged readers | \`{"match":"any","rules":[{"field":"last_clicked_at","op":"within_days","value":30},{"field":"last_opened_at","op":"within_days","value":14}]}\` |
| Lapsing (re-engagement) | \`{"match":"all","rules":[{"field":"sent_count","op":"gte","value":4},{"field":"last_opened_at","op":"not_within_days","value":60}]}\` |
| New this week | \`{"match":"all","rules":[{"field":"created_at","op":"within_days","value":7}]}\` |
| Non-openers of a campaign | \`{"match":"all","rules":[{"field":"campaign","op":"not_opened","value":"CAMPAIGN_ID"}]}\` |
| Clicked but not clients | \`{"match":"all","rules":[{"field":"click_count","op":"gte","value":1},{"field":"tags","op":"has_not","value":"mentorship"}]}\` |
`;

const designReference = `## Design document reference

A newsletter is a **design document**: a 600px-wide artboard with absolutely positioned elements. The server renders it to images (2× resolution), slices it so each linked element is its own clickable image, and derives a 375px mobile version automatically.

Most of the time you do not write this by hand — use \`create_design\` with a \`template\` and \`content\`, then patch individual elements with \`update_design\`. Write a full \`doc\` only for layouts no template covers.

\`\`\`json
{
  "v": 1,
  "height": 900,
  "mobileHeight": null,
  "outer": "#010409",
  "background": { "kind": "preset", "preset": "aurora", "base": "#010409", "accent": "#6243ff" },
  "format": "jpeg",
  "elements": [
    { "id": "h1", "type": "text", "name": "Headline", "x": 40, "y": 120, "w": 520, "h": 60,
      "text": "Gold breaks out", "font": "Syne", "weight": 800, "size": 46, "color": "#ffffff",
      "align": "center", "lineHeight": 1.12, "letterSpacing": -0.5 },
    { "id": "cta", "type": "button", "name": "CTA", "x": 180, "y": 760, "w": 240, "h": 54,
      "label": "Watch the breakdown", "font": "DM Sans", "weight": 700, "size": 16, "color": "#ffffff",
      "fill": "#6243ff", "radius": 999, "shadow": "#6243ff", "shadowBlur": 28,
      "link": "https://www.davidperk.com/basic-course" }
  ]
}
\`\`\`

### Document

| Key | Type | Notes |
|---|---|---|
| \`height\` | integer | Desktop artboard height in px (100–6000). Width is always 600. |
| \`mobileHeight\` | integer \\| null | \`null\` = automatic (recommended). |
| \`outer\` | colour | Email body colour around the artboard. |
| \`background\` | object | See Backgrounds. |
| \`format\` | \`jpeg\` \\| \`png\` | JPEG (default) is much smaller. |
| \`elements\` | array | Drawn in order — later elements are on top. Max 300. |

Colours are \`#rgb\`, \`#rrggbb\`, \`#rrggbbaa\`, \`rgb()\`, \`rgba()\` or \`transparent\`. Input is normalised, never rejected: unknown element types are dropped, numbers are clamped, non-http(s) links and image sources are removed. Read the returned \`doc\` to see what was kept.

### Backgrounds

| \`kind\` | Keys | Result |
|---|---|---|
| \`preset\` | \`preset\`, \`base\`, \`accent\` | On-brand procedural background. Presets: ${BACKGROUND_PRESETS.map((p) => `\`${p}\``).join(", ")}. \`candles\` draws a faint candlestick chart; \`paper\` is the light one (use dark text). |
| \`solid\` | \`color\` | Flat colour. |
| \`linear\` | \`angle\`, \`from\`, \`to\` | Linear gradient (180 = top → bottom). |
| \`image\` | \`src\`, \`base\` | Cover image over a fallback colour. |

### Elements — common keys

| Key | Type | Notes |
|---|---|---|
| \`id\` | string | Stable id (letters, digits, \`-\`, \`_\`). Generated when missing. Use it to patch the element later. |
| \`type\` | string | \`text\`, \`button\`, \`image\`, \`rect\`, \`ellipse\`, \`line\`. |
| \`name\` | string | Layer name shown in the composer. |
| \`x\`, \`y\`, \`w\`, \`h\` | number | Position and size in px on the 600-wide artboard. |
| \`opacity\` | 0–1 | Optional. |
| \`hidden\` | boolean | Not rendered. |
| \`link\` | URL | Makes the element a clickable slice. \`https://\`, \`mailto:\` or \`tel:\`. |
| \`alt\` | string | Alt text for images-off / screen readers (defaults to the element's text). |
| \`m\` | object | Mobile overrides: any of \`x\`, \`y\`, \`w\`, \`h\`, \`size\`, \`hidden\` in 375-wide mobile px. Omit to use the automatic layout. |

### Elements — by type

| Type | Keys |
|---|---|
| \`text\` | \`text\` (use \`\\n\` for line breaks), \`font\`, \`weight\`, \`size\`, \`color\`, \`align\` (\`left\`/\`center\`/\`right\`), \`lineHeight\` (multiplier), \`letterSpacing\` (px), \`upper\` (boolean), \`autoHeight\` (default true — height follows the wrapped text, \`h\` is ignored). |
| \`button\` | \`label\`, \`font\`, \`weight\`, \`size\`, \`color\` (text), \`fill\`, \`fill2\` + \`angle\` (gradient), \`radius\`, \`stroke\`, \`strokeWidth\`, \`shadow\` + \`shadowBlur\` (glow), \`upper\`, \`letterSpacing\`. Always give it a \`link\`. |
| \`image\` | \`src\` (https URL or site path such as \`/logo-nav.svg\`), \`fit\` (\`cover\` crops, \`contain\` letterboxes), \`radius\`. |
| \`rect\` | \`fill\`, \`fill2\` + \`angle\`, \`radius\`, \`stroke\`, \`strokeWidth\`, \`shadow\` + \`shadowBlur\`. Use for cards and panels. |
| \`ellipse\` | Same as \`rect\` without \`radius\`. |
| \`line\` | \`color\`; \`h\` is the thickness. |

### Fonts

${Array.from(new Set(FONT_FILES.map((f) => f.family)))
  .map((fam) => `- **${fam}** — weights ${FONT_FILES.filter((f) => f.family === fam).map((f) => f.weight).join(", ")}`)
  .join("\n")}

Brand usage: **Syne 800** for headlines, **DM Sans** for body and buttons. Latin and Latin-Extended (Slovak/Czech diacritics) are supported; emoji are not — do not put emoji in design text (they are fine in subject lines).

### Layout guidance

- Keep text and buttons inside the safe area: x from 24 to 576 (templates use 40–560).
- Put the main message and, ideally, the first button in the top ~560px (above the fold).
- Body text 15–18px, headlines 34–48px, buttons at least 48px tall.
- Mobile is automatic: geometry scales by 0.625, text stays legible (body never below 14px), and anything below a text block is pushed down when it re-wraps taller. Cards behind text stretch with it.
- Check the result: every create/update returns \`preview.desktop_image_url\` and \`preview.mobile_image_url\`. Look at both.

### Templates

${TEMPLATES.map(
  (t) =>
    `**\`${t.id}\` — ${t.name}.** ${t.description}  \nSections, in order: ${t.sections.map((s) => `\`${s}\``).join(" → ")}.`,
).join("\n\n")}

Template \`content\` keys (all optional — a section with no content is skipped):

| Key | Type | Used by section |
|---|---|---|
| \`eyebrow\` | string | Small upper-case label above the headline. |
| \`headline\` | string | Main headline. Auto-sizes down when long; aim for ≤ 50 characters. |
| \`subheadline\` | string | One supporting sentence. |
| \`body\` | string | Paragraphs separated by a blank line (\`\\n\\n\`). |
| \`image_url\`, \`image_alt\` | string | Hero image (cropped to 520×300). Use \`upload_image\` for your own files. |
| \`stats\` | \`{value,label}[]\` (≤3) | Stat cards. |
| \`bullets\` | string[] (≤6) | Bulleted card. |
| \`quote\`, \`quote_author\` | string | Pull quote. |
| \`cta_label\`, \`cta_url\` | string | Primary button. |
| \`secondary_label\`, \`secondary_url\` | string | Text link under the button. |
| \`footer_note\` | string | Sign-off line inside the image. |
| \`accent\` | \`#rrggbb\` | Overrides the brand purple. |
| \`logo\` | boolean | Show the DP logo (default true). |

The unsubscribe link, "view in browser" link and postal address are added to every email as real text under the image — never design them into the artboard.
`;

const conventions = `## Conventions

**Authentication.** Every request carries an API key: \`Authorization: Bearer dpk_…\` (or \`x-api-key: dpk_…\`). Keys are created in the dashboard under **Email → API & MCP**; the secret is shown once. Never put a key in a URL.

**Scopes.**

| Scope | Allows |
|---|---|
| \`read\` | Read contacts, segments, designs, campaigns, statistics, events. |
| \`write\` | Create/update/delete contacts, segments, designs and draft campaigns; upload images. |
| \`send\` | Send test emails; submit, schedule and cancel campaigns. |
| \`admin\` | Dashboard session only — approve campaigns, settings, API keys. Never granted to keys. |

**Requests.** JSON bodies (\`Content-Type: application/json\`). \`GET\`/\`DELETE\` take query parameters; arrays may be comma-separated and objects JSON-encoded.

**Responses.** JSON, snake_case, timestamps in ISO 8601 UTC.

**Errors.** Non-2xx responses look like:

\`\`\`json
{ "error": { "code": "not_ready", "message": "Subject is empty. No design attached.", "details": { "problems": ["Subject is empty.", "No design attached."] } } }
\`\`\`

| HTTP | \`code\` | Meaning |
|---|---|---|
| 400 | \`invalid_request\`, \`invalid_json\` | A parameter is missing or malformed. The message says which and lists valid values. |
| 401 | \`unauthorized\` | Missing, wrong or revoked key. |
| 403 | \`insufficient_scope\` | Key lacks the scope the operation needs. |
| 403 | \`consent_required\` | Tried to re-subscribe someone who opted out. |
| 403 | \`recipient_not_allowed\` | Test address is not on the allowlist. |
| 404 | \`not_found\` | No such contact / segment / design / campaign. |
| 409 | \`not_ready\` | Campaign cannot be sent yet; \`details.problems\` lists why. |
| 409 | \`empty_audience\` | No subscribed contact matches the audience. |
| 409 | \`audience_mismatch\` | \`expected_recipients\` differs from the real audience by more than 10%. |
| 409 | \`invalid_state\` | Action not valid for the campaign's status (e.g. editing a sent campaign). |
| 409 | \`in_use\` | Segment is targeted by a pending/scheduled/sending campaign. |
| 500 | \`internal_error\` | Unexpected failure — safe to retry reads. |

**Pagination.** List endpoints take \`limit\` and \`cursor\` and return \`next_cursor\` (\`null\` on the last page). Pass it back unchanged with the same filters.

**Campaign lifecycle.**

\`\`\`
draft ──send_campaign──▶ pending_approval ──(human approves in dashboard)──▶ scheduled ──(time reached)──▶ sending ──▶ sent
  ▲                            │                                                │                           │
  └────── cancel_campaign ─────┴────────────────────────────────────────────────┘                    cancel → canceled
\`\`\`

With "require approval for API sends" switched off in Settings, \`send_campaign\` goes straight to \`scheduled\`/\`sending\`. The design is rendered and frozen at submission: editing the design afterwards does not change an approved or sent campaign.

**Merge tags** (subject and preheader only — the newsletter body is an image): \`{{first_name}}\`, \`{{first_name|there}}\` (fallback when the name is unknown), \`{{name}}\`, \`{{email}}\`.

**Metrics.** Opens are counted by a tracking pixel and are inflated by Apple Mail Privacy Protection; clicks are reliable (a click also counts as an open). Rates are computed against emails sent. \`click_to_open_rate\` = unique clicks ÷ unique opens.

**Compliance built in.** Every email gets an unsubscribe link, RFC 8058 one-click \`List-Unsubscribe\` headers and the postal address from Settings. Unsubscribed, bounced and complained contacts are never emailed and cannot be re-subscribed through the API.
`;

function restDoc(): string {
  const toc = GROUPS.map((g) => `- [${g}](#${g.toLowerCase()})`).join("\n");
  const sections = GROUPS.map((g) => {
    const ops = OPERATIONS.filter((o) => o.group === g);
    const intro = g === "Admin" ? "These power the dashboard. Operations with scope `admin` reject API keys.\n\n" : "";
    return `## ${g}\n\n${intro}${ops.map((o) => opSection(o, false)).join("\n---\n\n")}`;
  }).join("\n");
  return `<!-- Generated by scripts/gen-email-docs.ts — do not edit by hand. Run: npm run docs:email -->
# David Perk — Email & Newsletter REST API

Base URL: \`${BASE}/api/v1\` · Machine-readable spec: \`GET ${BASE}/api/v1/openapi.json\` · The same operations are exposed to AI agents as MCP tools — see [email-mcp.md](./email-mcp.md).

What you can do: read every contact with their tags, attributes, signup attribution and engagement; build live audience segments; create image-based newsletter designs from templates or from scratch; assemble, test, schedule and send campaigns; and pull performance analytics down to per-recipient and per-link level.

## Quick start

\`\`\`bash
export DP_EMAIL_KEY=dpk_your_key

# 1. Who am I, and is sending configured?
curl -s ${BASE}/api/v1/account -H "Authorization: Bearer $DP_EMAIL_KEY"

# 2. Create a newsletter from a template
curl -s -X POST ${BASE}/api/v1/designs -H "Authorization: Bearer $DP_EMAIL_KEY" -H "Content-Type: application/json" \\
  -d '{"name":"Recap wk 48","template":"market-recap","content":{"headline":"Gold breaks out","cta_label":"Watch","cta_url":"https://www.davidperk.com/basic-course"}}'

# 3. Wrap it in a campaign for a segment, then submit it
curl -s -X POST ${BASE}/api/v1/campaigns -H "Authorization: Bearer $DP_EMAIL_KEY" -H "Content-Type: application/json" \\
  -d '{"name":"Recap wk 48","subject":"{{first_name|Trader}}, gold just did the thing","preheader":"Three trades and next week levels","design_id":"DESIGN_ID","segment_id":"SEGMENT_ID"}'
curl -s -X POST ${BASE}/api/v1/campaigns/CAMPAIGN_ID/send -H "Authorization: Bearer $DP_EMAIL_KEY" -H "Content-Type: application/json" \\
  -d '{"expected_recipients":1840}'
\`\`\`

## Contents

- [Conventions](#conventions)
${toc}
- [Segment rules reference](#segment-rules-reference)
- [Design document reference](#design-document-reference)
- [Public endpoints](#public-endpoints)
- [Deployment checklist](#deployment-checklist)

${conventions}
${sections}
${segmentReference}
${designReference}
## Public endpoints

Not part of the keyed API — used by the website and by mail clients.

| Endpoint | Purpose |
|---|---|
| \`POST /api/subscribe\` | Newsletter signup. JSON or form: \`email\` (required), \`name\`, \`tag\`, \`utm_source\`, \`utm_medium\`, \`utm_campaign\`, and a hidden honeypot field \`company\` that must stay empty. Returns \`{"ok":true}\`. Throttled per IP. |
| \`GET /unsubscribe/{token}\` | Preference page with unsubscribe / resubscribe. |
| \`POST /api/e/u/{token}\` | One-click unsubscribe target for mail clients. |
| \`GET /api/e/o/{sendId}\` | Open pixel. |
| \`GET /api/e/c/{sendId}/{linkIndex}\` | Click redirect (destinations come from the campaign's frozen link list — not an open redirect). |
| \`GET /n/{campaignId}\` | "View in browser" version of a sent campaign. |
| \`POST /api/webhooks/resend\` | Delivery / bounce / complaint webhooks from Resend (signature-verified). |
| \`GET /api/cron/email\` | Starts due scheduled campaigns and drains the send queue. Requires \`Authorization: Bearer $CRON_SECRET\`. |

## Deployment checklist

1. \`npm run db:push\` — creates the email tables.
2. Environment variables: \`RESEND_API_KEY\`, \`EMAIL_FROM\` (address on a domain verified in Resend), \`NEXT_PUBLIC_SITE_URL\`, \`ADMIN_SESSION_SECRET\`, \`CRON_SECRET\`, optionally \`RESEND_WEBHOOK_SECRET\` and \`BLOB_READ_WRITE_TOKEN\` (without it, images are stored in Postgres).
3. Dashboard → **Email → Settings**: sender name/address, postal address, approval policy.
4. Resend → Webhooks: add \`${BASE}/api/webhooks/resend\` for \`email.delivered\`, \`email.bounced\`, \`email.complained\`.
5. Schedule \`GET /api/cron/email\` every 1–5 minutes (Vercel Cron on a Pro plan, or any external scheduler). Without it, scheduled campaigns do not start on their own and large sends only progress while the dashboard is open on the campaign.
6. Dashboard → **Email → API & MCP**: create a key for the agent.
`;
}

function mcpDoc(): string {
  const tools = OPERATIONS.filter((o) => o.mcp !== false);
  const sections = GROUPS.filter((g) => g !== "Admin")
    .map((g) => `## ${g} tools\n\n${tools.filter((o) => o.group === g).map((o) => opSection(o, true)).join("\n---\n\n")}`)
    .join("\n");
  return `<!-- Generated by scripts/gen-email-docs.ts — do not edit by hand. Run: npm run docs:email -->
# David Perk — Email MCP Server

An MCP (Model Context Protocol) server that lets an AI agent run email marketing for davidperk.com: study the list, build segments, design image newsletters, assemble campaigns, submit them for sending and learn from the results.

| | |
|---|---|
| Endpoint | \`${BASE}/api/mcp\` |
| Transport | Streamable HTTP (stateless — plain JSON responses, no SSE stream, no session id) |
| Auth | \`Authorization: Bearer dpk_…\` header on every request |
| Protocol versions | 2025-06-18, 2025-03-26, 2024-11-05 |
| Capabilities | \`tools\` (${tools.length} tools). No resources or prompts. |

The tools are the same operations as the [REST API](./email-api.md); anything not listed here (approving campaigns, settings, API keys) is deliberately reserved for a human in the dashboard.

## Connect

1. In the site admin open **Email → API & MCP**, create a key (scopes \`read\`, \`write\`, \`send\`) and copy it.
2. Point the agent at the server.

**Claude Code**

\`\`\`bash
claude mcp add --transport http davidperk-email ${BASE}/api/mcp --header "Authorization: Bearer dpk_your_key"
\`\`\`

**Any client that reads an \`mcpServers\` config** (Claude Desktop, Cursor, custom agents):

\`\`\`json
{
  "mcpServers": {
    "davidperk-email": {
      "type": "http",
      "url": "${BASE}/api/mcp",
      "headers": { "Authorization": "Bearer dpk_your_key" }
    }
  }
}
\`\`\`

Clients that only speak stdio can bridge with \`npx mcp-remote ${BASE}/api/mcp --header "Authorization: Bearer dpk_your_key"\`.

**Raw protocol check**

\`\`\`bash
curl -s ${BASE}/api/mcp -H "Authorization: Bearer $DP_EMAIL_KEY" -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
\`\`\`

## Safety model

- **Approval gate (on by default).** When the agent calls \`send_campaign\`, the campaign becomes \`pending_approval\`; nothing is delivered until David presses **Approve & send** in the dashboard. Switch this off in **Email → Settings** only once you trust the agent's judgment.
- **Audience interlock.** \`send_campaign\` requires \`expected_recipients\`; if the real audience differs by more than 10% the call is refused, so a wrong segment cannot go out by accident.
- **Scopes.** Give a read-only key (\`read\`) to an agent that should only analyse. \`write\` lets it prepare drafts. \`send\` lets it send tests and submit campaigns.
- **Consent.** The agent cannot re-subscribe people who opted out, and campaigns only ever reach \`subscribed\` contacts.
- **Test allowlist.** Optionally restrict which addresses the agent may send test emails to (Settings).
- **Revocation.** Revoke a key in the dashboard and it stops working immediately.
- Tools that change or send data are annotated (\`readOnlyHint\`, \`destructiveHint\`) so clients can ask for confirmation.

## How the agent is expected to work

The server sends these instructions to the agent when it connects:

> ${MCP_INSTRUCTIONS.replace(/\n/g, "\n> ")}

### Example session

1. \`get_account\` → sending is ready, approval required, 1,840 subscribed.
2. \`get_overview {"days":60}\` → last four campaigns; the recap format gets 6% click rate, promos 2%.
3. \`get_segment_fields\` → tags \`course\`, \`mentorship\`, \`webinar-nov\`; attribute \`country\`.
4. \`preview_segment\` with "clicked in last 30 days AND not tagged mentorship" → 412 sendable; sample looks right → \`create_segment\`.
5. \`create_design {"template":"market-recap","content":{…}}\` → inspect \`preview.desktop_image_url\` and \`preview.mobile_image_url\`; headline wraps awkwardly → \`update_design\` patching that element's text.
6. \`create_campaign\` with subject, preheader, design, segment and notes for David.
7. \`get_campaign\` → \`problems: []\`, \`audience.sendable_now: 412\`.
8. \`send_campaign {"expected_recipients":412,"scheduled_at":"2026-12-06T08:30:00+01:00"}\` → \`pending_approval\`; the agent tells David and links \`admin_url\`.
9. Two days later: \`get_campaign\` for results, \`list_campaign_recipients {"engagement":"not_opened"}\` to plan a follow-up.

## Results and errors

A successful \`tools/call\` returns the JSON result both as \`structuredContent\` and as text. A failed one returns \`isError: true\` with \`{"error":{"code","message","details"}}\` — the codes are the same as the REST API (see [Conventions](./email-api.md#conventions)); messages are written to be acted on (they name the valid values or the next step).

${sections}
${segmentReference}
${designReference}`;
}

mkdirSync("docs", { recursive: true });
writeFileSync("docs/email-api.md", restDoc());
writeFileSync("docs/email-mcp.md", mcpDoc());
console.log(`Wrote docs/email-api.md and docs/email-mcp.md (${OPERATIONS.length} operations).`);
