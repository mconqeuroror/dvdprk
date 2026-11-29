import { buildEmail } from "@/lib/newsletter/email-html";
import type { Rendered } from "@/lib/newsletter/server-render";
import { isAdminSession } from "@/lib/admin-session";
import { getEmailSettings } from "@/lib/email/settings";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "View in browser" version of a campaign. Unsent campaigns are visible to admins only. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const campaign = await prisma.emailCampaign
    .findUnique({ where: { id }, include: { design: { select: { rendered: true } } } })
    .catch(() => null);
  if (!campaign) return new Response("Not found", { status: 404 });
  const isPublic = ["sent", "sending"].includes(campaign.status);
  if (!isPublic && !(await isAdminSession())) return new Response("Not found", { status: 404 });
  const rendered = (campaign.rendered ?? campaign.design?.rendered) as Rendered | null;
  if (!rendered) return new Response("This campaign has not been rendered yet.", { status: 404 });
  const settings = await getEmailSettings();
  const origin = new URL(request.url).origin;
  const { html } = buildEmail(rendered, {
    subject: campaign.subject.replace(/\{\{[^}]*\}\}/g, "").trim() || campaign.name,
    preheader: "",
    brandName: settings.brandName,
    postalAddress: settings.postalAddress,
    href: (i) => rendered.links[i],
    unsubscribeUrl: origin,
  });
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-robots-tag": "noindex",
      "content-security-policy": "default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'",
    },
  });
}
