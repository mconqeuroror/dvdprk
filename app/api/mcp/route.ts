/**
 * Model Context Protocol server (Streamable HTTP, stateless JSON responses).
 * Every MCP tool is one entry of the operation registry — identical behaviour to the REST API.
 */
import { NextResponse } from "next/server";
import { authenticate, requestOrigin, type Actor } from "@/lib/email/api-auth";
import { ApiError } from "@/lib/email/errors";
import { UNAUTHORIZED } from "@/lib/email/http";
import { MCP_INSTRUCTIONS } from "@/lib/email/mcp-instructions";
import { findOperation, jsonSchemaFor, OPERATIONS, runOperation } from "@/lib/email/operations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type RpcRequest = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };

const rpcError = (id: RpcRequest["id"], code: number, message: string) => ({
  jsonrpc: "2.0" as const,
  id: id ?? null,
  error: { code, message },
});

async function dispatch(msg: RpcRequest, actor: Actor, origin: string) {
  const { id, method, params } = msg;
  switch (method) {
    case "initialize": {
      const requested = String(params?.protocolVersion ?? "");
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "davidperk-email", title: "David Perk — Email & Newsletters", version: "1.0.0" },
          instructions: MCP_INSTRUCTIONS,
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: OPERATIONS.filter((o) => o.mcp !== false && actor.scopes.includes(o.scope)).map((o) => ({
            name: o.name,
            title: o.title,
            description: o.description,
            inputSchema: jsonSchemaFor(o),
            annotations: {
              title: o.title,
              readOnlyHint: o.scope === "read",
              destructiveHint: Boolean(o.destructive),
              idempotentHint: o.method === "GET",
              openWorldHint: o.scope === "send",
            },
          })),
        },
      };
    case "tools/call": {
      const name = String(params?.name ?? "");
      const op = findOperation(name);
      if (!op || op.mcp === false) return rpcError(id, -32602, `Unknown tool: ${name}`);
      try {
        const result = await runOperation(op, (params?.arguments ?? {}) as Record<string, unknown>, { actor, origin });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
            isError: false,
          },
        };
      } catch (e) {
        // Tool-level failures are returned as results so the model can read and react to them.
        const payload =
          e instanceof ApiError
            ? { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) }
            : { code: "internal_error", message: "Unexpected server error." };
        if (!(e instanceof ApiError)) console.error("[mcp]", name, e);
        return {
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: JSON.stringify({ error: payload }, null, 2) }], isError: true },
        };
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export async function POST(request: Request) {
  const actor = await authenticate(request);
  if (!actor) return UNAUTHORIZED();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(rpcError(null, -32700, "Parse error"), { status: 400 });
  }
  const origin = requestOrigin(request);
  const messages = (Array.isArray(body) ? body : [body]) as RpcRequest[];
  const responses = [];
  for (const msg of messages) {
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      responses.push(rpcError(msg?.id, -32600, "Invalid Request"));
      continue;
    }
    // Notifications (no id) get no response body.
    if (msg.id === undefined || msg.id === null) continue;
    responses.push(await dispatch(msg, actor, origin));
  }
  if (!responses.length) return new NextResponse(null, { status: 202 });
  return NextResponse.json(Array.isArray(body) ? responses : responses[0]);
}

export function GET() {
  return NextResponse.json(
    { error: { code: "method_not_allowed", message: "This MCP endpoint is stateless: POST JSON-RPC messages to it." } },
    { status: 405, headers: { allow: "POST" } },
  );
}

export function DELETE() {
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}
