import { authorizeCrmRequest, createServiceClient } from "../_shared/auth.ts";
import { jsonResponse, optionsResponse } from "../_shared/cors.ts";
import { probeMcp, readableDetail, type McpProbe } from "../_shared/mcp.ts";
import {
  authorizeUrl,
  checkAuthorizationRequest,
  discoverAuthServer,
  exchangeCode,
  fetchAccountLabel,
  pkcePair,
  randomToken,
  refreshAccessToken,
  registerClient,
} from "../_shared/oauth.ts";

/**
 * Admin connectors for external platforms (Admin role only).
 *
 * Configured the way hosted assistants do it: a connector URL plus an
 * authentication choice, then a live MCP handshake.
 *   POST { action: "status" }   -> connector cards + live database check
 *   POST { action: "save", key, serverUrl, authType, accessToken }
 *   POST { action: "test", key } -> MCP initialize / tools/list with the saved credentials
 *   POST { action: "oauth_start", key, serverUrl, origin } -> provider sign-in URL
 *   POST { action: "oauth_callback", code, state } -> stores tokens, then handshakes
 *   POST { action: "disconnect", key } -> clear credentials
 *
 * Credentials are stored in public.integration_connectors, which only the service
 * role can read. Responses never include a token.
 */

const CONNECTOR_KEYS = ["supabase", "base44"] as const;
type ConnectorKey = typeof CONNECTOR_KEYS[number];

const LABELS: Record<ConnectorKey, string> = { supabase: "Supabase", base44: "Base44" };
const DEFAULT_AUTH: Record<ConnectorKey, "oauth" | "bearer" | "none"> = { supabase: "oauth", base44: "oauth" };

// Scopes the connector asks for when signing in. Empty means the provider's default.
const OAUTH_SCOPES: Record<ConnectorKey, string> = {
  supabase: "",
  base44: "apps:read apps:write sandbox:write app:mcp offline",
};

const OAUTH_CALLBACK_PATH = "/admin/integrations/callback";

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
  return "https://app.base44.com/mcp";
}

