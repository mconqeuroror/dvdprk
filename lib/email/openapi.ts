import { jsonSchemaFor, OPERATIONS } from "./operations";

/** OpenAPI 3.1 description generated from the operation registry. */
export function buildOpenApi(origin: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPERATIONS) {
    const pathParams = (op.path.match(/:(\w+)/g) ?? []).map((p) => p.slice(1));
    const openPath = op.path.replace(/:(\w+)/g, "{$1}");
    const schema = jsonSchemaFor(op);
    const rest = Object.entries(schema.properties).filter(([k]) => !pathParams.includes(k));
    const inQuery = op.method === "GET" || op.method === "DELETE";
    const item: Record<string, unknown> = {
      operationId: op.name,
      summary: op.title,
      description: op.description,
      tags: [op.group],
      "x-scope": op.scope,
      security: [{ bearer: [] }],
      parameters: [
        ...pathParams.map((p) => ({
          name: p,
          in: "path",
          required: true,
          description: schema.properties[p]?.description,
          schema: { type: "string" },
        })),
        ...(inQuery
          ? rest.map(([k, v]) => ({
              name: k,
              in: "query",
              required: schema.required.includes(k),
              description: v.description,
              schema: Object.fromEntries(Object.entries(v).filter(([kk]) => kk !== "description")),
            }))
          : []),
      ],
      responses: {
        "200": { description: "Success", content: { "application/json": { schema: { type: "object" } } } },
        "400": { description: "Invalid request" },
        "401": { description: "Missing or invalid API key" },
        "403": { description: "Key lacks the required scope" },
        "404": { description: "Not found" },
        "409": { description: "Conflict with current state (not_ready, invalid_state, audience_mismatch, …)" },
      },
    };
    if (!inQuery && rest.length) {
      item.requestBody = {
        required: schema.required.some((r) => !pathParams.includes(r)),
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: Object.fromEntries(rest),
              required: schema.required.filter((r) => !pathParams.includes(r)),
            },
            ...(op.example ? { example: op.example.input } : {}),
          },
        },
      };
    }
    paths[openPath] = { ...(paths[openPath] ?? {}), [op.method.toLowerCase()]: item };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "David Perk — Email & Newsletter API",
      version: "1.0.0",
      description:
        "Contacts, segments, image-newsletter designs, campaigns and analytics. The same operations are available as MCP tools at /api/mcp.",
    },
    servers: [{ url: `${origin}/api/v1` }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "dpk_…" } } },
    paths,
  };
}
