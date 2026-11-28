import { refreshAccessToken } from "./oauth.ts";
import { McpSession, type McpToolResult } from "./mcp.ts";
import { BASE44_TOOLS, runBase44Tool } from "./base44.ts";

/**
 * The live connections saved on the admin integrations page, exposed as tools for
 * the AI assistant.
 *
 *   supabase_*  the Supabase MCP server's own tools (execute_sql, list_tables, …)
 *   base44_*    Base44's REST API with the saved personal access token
 */

// Supabase tools that manage branches, notebooks or feedback are not data work.
const SKIP_SUPABASE_TOOLS = new Set([
  "create_notebook",
  "list_notebooks",
  "get_notebook",
  "run_notebook",
  "delete_notebook",
  "submit_feedback",
  "delete_feedback",
  "create_branch",
  "list_branches",
  "delete_branch",
  "merge_branch",
  "reset_branch",
  "rebase_branch",
]);

export type ConnectorRuntime = {
  tools: Record<string, unknown>[];
  supabase: McpSession | null;
  base44Token: string | null;
};

async function connectorRow(db: any, key: string) {
  const { data } = await db.from("integration_connectors").select("*").eq("key", key).maybeSingle();
  return data || null;
}

/** The saved token, refreshed first when an OAuth token is about to expire. */
async function accessToken(db: any, row: any): Promise<string | null> {
  if (!row?.access_token) return null;
  if (row.auth_type !== "oauth") return row.access_token;

  const expiresAt = row.token_expires_at ? new Date(row.token_expires_at).getTime() : 0;
  if (!expiresAt || expiresAt - Date.now() > 60_000) return row.access_token;
  if (!row.refresh_token || !row.oauth_client_id || !row.oauth_token_endpoint) return row.access_token;

  try {
    const tokens = await refreshAccessToken({
      tokenEndpoint: row.oauth_token_endpoint,
      clientId: row.oauth_client_id,
      clientSecret: row.oauth_client_secret || null,
      refreshToken: row.refresh_token,
    });
    await db
      .from("integration_connectors")
      .update({
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken || row.refresh_token,
        token_expires_at: tokens.expiresAt,
        updated_date: new Date().toISOString(),
      })
      .eq("id", row.id);
    return tokens.accessToken;
  } catch {
    return row.access_token;
  }
}

export async function loadConnectorRuntime(db: any): Promise<ConnectorRuntime> {
  const tools: Record<string, unknown>[] = [];

  let supabase: McpSession | null = null;
  const supabaseRow = await connectorRow(db, "supabase");
  const supabaseToken = await accessToken(db, supabaseRow);
  if (supabaseRow?.server_url && supabaseToken) {
    supabase = await McpSession.open(supabaseRow.server_url, supabaseToken);
    for (const tool of (await supabase?.listTools()) || []) {
      if (SKIP_SUPABASE_TOOLS.has(tool.name)) continue;
      tools.push({
        type: "function",
        function: {
          name: `supabase_${tool.name}`,
          description: `Connected Supabase project: ${tool.description || tool.name}`,
          parameters: tool.inputSchema || { type: "object", properties: {} },
        },
      });
    }
  }

  const base44Row = await connectorRow(db, "base44");
  const base44Token = await accessToken(db, base44Row);
  if (base44Token) tools.push(...BASE44_TOOLS);

  return { tools, supabase, base44Token };
}

/** Runs a connected-system tool, or returns null when the name is not one. */
export async function runConnectorTool(
  runtime: ConnectorRuntime,
  name: string,
  args: Record<string, unknown>,
): Promise<McpToolResult | null> {
  if (name.startsWith("supabase_")) {
    if (!runtime.supabase) {
      return { ok: false, error: "The Supabase connection is not available. Check it on the admin integrations page." };
    }
    const result = await runtime.supabase.callTool(name.slice("supabase_".length), args);
    return result.ok ? { ...result, summary: `Supabase ${name.slice("supabase_".length)} ran` } : result;
  }

  if (name.startsWith("base44_")) {
    if (!runtime.base44Token) {
      return { ok: false, error: "The Base44 connection is not available. Check it on the admin integrations page." };
    }
    return await runBase44Tool(runtime.base44Token, name, args);
  }

  return null;
}
