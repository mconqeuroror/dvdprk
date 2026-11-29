import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ADMIN_COOKIE, verifyAdminToken } from "@/lib/admin-token";

export async function middleware(request: NextRequest) {
  const ok = await verifyAdminToken(request.cookies.get(ADMIN_COOKIE)?.value);
  if (!ok) {
    return NextResponse.redirect(new URL("/admin", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/admin/panel/:path*",
    "/admin/funnel/:path*",
    "/admin/utm/:path*",
    "/admin/email/:path*",
  ],
};
