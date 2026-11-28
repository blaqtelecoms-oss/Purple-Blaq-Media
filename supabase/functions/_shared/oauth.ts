/**
 * MCP sign-in client (OAuth 2.1 + PKCE).
 *
 * The admin-integrations function uses this to connect a remote MCP server the
 * way hosted assistants do: discover the server's authorization server,
 * register this app, send the admin to the provider's sign-in page, then
 * exchange the returned code for tokens.
 */

export type AuthServer = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | null;
  userinfoEndpoint: string | null;
  scopesSupported: string[];
  tokenAuthMethods: string[];
};

export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scope: string | null;
};

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(bytes = 32): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return base64url(buffer);
}

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(48);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

async function fetchJson(url: string): Promise<any | null> {
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/** Reads the MCP server's protected-resource metadata, then its authorization server. */
export async function discoverAuthServer(serverUrl: string): Promise<AuthServer> {
  const resource = new URL(serverUrl);
  const path = resource.pathname.replace(/\/$/, "");
  const resourceCandidates = [
    `${resource.origin}/.well-known/oauth-protected-resource${path}`,
    `${resource.origin}/.well-known/oauth-protected-resource`,
  ];

  let issuer = "";
  for (const candidate of resourceCandidates) {
    const metadata = await fetchJson(candidate);
    const first = metadata?.authorization_servers?.[0];
    if (typeof first === "string" && first) {
      issuer = first;
      break;
    }
  }
  if (!issuer) issuer = resource.origin;

  const metadata =
    (await fetchJson(`${issuer}/.well-known/oauth-authorization-server`)) ||
    (await fetchJson(`${issuer}/.well-known/openid-configuration`));
  if (!metadata?.authorization_endpoint || !metadata?.token_endpoint) {
    throw new Error(`${resource.origin} does not publish a sign-in configuration.`);
  }

  return {
    issuer,
    authorizationEndpoint: metadata.authorization_endpoint,
    tokenEndpoint: metadata.token_endpoint,
    registrationEndpoint: metadata.registration_endpoint || null,
    userinfoEndpoint: metadata.userinfo_endpoint || null,
    scopesSupported: Array.isArray(metadata.scopes_supported) ? metadata.scopes_supported : [],
    tokenAuthMethods: Array.isArray(metadata.token_endpoint_auth_methods_supported)
      ? metadata.token_endpoint_auth_methods_supported
      : ["client_secret_post"],
  };
}

export type RegisteredClient = {
  clientId: string;
  clientSecret: string | null;
};

/** Registers this app with the provider, once per sign-in attempt. */
export async function registerClient(
  server: AuthServer,
  redirectUri: string,
  clientName: string,
  scope: string,
): Promise<RegisteredClient> {
  if (!server.registrationEndpoint) {
    throw new Error("This provider does not let an app register itself for sign-in.");
  }
  const authMethod = server.tokenAuthMethods.includes("none") ? "none" : "client_secret_post";
  let response: Response;
  try {
    response = await fetch(server.registrationEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: authMethod,
        ...(scope ? { scope } : {}),
      }),
    });
  } catch (error) {
    throw new Error(`Could not register this app for sign-in: ${(error as Error).message}`);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.client_id) {
    throw new Error(
      payload?.error_description || payload?.error || "The provider refused the app registration.",
    );
  }
  return { clientId: payload.client_id, clientSecret: payload.client_secret || null };
}

export function authorizeUrl(
  server: AuthServer,
  options: {
    clientId: string;
    redirectUri: string;
    state: string;
    challenge: string;
    scope: string;
  },
): string {
  const url = new URL(server.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (options.scope) url.searchParams.set("scope", options.scope);
  return url.toString();
}

/**
 * Asks the provider whether it would accept this sign-in request at all.
 * Returns "" when the request looks good, otherwise the provider's reason.
 */
export async function checkAuthorizationRequest(url: string): Promise<string> {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      headers: { Accept: "text/html,application/json" },
    });
    if (response.status < 400) return "";
    const text = await response.text();
    let payload: any = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    return payload?.error_description || payload?.error || `The sign-in page answered HTTP ${response.status}.`;
  } catch {
    return "";
  }
}

function toTokenSet(payload: any): TokenSet {
  if (!payload?.access_token) {
    throw new Error(
      payload?.error_description || payload?.error || "The provider did not return an access token.",
    );
  }
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token || null,
    expiresAt: typeof payload.expires_in === "number"
      ? new Date(Date.now() + payload.expires_in * 1000).toISOString()
      : null,
    scope: payload.scope || null,
  };
}

async function tokenRequest(tokenEndpoint: string, body: Record<string, string>): Promise<TokenSet> {
  let response: Response;
  try {
    response = await fetch(tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(body).toString(),
    });
  } catch (error) {
    throw new Error(`Could not reach the sign-in server: ${(error as Error).message}`);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      payload?.error_description || payload?.error || `The sign-in server answered HTTP ${response.status}.`,
    );
  }
  return toTokenSet(payload);
}

export async function exchangeCode(options: {
  tokenEndpoint: string;
  clientId: string;
  clientSecret: string | null;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<TokenSet> {
  const body: Record<string, string> = {
    grant_type: "authorization_code",
    code: options.code,
    redirect_uri: options.redirectUri,
    client_id: options.clientId,
    code_verifier: options.codeVerifier,
  };
  if (options.clientSecret) body.client_secret = options.clientSecret;
  return await tokenRequest(options.tokenEndpoint, body);
}

export async function refreshAccessToken(options: {
  tokenEndpoint: string;
  clientId: string;
  clientSecret: string | null;
  refreshToken: string;
}): Promise<TokenSet> {
  const body: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: options.refreshToken,
    client_id: options.clientId,
  };
  if (options.clientSecret) body.client_secret = options.clientSecret;
  return await tokenRequest(options.tokenEndpoint, body);
}

/** Best-effort account label (the email the admin approved with). */
export async function fetchAccountLabel(userinfoEndpoint: string | null, token: string): Promise<string> {
  if (!userinfoEndpoint) return "";
  try {
    const response = await fetch(userinfoEndpoint, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (!response.ok) return "";
    const payload = await response.json();
    if (typeof payload?.email === "string") return payload.email;
    if (typeof payload?.name === "string") return payload.name;
    return "";
  } catch {
    return "";
  }
}
