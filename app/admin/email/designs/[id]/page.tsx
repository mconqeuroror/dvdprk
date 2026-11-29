import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { NewsletterEditor } from "@/components/newsletter/Editor";
import { isAdminSession } from "@/lib/admin-session";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "Newsletter composer" };
export const dynamic = "force-dynamic";

export default async function DesignEditorPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdminSession())) redirect("/admin");
  const { id } = await params;
  const design = await prisma.emailDesign.findUnique({ where: { id } });
  if (!design) notFound();
  return <NewsletterEditor id={design.id} initialName={design.name} initialDoc={design.doc} />;
}
