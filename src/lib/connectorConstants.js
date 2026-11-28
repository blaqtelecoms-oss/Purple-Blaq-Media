/**
 * Admin connector presets. Each one is set up the way hosted assistants do it:
 * a connector URL plus an authentication choice.
 */
export const CONNECTOR_PRESETS = [
  {
    key: "supabase",
    label: "Supabase",
    description: "Database, auth and edge functions behind the CRM, reached over the Supabase MCP server.",
    docsUrl: "https://supabase.com/docs/guides/ai-tools/mcp",
    defaultServerUrl: "https://mcp.supabase.com/mcp",
    defaultAuthType: "bearer",
    tokenHint: "Paste a Supabase personal access token (sbp_…) from supabase.com/dashboard/account/tokens.",
  },
  {
    key: "base44",
    label: "Base44",
    description: "Your Base44 app, reached over its App MCP connection URL. Public servers need no sign-in.",
    docsUrl: "https://docs.base44.com/Integrations/app-mcp",
    defaultServerUrl: "",
    defaultAuthType: "none",
    tokenHint: "Only needed when the server requires sign-in.",
  },
];

export const AUTH_LABELS = {
  bearer: "Access token",
  none: "No authentication",
};

export const STATUS_LABELS = {
  connected: { pill: "ok", text: "Connected" },
  disconnected: { pill: "", text: "Not connected" },
  error: { pill: "bad", text: "Error" },
};
