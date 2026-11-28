import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/utils/supabase";

/**
 * Admin-level integration status: Supabase project and Base44 workspace.
 * Both are server-side connections, so the live status comes from the
 * admin-integrations edge function (Admin role only).
 */
export default function AdminIntegrations() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-integrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
      });
      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || `Status check failed (${res.status}).`);
      setStatus(result);
    } catch (err) {
      setError(err.message || "Could not check the admin integrations.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const supabaseStatus = status?.supabase;
  const base44Status = status?.base44;

  return (
    <section>
      <div className="crm-top" style={{ marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>Admin level integrations</h2>
          <div className="crm-sub">Server-side connections with elevated access. Only admins see these.</div>
        </div>
        <button className="crm-b crm-b--g" onClick={load} disabled={busy}>
          {busy ? "Checking…" : "Test connections"}
        </button>
      </div>

      {error && <p className="crm-field-err" role="alert">{error}</p>}

      <div className="crm-grid crm-k3">
        <div className="crm-card">
          <h3 style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            Supabase
            {!status ? <span className="crm-pill">Checking</span>
              : supabaseStatus?.connected ? <span className="crm-pill ok">Connected</span>
              : <span className="crm-pill warn">Not connected</span>}
          </h3>
          <p style={{ color: "var(--mut)", fontSize: 13, margin: "0 0 8px", lineHeight: 1.5 }}>
            Database, auth and edge functions behind the CRM. Checked live against your project with the service role.
          </p>
          <span className="crm-pill">Admin level</span>
          {supabaseStatus?.project_ref && (
            <p style={{ color: "var(--mut)", fontSize: 12, margin: "10px 0 0" }}>
              Project {supabaseStatus.project_ref}
              {supabaseStatus.counts
                ? ` · ${supabaseStatus.counts.projects} projects · ${supabaseStatus.counts.clients} clients · ${supabaseStatus.counts.team_members} team members`
                : ""}
            </p>
          )}
          {supabaseStatus?.detail && (
            <p style={{ color: "var(--mut)", fontSize: 12, margin: "8px 0 0" }}>{supabaseStatus.detail}</p>
          )}
        </div>

        <div className="crm-card">
          <h3 style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            Base44
            {!status ? <span className="crm-pill">Checking</span>
              : base44Status?.connected ? <span className="crm-pill ok">Connected</span>
              : <span className="crm-pill warn">Not connected</span>}
          </h3>
          <p style={{ color: "var(--mut)", fontSize: 13, margin: "0 0 8px", lineHeight: 1.5 }}>
            Builds and hosts this CRM workspace. The AI assistant runs on Base44&apos;s Cloudflare Workers AI connection.
          </p>
          <span className="crm-pill">Admin level</span>
          {base44Status?.environment && (
            <p style={{ color: "var(--mut)", fontSize: 12, margin: "10px 0 0" }}>{base44Status.environment}</p>
          )}
          {base44Status?.detail && (
            <p style={{ color: "var(--mut)", fontSize: 12, margin: "8px 0 0" }}>{base44Status.detail}</p>
          )}
        </div>
      </div>
    </section>
  );
}
