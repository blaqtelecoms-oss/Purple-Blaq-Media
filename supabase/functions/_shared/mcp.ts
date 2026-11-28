/**
 * Minimal Model Context Protocol client helper.
 *
 * Used by the admin-integrations function to check a connector the same way a
 * hosted assistant does: an MCP `initialize` handshake over HTTP, then
 * `tools/list` when the server returns a session id.
 */

export type McpProbe = {
  ok: boolean;
  status: number;
  serverInfo: Record<string, unknown>;
  tools: string[];
  detail: string;
};

const PROTOCOL_VERSION = "2025-06-18";

function parseMessage(text: string, contentType: string): any {
  if (contentType.includes("text/event-stream")) {
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      try {
        return JSON.parse(trimmed.slice(5).trim());
      } catch {
        // try the next data line
      }
    }
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function baseHeaders(token: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function listTools(
  serverUrl: string,
  sessionId: string | null,
  headers: Record<string, string>,
): Promise<string[]> {
  if (!sessionId) return [];
  const withSession = { ...headers, "Mcp-Session-Id": sessionId };
  try {
    await fetch(serverUrl, {
      method: "POST",
      headers: withSession,
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    const res = await fetch(serverUrl, {
      method: "POST",
      headers: withSession,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    if (!res.ok) return [];
    const payload = parseMessage(await res.text(), res.headers.get("content-type") || "");
    const tools = payload?.result?.tools;
    if (!Array.isArray(tools)) return [];
    return tools.map((tool: any) => tool?.name).filter((name: unknown): name is string => typeof name === "string");
  } catch {
    return [];
  }
}

export async function probeMcp(serverUrl: string, token: string | null): Promise<McpProbe> {
  const headers = baseHeaders(token);
  let response: Response;
  try {
    response = await fetch(serverUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "purple-blaq-crm", version: "1.0.0" },
        },
      }),
    });
  } catch (error) {
    return {
      ok: false,
      status: 0,
      serverInfo: {},
      tools: [],
      detail: `Could not reach ${serverUrl}: ${(error as Error).message}`,
    };
  }

  const text = await response.text();
  const payload = parseMessage(text, response.headers.get("content-type") || "");

  if (!response.ok) {
    const reason = payload?.error_description || payload?.error?.message || payload?.error;
    const detail = response.status === 401 || response.status === 403
      ? token
        ? "The server rejected the saved credentials. Check the token."
        : "The server requires authentication. Add an access token for this connector."
      : typeof reason === "string" && reason
        ? reason
        : text.slice(0, 200) || `The server answered HTTP ${response.status}.`;
    return { ok: false, status: response.status, serverInfo: {}, tools: [], detail };
  }

  if (!payload || payload.error) {
    return {
      ok: false,
      status: response.status,
      serverInfo: {},
      tools: [],
      detail: payload?.error?.message || "The server did not answer the MCP handshake.",
    };
  }

  const serverInfo = payload.result?.serverInfo || {};
  const sessionId = response.headers.get("mcp-session-id");
  const tools = await listTools(serverUrl, sessionId, headers);
  const name = typeof serverInfo.name === "string" ? serverInfo.name : "MCP server";
  const version = typeof serverInfo.version === "string" ? ` ${serverInfo.version}` : "";
  return {
    ok: true,
    status: response.status,
    serverInfo,
    tools,
    detail: `Handshake succeeded with ${name}${version}.`,
  };
}
