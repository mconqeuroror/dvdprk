import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { EmailAdmin } from "@/components/admin/EmailAdmin";
import { isAdminSession } from "@/lib/admin-session";
import { hasDatabaseUrl } from "@/lib/prisma";

export const metadata: Metadata = { title: "Email" };
export const dynamic = "force-dynamic";

export default async function AdminEmailPage() {
  if (!(await isAdminSession())) redirect("/admin");
  if (!hasDatabaseUrl()) {
    return (
      <main className="mx-auto max-w-xl px-4 py-24 text-center text-sm text-[var(--dp-muted)]">
        Email needs a database. Set <code className="text-white">DATABASE_URL</code> and run{" "}
        <code className="text-white">npm run db:push</code>.
      </main>
    );
  }
  return (
    <Suspense>
      <EmailAdmin />
    </Suspense>
  );
}
