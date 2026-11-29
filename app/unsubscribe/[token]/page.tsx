import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { resubscribeByToken, unsubscribeByToken } from "@/lib/email/sending";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "Email preferences", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function UnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ done?: string }>;
}) {
  const { token } = await params;
  const { done } = await searchParams;
  const contact = await prisma.emailContact
    .findUnique({ where: { unsubToken: token }, select: { email: true, status: true } })
    .catch(() => null);

  async function unsubscribe() {
    "use server";
    await unsubscribeByToken(token, "page");
    redirect(`/unsubscribe/${token}?done=out`);
  }
  async function resubscribe() {
    "use server";
    await resubscribeByToken(token);
    redirect(`/unsubscribe/${token}?done=in`);
  }

  const button =
    "rounded-full px-6 py-3 text-sm font-semibold transition hover:opacity-90";

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-4 py-16 text-center">
      <h1 className="font-[family-name:var(--font-syne)] text-2xl font-bold text-white">Email preferences</h1>
      {!contact ? (
        <p className="mt-4 text-sm text-[var(--dp-muted)]">
          This link is no longer valid. If you keep receiving emails you don&apos;t want, reply to one and
          we&apos;ll remove you by hand.
        </p>
      ) : contact.status === "subscribed" ? (
        <>
          <p className="mt-4 text-sm text-[var(--dp-muted)]">
            {done === "in" ? "You're back on the list. " : ""}
            <span className="text-white">{contact.email}</span> is subscribed to David Perk&apos;s emails.
          </p>
          <form action={unsubscribe} className="mt-8">
            <button type="submit" className={`${button} bg-white text-black`}>
              Unsubscribe
            </button>
          </form>
        </>
      ) : (
        <>
          <p className="mt-4 text-sm text-[var(--dp-muted)]">
            <span className="text-white">{contact.email}</span> has been unsubscribed. You won&apos;t receive any
            more emails.
          </p>
          {contact.status === "unsubscribed" ? (
            <form action={resubscribe} className="mt-8">
              <button type="submit" className={`${button} border border-white/20 text-white`}>
                That was a mistake — resubscribe
              </button>
            </form>
          ) : null}
        </>
      )}
      <Link href="/" className="mt-10 text-sm text-[var(--dp-muted)] hover:text-white">
        ← davidperk.com
      </Link>
    </main>
  );
}
