import { createHash, randomBytes } from "node:crypto";
import { ADMIN_COOKIE, verifyAdminToken } from "@/lib/admin-token";
import { prisma } from "@/lib/prisma";

export type Scope = "read" | "write" | "send" | "admin";

export type Actor = {
  kind: "admin" | "key";
  /** Stored as `createdBy` on things this caller creates, e.g. "api:David's agent". */
  label: string;
  scopes: Scope[];
  keyId?: string;
};

export const KEY_PREFIX = "dpk_";

export function hashKey(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function generateKey(): { raw: string; prefix: string; hash: string } {
  const raw = KEY_PREFIX + randomBytes(24).toString("hex");
  return { raw, prefix: raw.slice(0, 12), hash: hashKey(raw) };
}

function cookieValue(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/**
 * Resolves the caller from `Authorization: Bearer dpk_…` (or `x-api-key`), falling back
 * to the admin session cookie. Cookie-authenticated writes must be same-origin.
 */
export async function authenticate(request: Request): Promise<Actor | null> {
  const auth = request.headers.get("authorization");
  const raw =
    (auth && /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, "").trim() : null) ??
    request.headers.get("x-api-key")?.trim() ??
    null;

  if (raw) {
    if (!raw.startsWith(KEY_PREFIX)) return null;
    const key = await prisma.emailApiKey.findUnique({ where: { hash: hashKey(raw) } });
    if (!key || key.revokedAt) return null;
    if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
      prisma.emailApiKey
        .update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
        .catch(() => null);
    }
    const scopes = key.scopes.filter((s): s is Scope => s === "read" || s === "write" || s === "send");
    return { kind: "key", label: `api:${key.name}`, scopes, keyId: key.id };
  }

  const token = cookieValue(request.headers.get("cookie"), ADMIN_COOKIE);
  if (!(await verifyAdminToken(token))) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const origin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    let sameOrigin = request.headers.get("sec-fetch-site") === "same-origin";
    if (origin && host) {
      try {
        sameOrigin = new URL(origin).host === host;
      } catch {
        sameOrigin = false;
      }
    }
    if (!sameOrigin) return null;
  }
  return { kind: "admin", label: "admin", scopes: ["read", "write", "send", "admin"] };
}

export function requestOrigin(request: Request): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (env) return env.replace(/\/$/, "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "");
  return host ? `${proto}://${host}` : new URL(request.url).origin;
}
