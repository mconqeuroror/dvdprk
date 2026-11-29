import { NextResponse } from "next/server";
import { authenticate, requestOrigin } from "@/lib/email/api-auth";
import { ApiError } from "@/lib/email/errors";
import { errorResponse, UNAUTHORIZED } from "@/lib/email/http";
import { buildOpenApi } from "@/lib/email/openapi";
import { OPERATIONS, runOperation, type Operation } from "@/lib/email/operations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Match = { op: Operation; params: Record<string, string> };

function match(method: string, segments: string[]): Match | "method" | null {
  let pathMatched = false;
  // Static segments win over `:param` ones (/contacts/import before /contacts/:id).
  const ranked = [...OPERATIONS].sort(
    (a, b) => (a.path.match(/:/g)?.length ?? 0) - (b.path.match(/:/g)?.length ?? 0),
  );
  for (const op of ranked) {
    const parts = op.path.split("/").filter(Boolean);
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const ok = parts.every((p, i) => {
      if (p.startsWith(":")) {
        params[p.slice(1)] = decodeURIComponent(segments[i]);
        return true;
      }
      return p === segments[i];
    });
    if (!ok) continue;
    pathMatched = true;
    if (op.method === method) return { op, params };
  }
  return pathMatched ? "method" : null;
}

async function handle(request: Request, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await ctx.params;
    if (request.method === "GET" && path.join("/") === "openapi.json") {
      return NextResponse.json(buildOpenApi(requestOrigin(request)));
    }
    const m = match(request.method, path);
    if (m === null) throw new ApiError(404, "not_found", `No endpoint at /api/v1/${path.join("/")}.`);
    if (m === "method") throw new ApiError(405, "method_not_allowed", `${request.method} is not supported here.`);

    const actor = await authenticate(request);
    if (!actor) return UNAUTHORIZED();

    const input: Record<string, unknown> = {};
    new URL(request.url).searchParams.forEach((v, k) => {
      input[k] = v;
    });
    if (request.method !== "GET" && request.method !== "DELETE") {
      const text = await request.text();
      if (text.trim()) {
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          throw new ApiError(400, "invalid_json", "Request body is not valid JSON.");
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          throw new ApiError(400, "invalid_request", "Request body must be a JSON object.");
        }
        Object.assign(input, body);
      }
    }
    Object.assign(input, m.params);
    const result = await runOperation(m.op, input, { actor, origin: requestOrigin(request) });
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
