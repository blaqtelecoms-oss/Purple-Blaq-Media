import { authorizeCrmRequest, createServiceClient } from "../_shared/auth.ts";
import { jsonResponse, optionsResponse } from "../_shared/cors.ts";
import { probeMcp } from "../_shared/mcp.ts";

/**
 * Admin connectors for external platforms (Admin role only).
 *
 * Configured the way hosted assistants do it: a connector URL plus an
 * authentication choice, then a live MCP handshake.
 *   POST { action: "status" }   -> connector cards + live database check
 *   POST { action: "save", key, serverUrl, authType, accessToken }
 *   POST { action: "test", key } -> MCP initialize / tools/list with the saved credentials
 *   POST { action: "disconnect", key } -> clear credentials
 *
 * Credentials are stored in public.integration_connectors, which only the service
 * role can read. Responses never include a token.
 */

const CONNECTOR_KEYS = ["supabase", "base44"] as const;
type ConnectorKey = typeof CONNECTOR_KEYS[number];

const LABELS: Record<ConnectorKey, string> = { supabase: "Supabase", base44: "Base44" };
const DEFAULT_AUTH: Record<ConnectorKey, "bearer" | "none"> = { supabase: "bearer", base44: "none" };

function isConnectorKey(value: unknown): value is ConnectorKey {
  return typeof value === "string" && (CONNECTOR_KEYS as readonly string[]).includes(value);
}

function supabaseProjectRef(): string {
  const url = Deno.env.get("SUPABASE_URL") || "";
  return url.replace(/^https?:\/\//, "").split(".")[0];
}

function defaultServerUrl(key: ConnectorKey): string {
  if (key === "supabase") {
    return `https://mcp.supabase.com/mcp?project_ref=${supabaseProjectRef()}`;
  }
  return "";
}

function shapeConnector(key: ConnectorKey, row: any) {
  return {
    key,
    label: row?.label || LABELS[key],
    server_url: row?.server_url || defaultServerUrl(key),
    auth_type: (row?.auth_type as "bearer" | "none") || DEFAULT_AUTH[key],
    configured: Boolean(row),
    status: row?.status || "disconnected",
    status_detail: row?.status_detail || "",
    server_info: row?.server_info || {},
    tool_names: row?.tool_names || [],
    last_checked_at: row?.last_checked_at || null,
    has_token: Boolean(row?.access_token),
  };
}

async function databaseStatus(db: any) {
  const status: Record<string, unknown> = {
    connected: false,
    project_ref: supabaseProjectRef() || null,
    url_host: (Deno.env.get("SUPABASE_URL") || "").replace(/^https?:\/\//, "") || null,
    counts: null,
    detail: "",
  };
  try {
    const [projects, clients, members] = await Promise.all([
      db.from("projects").select("id", { count: "exact", head: true }),
      db.from("clients").select("id", { count: "exact", head: true }),
      db.from("team_members").select("id", { count: "exact", head: true }),
    ]);
    const failure = projects.error || clients.error || members.error;
    if (failure) {
      status.detail = `The project database answered with an error: ${failure.message}`;
    } else {
      status.connected = true;
      status.counts = {
        projects: projects.count ?? 0,
        clients: clients.count ?? 0,
        team_members: members.count ?? 0,
      };
      status.detail = "Live query against the project database with the service role.";
    }
  } catch (error) {
    status.detail = `Could not reach the Supabase project: ${(error as Error).message}`;
  }
  return status;
}

async function loadRow(db: any, key: ConnectorKey) {
  const { data, error } = await db
    .from("integration_connectors")
    .select("*")
    .eq("key", key)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function testConnector(db: any, key: ConnectorKey, row: any) {
  const token = row.auth_type === "bearer" ? row.access_token || null : null;
  const probe = await probeMcp(row.server_url, token);
  const { data: updated, error } = await db
    .from("integration_connectors")
    .update({
      status: probe.ok ? "connected" : "error",
      status_detail: probe.detail,
      server_info: probe.serverInfo,
      tool_names: probe.tools,
      last_checked_at: new Date().toISOString(),
      updated_date: new Date().toISOString(),
    })
    .eq("id", row.id)
    .select("*")
    .single();
  if (error) throw error;
  return shapeConnector(key, updated);
}

async function saveConnector(db: any, body: any, userEmail: string) {
  const key = body.key;
  if (!isConnectorKey(key)) return jsonResponse({ error: "Unknown connector." }, 400);

  const serverUrl = String(body.serverUrl || "").trim();
  if (!/^https?:\/\/[^\s]+$/i.test(serverUrl)) {
    return jsonResponse({ error: "Enter the connector URL, starting with https://" }, 400);
  }
  const authType = body.authType === "none" ? "none" : "bearer";
  const accessToken = String(body.accessToken || "").trim();

  const existing = await loadRow(db, key);
  const values: Record<string, unknown> = {
    key,
    label: LABELS[key],
    server_url: serverUrl,
    auth_type: authType,
    updated_date: new Date().toISOString(),
    created_by: userEmail,
  };
  if (existing && existing.auth_type !== authType) {
    values.access_token = null;
    values.status = "disconnected";
    values.status_detail = "";
    values.server_info = {};
    values.tool_names = [];
  }
  if (authType === "bearer" && accessToken) values.access_token = accessToken;

  const { data: row, error } = await db
    .from("integration_connectors")
    .upsert(values, { onConflict: "key" })
    .select("*")
    .single();
  if (error) throw error;

  return jsonResponse({ connector: await testConnector(db, key, row) });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return optionsResponse();
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const auth = await authorizeCrmRequest(request, ["Admin"]);
  if (auth instanceof Response) return auth;

  const db = createServiceClient();
  let body: any = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  try {
    switch (body.action) {
      case "status": {
        const { data: rows, error } = await db
          .from("integration_connectors")
          .select("*")
          .in("key", CONNECTOR_KEYS as unknown as string[]);
        if (error) throw error;
        const connectors = CONNECTOR_KEYS.map((key) =>
          shapeConnector(key, rows?.find((row: any) => row.key === key) || null)
        );
        return jsonResponse({ connectors, database: await databaseStatus(db) });
      }
      case "save":
        return await saveConnector(db, body, auth.userEmail);
      case "test": {
        if (!isConnectorKey(body.key)) return jsonResponse({ error: "Unknown connector." }, 400);
        const row = await loadRow(db, body.key);
        if (!row) return jsonResponse({ error: "Configure the connector URL first." }, 400);
        return jsonResponse({ connector: await testConnector(db, body.key, row) });
      }
      case "disconnect": {
        if (!isConnectorKey(body.key)) return jsonResponse({ error: "Unknown connector." }, 400);
        const row = await loadRow(db, body.key);
        if (!row) return jsonResponse({ error: "This connector is not configured." }, 400);
        const { data: updated, error } = await db
          .from("integration_connectors")
          .update({
            access_token: null,
            status: "disconnected",
            status_detail: "",
            server_info: {},
            tool_names: [],
            last_checked_at: null,
            updated_date: new Date().toISOString(),
          })
          .eq("id", row.id)
          .select("*")
          .single();
        if (error) throw error;
        return jsonResponse({ connector: shapeConnector(body.key, updated) });
      }
      default:
        return jsonResponse({ error: "Unknown action." }, 400);
    }
  } catch (error) {
    return jsonResponse({ error: (error as Error).message || "The connector request failed." }, 400);
  }
});
