/**
 * Creates an API key from the command line (the dashboard does the same under
 * Email → API & MCP).  Usage:  npx tsx scripts/create-email-api-key.ts "David's agent" read,write,send
 */
import "dotenv/config";
import { generateKey } from "../lib/email/api-auth";
import { prisma } from "../lib/prisma";

async function main() {
  const name = process.argv[2] ?? "CLI key";
  const scopes = (process.argv[3] ?? "read").split(",").filter((s) => ["read", "write", "send"].includes(s));
  const { raw, prefix, hash } = generateKey();
  await prisma.emailApiKey.create({ data: { name, prefix, hash, scopes } });
  console.log(`Created "${name}" [${scopes.join(", ")}]\n${raw}`);
}

main().finally(() => prisma.$disconnect());