function shapeConnector(key: ConnectorKey, row: any) {
  return {
    key,
    label: row?.label || LABELS[key],
    server_url: row?.server_url || defaultServerUrl(key),
    auth_type: (row?.auth_type as "oauth" | "bearer" | "none") || DEFAULT_AUTH[key],
    configured: Boolean(row),
    status: row?.status || "disconnected",
    status_detail: readableDetail(row?.status_detail || ""),
    server_info: row?.server_info || {},
    tool_names: row?.tool_names || [],
    last_checked_at: row?.last_checked_at || null,
    account_label: row?.account_label || "",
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

/** Keeps a signed-in connector's access token fresh. */
async function ensureAccessToken(db: any, row: any): Promise<string | null> {
  if (row.auth_type !== "oauth") return row.access_token || null;
  if (!row.access_token) return null;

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

/**
 * Base44's MCP server only accepts OAuth sign-in, so a personal access token is
 * checked against the Base44 API instead: it lists the apps the token can reach.
 */
async function probeBase44(serverUrl: string, token: string | null): Promise<McpProbe> {
  if (!token) {
    return { ok: false, status: 0, serverInfo: {}, tools: [], detail: "Add a Base44 personal access token to check this connector." };
  }
  let base = "https://app.base44.com";
  try {
    base = new URL(serverUrl).origin;
  } catch {
    // keep the default host
  }
  try {
    const response = await fetch(`${base}/api/apps`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        status: response.status,
        serverInfo: {},
        tools: [],
        detail: "Base44 rejected the saved token. Create a new personal access token in Base44 (Settings → Secrets → Personal access tokens) and paste it here.",
      };
    }
    if (!response.ok) {
      return { ok: false, status: response.status, serverInfo: {}, tools: [], detail: `Base44 answered HTTP ${response.status}.` };
    }
    const apps = await response.json().catch(() => null);
    const count = Array.isArray(apps) ? apps.length : 0;
    return {
      ok: true,
      status: response.status,
      serverInfo: { name: "Base44" },
      tools: [],
      detail: `Connected — the token reaches ${count} app${count === 1 ? "" : "s"}.`,
    };
  } catch (error) {
    return { ok: false, status: 0, serverInfo: {}, tools: [], detail: `Could not reach Base44: ${(error as Error).message}` };
  }
}

async function testConnector(db: any, key: ConnectorKey, row: any) {
  const token = row.auth_type === "none" ? null : await ensureAccessToken(db, row);
  // Base44 personal access tokens work on its API, never on its OAuth-only MCP server.
  const probe = key === "base44" && row.auth_type === "bearer"
    ? await probeBase44(row.server_url, token)
    : await probeMcp(row.server_url, token);
  // A website URL is the usual mistake, so name the endpoint that does answer.
  const detail = probe.webPage && probe.status !== 401 && probe.status !== 403
    ? `${probe.detail} ${LABELS[key]}'s MCP endpoint is ${defaultServerUrl(key)}.`
    : probe.detail;
  const { data: updated, error } = await db
    .from("integration_connectors")
    .update({
      status: probe.ok ? "connected" : "error",
      status_detail: detail,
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

function clearedCredentials() {
  return {
    access_token: null,
    refresh_token: null,
    token_expires_at: null,
    oauth_client_id: null,
    oauth_client_secret: null,
    oauth_token_endpoint: null,
    oauth_scope: null,
    account_label: null,
    status: "disconnected",
    status_detail: "",
    server_info: {},
    tool_names: [],
    last_checked_at: null,
  };
}

async function saveConnector(db: any, body: any, userEmail: string) {
  const key = body.key;
  if (!isConnectorKey(key)) return jsonResponse({ error: "Unknown connector." }, 400);

  const serverUrl = String(body.serverUrl || "").trim();
  if (!/^https?:\/\/[^\s]+$/i.test(serverUrl)) {
    return jsonResponse({ error: "Enter the connector URL, starting with https://" }, 400);
  }
  const authType = ["oauth", "bearer", "none"].includes(body.authType) ? body.authType : "none";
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
  const changedAuth = existing && (existing.auth_type !== authType || existing.server_url !== serverUrl);
  if (changedAuth) Object.assign(values, clearedCredentials());
  if (authType === "bearer" && accessToken) values.access_token = accessToken;

  const { data: row, error } = await db
    .from("integration_connectors")
    .upsert(values, { onConflict: "key" })
    .select("*")
    .single();
  if (error) throw error;

  // Signed-in connectors get their credentials from the sign-in callback.
  if (authType === "oauth" && !row.access_token) {
    return jsonResponse({ connector: shapeConnector(key, row) });
  }
  return jsonResponse({ connector: await testConnector(db, key, row) });
}

/** Step 1 of sign-in: register this app and build the provider's sign-in URL. */
async function startOAuth(db: any, body: any, userEmail: string) {
  const key = body.key;
  if (!isConnectorKey(key)) return jsonResponse({ error: "Unknown connector." }, 400);

  const serverUrl = String(body.serverUrl || "").trim();
  if (!/^https?:\/\/[^\s]+$/i.test(serverUrl)) {
    return jsonResponse({ error: "Enter the connector URL, starting with https://" }, 400);
  }
  const origin = String(body.origin || "").trim().replace(/\/$/, "");
  if (!/^https?:\/\/[^\s/]+$/i.test(origin)) {
    return jsonResponse({ error: "Could not work out this app's address for the sign-in redirect." }, 400);
  }
  const redirectUri = `${origin}${OAUTH_CALLBACK_PATH}`;

  const server = await discoverAuthServer(serverUrl);
  const wanted = OAUTH_SCOPES[key].split(" ").filter(Boolean);
  const scope = server.scopesSupported.length
    ? wanted.filter((item) => server.scopesSupported.includes(item)).join(" ")
    : wanted.join(" ");
  const client = await registerClient(server, redirectUri, "Purple Blaq CRM", scope);
  const { verifier, challenge } = await pkcePair();
  const state = randomToken(24);

  const authorizationUrl = authorizeUrl(server, {
    clientId: client.clientId,
    redirectUri,
    state,
    challenge,
    scope,
  });

  // Some providers only sign in a fixed set of apps. Fail with advice here
  // rather than sending the admin to an error page.
  const refusal = await checkAuthorizationRequest(authorizationUrl);
  if (refusal) {
    return jsonResponse({ error: signInRefusal(key, refusal) }, 400);
  }

  const existing = await loadRow(db, key);
  const values: Record<string, unknown> = {
    key,
    label: LABELS[key],
    server_url: serverUrl,
    auth_type: "oauth",
    updated_date: new Date().toISOString(),
    created_by: userEmail,
  };
  if (existing && (existing.auth_type !== "oauth" || existing.server_url !== serverUrl)) {
    Object.assign(values, clearedCredentials());
  }
  await db.from("integration_connectors").upsert(values, { onConflict: "key" });

  await db.from("integration_oauth_states").delete().lt(
    "created_date",
    new Date(Date.now() - 15 * 60 * 1000).toISOString(),
  );
  const { error } = await db.from("integration_oauth_states").insert({
    state,
    connector_key: key,
    server_url: serverUrl,
    redirect_uri: redirectUri,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    token_endpoint: server.tokenEndpoint,
    scope,
    code_verifier: verifier,
  });
  if (error) throw error;

  return jsonResponse({ authorizationUrl });
}

function signInRefusal(key: ConnectorKey, reason: string): string {
  if (key === "base44" && /redirect uri/i.test(reason)) {
    return "Base44 only returns sign-in to Claude and ChatGPT, so its sign-in page cannot send you back to this site, even on your own domain. Connect Base44 with a personal access token instead (Settings → Secrets → Personal access tokens), or use a Public App MCP URL with no authentication.";
  }
  return reason;
}

/** Step 2 of sign-in: exchange the returned code for tokens, then handshake. */
async function finishOAuth(db: any, body: any, userEmail: string) {
  const code = String(body.code || "").trim();
  const state = String(body.state || "").trim();
  if (!code || !state) {
    return jsonResponse({ error: "The sign-in response was incomplete. Start the connection again." }, 400);
  }

  const { data: pending, error: pendingError } = await db
    .from("integration_oauth_states")
    .select("*")
    .eq("state", state)
    .maybeSingle();
  if (pendingError) throw pendingError;
  if (!pending) {
    return jsonResponse({ error: "This sign-in attempt has expired. Start the connection again." }, 400);
  }
  await db.from("integration_oauth_states").delete().eq("state", state);

  const key = pending.connector_key as ConnectorKey;
  if (!isConnectorKey(key)) return jsonResponse({ error: "Unknown connector." }, 400);

  const tokens = await exchangeCode({
    tokenEndpoint: pending.token_endpoint,
    clientId: pending.client_id,
    clientSecret: pending.client_secret || null,
    code,
    codeVerifier: pending.code_verifier,
    redirectUri: pending.redirect_uri,
  });

  const server = await discoverAuthServer(pending.server_url).catch(() => null);
  const accountLabel = await fetchAccountLabel(server?.userinfoEndpoint || null, tokens.accessToken);

  const { data: row, error } = await db
    .from("integration_connectors")
    .upsert({
      key,
      label: LABELS[key],
      server_url: pending.server_url,
      auth_type: "oauth",
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      token_expires_at: tokens.expiresAt,
      oauth_client_id: pending.client_id,
      oauth_client_secret: pending.client_secret || null,
      oauth_token_endpoint: pending.token_endpoint,
      oauth_scope: tokens.scope || pending.scope || null,
      account_label: accountLabel || null,
      updated_date: new Date().toISOString(),
      created_by: userEmail,
    }, { onConflict: "key" })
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
      case "oauth_start":
        return await startOAuth(db, body, auth.userEmail);
      case "oauth_callback":
        return await finishOAuth(db, body, auth.userEmail);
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
          .update({ ...clearedCredentials(), updated_date: new Date().toISOString() })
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
