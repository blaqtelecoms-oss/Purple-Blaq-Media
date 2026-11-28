/**
 * Admin connector presets. Each one is set up the way hosted assistants do it:
 * a connector URL plus an authentication choice — sign in with the provider,
 * paste an access token, or no authentication at all.
 */
export const CONNECTOR_PRESETS = [
  {
    key: "supabase",
    label: "Supabase",
    description: "Database, auth and edge functions behind the CRM, reached over the Supabase MCP server.",
    docsUrl: "https://supabase.com/docs/guides/ai-tools/mcp",
    defaultServerUrl: "https://mcp.supabase.com/mcp",
    defaultAuthType: "oauth",
    oauthSupported: true,
    tokenHint: "Or paste a Supabase personal access token (sbp_…) from supabase.com/dashboard/account/tokens.",
  },
  {
    key: "base44",
    label: "Base44",
    description: "Your Base44 apps, reached with a Base44 personal access token.",
    docsUrl: "https://docs.base44.com/Workspaces/Personal-access-tokens",
    defaultServerUrl: "https://app.base44.com/mcp",
    defaultAuthType: "bearer",
    oauthSupported: false,
    tokenUrl: "https://app.base44.com/settings/secrets",
    tokenHint: "Create a personal access token in Base44 (Settings → Secrets → Personal access tokens) and paste it here.",
    oauthNote:
      "Base44 only returns sign-in to Claude and ChatGPT, so its sign-in page can't send you back to this site — not even on your public domain. Use a personal access token instead.",
  },
];

export const AUTH_LABELS = {
  oauth: "Sign in",
  bearer: "Access token",
  none: "No authentication",
};

export const STATUS_LABELS = {
  connected: { pill: "ok", text: "Connected" },
  disconnected: { pill: "", text: "Not connected" },
  error: { pill: "bad", text: "Error" },
};
