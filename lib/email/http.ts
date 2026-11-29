import { NextResponse } from "next/server";
import { ApiError } from "./errors";

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof ApiError) {
    return NextResponse.json(
      { error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } },
      { status: e.status },
    );
  }
  console.error("[email api]", e);
  return NextResponse.json(
    { error: { code: "internal_error", message: "Unexpected server error." } },
    { status: 500 },
  );
}

export const UNAUTHORIZED = () =>
  NextResponse.json(
    {
      error: {
        code: "unauthorized",
        message: "Missing or invalid API key. Send `Authorization: Bearer dpk_…`.",
      },
    },
    { status: 401, headers: { "www-authenticate": 'Bearer realm="email-api"' } },
  );
