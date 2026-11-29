import { prisma } from "@/lib/prisma";

export type EmailSettings = {
  /** Display name in the From header. */
  fromName: string;
  /** Sender address — must be on a domain verified with the email provider. */
  fromEmail: string;
  replyTo: string;
  /** Shown in the footer and used in copy ("You're receiving this because you subscribed to …"). */
  brandName: string;
  /** Physical mailing address — legally required in commercial email (CAN-SPAM / GDPR imprint). */
  postalAddress: string;
  /** When true, campaigns sent via API/MCP wait for a human to approve them in the admin. */
  requireApprovalForApiSends: boolean;
  /** Addresses API keys may send test emails to. Empty = any address. */
  testRecipients: string[];
};

export function defaultEmailSettings(): EmailSettings {
  return {
    fromName: process.env.EMAIL_FROM_NAME?.trim() || "David Perk",
    fromEmail: process.env.EMAIL_FROM?.trim() || "",
    replyTo: process.env.EMAIL_REPLY_TO?.trim() || "",
    brandName: "David Perk",
    postalAddress: "",
    requireApprovalForApiSends: true,
    testRecipients: [],
  };
}

export async function getEmailSettings(): Promise<EmailSettings> {
  const d = defaultEmailSettings();
  const row = await prisma.emailSettings.findUnique({ where: { id: "email" } });
  const p = (row?.payload ?? {}) as Partial<EmailSettings>;
  return {
    fromName: typeof p.fromName === "string" && p.fromName ? p.fromName : d.fromName,
    fromEmail: typeof p.fromEmail === "string" && p.fromEmail ? p.fromEmail : d.fromEmail,
    replyTo: typeof p.replyTo === "string" ? p.replyTo : d.replyTo,
    brandName: typeof p.brandName === "string" && p.brandName ? p.brandName : d.brandName,
    postalAddress: typeof p.postalAddress === "string" ? p.postalAddress : d.postalAddress,
    requireApprovalForApiSends:
      typeof p.requireApprovalForApiSends === "boolean"
        ? p.requireApprovalForApiSends
        : d.requireApprovalForApiSends,
    testRecipients: Array.isArray(p.testRecipients)
      ? p.testRecipients.filter((e): e is string => typeof e === "string")
      : d.testRecipients,
  };
}

export async function saveEmailSettings(patch: Partial<EmailSettings>): Promise<EmailSettings> {
  const next = { ...(await getEmailSettings()), ...patch };
  await prisma.emailSettings.upsert({
    where: { id: "email" },
    create: { id: "email", payload: next },
    update: { payload: next },
  });
  return next;
}

export function isValidEmail(v: unknown): v is string {
  return typeof v === "string" && v.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(v);
}

export function normalizeEmail(v: string): string {
  return v.trim().toLowerCase();
}
