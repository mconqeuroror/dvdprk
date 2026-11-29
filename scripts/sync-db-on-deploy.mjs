/**
 * Runs during `npm run build`. On Vercel *production* deployments it applies the Prisma
 * schema (`prisma db push`) so new tables exist before the new code goes live.
 *
 * - Preview and local builds are skipped, so a feature branch can never alter the database.
 * - No `--accept-data-loss`: Prisma refuses any change that would drop data.
 * - Never fails the build: if the push cannot run, the deploy continues and the schema can
 *   be applied by hand with `npm run db:push`.
 */
import { execSync } from "node:child_process";

if (process.env.VERCEL_ENV !== "production") {
  console.log("[db-sync] skipped (not a production deployment)");
} else if (!process.env.DATABASE_URL) {
  console.log("[db-sync] skipped (DATABASE_URL is not set)");
} else {
  try {
    execSync("npx prisma db push --skip-generate", { stdio: "inherit" });
    console.log("[db-sync] schema is in sync");
  } catch {
    console.warn("[db-sync] prisma db push failed — run `npm run db:push` manually. Continuing the build.");
  }
}
