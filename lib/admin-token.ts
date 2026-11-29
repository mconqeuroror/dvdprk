/**
 * Signed admin session token (HMAC-SHA256, Web Crypto — works in both the Node and
 * Edge runtimes, so middleware can verify it too).
 * Format: `<expiry-epoch-seconds>.<hex signature>`.
 */
export const ADMIN_COOKIE = "dp_admin";
export const ADMIN_SESSION_SECONDS = 60 * 60 * 24 * 7;

function secret(): string {
  const explicit = process.env.ADMIN_SESSION_SECRET?.trim();
  if (explicit) return explicit;
  // Fallback keeps existing deployments working without a new env var; it is still
  // unguessable as long as the database URL / admin password are private.
  return `dp-admin-session:${process.env.DATABASE_URL ?? ""}:${process.env.ADMIN_PASSWORD ?? ""}`;
}

async function sign(payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function createAdminToken(): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ADMIN_SESSION_SECONDS;
  return `${exp}.${await sign(String(exp))}`;
}

export async function verifyAdminToken(token: string | undefined | null): Promise<boolean> {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot < 1) return false;
  const exp = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return false;
  const expected = await sign(exp);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
