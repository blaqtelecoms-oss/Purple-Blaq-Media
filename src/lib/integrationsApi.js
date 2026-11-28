import { supabase } from "@/utils/supabase";

/**
 * Calls the admin-integrations edge function with the signed-in admin's token.
 * Credentials never come back from the server — only status and tool names.
 */
export async function callAdminIntegrations(body) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-integrations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok || result.error) throw new Error(result.error || `Request failed (${res.status}).`);
  return result;
}
