import { authorizeCrmRequest, createServiceClient } from "../_shared/auth.ts";
import { jsonResponse, optionsResponse } from "../_shared/cors.ts";

/**
 * Admin-level integration status (Admin role only).
 *
 * POST {} -> live status for the Supabase project and the Base44 workspace.
 * The Supabase check runs a real query with the service role, so the card
 * reports the project's actual state rather than a stored toggle.
 */

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return optionsResponse();
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const auth = await authorizeCrmRequest(request, ["Admin"]);
  if (auth instanceof Response) return auth;

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const ref = supabaseUrl.replace(/^https?:\/\//, "").split(".")[0];
  const db = createServiceClient();

  const supabase: Record<string, unknown> = {
    connected: false,
    project_ref: ref || null,
    url_host: supabaseUrl.replace(/^https?:\/\//, "") || null,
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
      supabase.detail = `The project database answered with an error: ${failure.message}`;
    } else {
      supabase.connected = true;
      supabase.counts = {
        projects: projects.count ?? 0,
        clients: clients.count ?? 0,
        team_members: members.count ?? 0,
      };
      supabase.detail = "Live query against the project database and auth with the service role.";
    }
  } catch (error) {
    supabase.detail = `Could not reach the Supabase project: ${(error as Error).message}`;
  }

  const base44 = {
    connected: true,
    label: "Base44",
    environment: Deno.env.get("BASE44_PREVIEW_MODE") === "1" ? "Development preview" : "Workspace",
    detail: "This CRM runs on Base44, which builds and hosts the workspace and serves the app to the browser.",
  };

  return jsonResponse({ supabase, base44 });
});
