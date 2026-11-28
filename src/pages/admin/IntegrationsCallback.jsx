import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { callAdminIntegrations } from "@/lib/integrationsApi";

/**
 * Landing page after signing in to a connector. The provider redirects here
 * with a one-time code; we hand it to the edge function, which stores the
 * tokens and handshakes with the MCP server, then we return to Integrations.
 */
export default function IntegrationsCallback() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    const refused = params.get("error_description") || params.get("error");

    if (refused) {
      setError(refused);
      return;
    }
    if (!code || !state) {
      setError("The sign-in response was incomplete. Start the connection again.");
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const result = await callAdminIntegrations({ action: "oauth_callback", code, state });
        if (cancelled) return;
        setDone(`${result.connector.label} connected.`);
        window.setTimeout(() => navigate("/admin/integrations", { replace: true }), 700);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not finish the connection.");
      }
    })();
    return () => { cancelled = true; };
  }, [navigate]);

  return (
    <div className="crm-card" style={{ maxWidth: 520, margin: "40px auto", textAlign: "center" }}>
      {error ? (
        <>
          <h3>Connection failed</h3>
          <p style={{ color: "var(--bad)", fontSize: 13, lineHeight: 1.5 }}>{error}</p>
          <button className="crm-b" onClick={() => navigate("/admin/integrations", { replace: true })}>
            Back to integrations
          </button>
        </>
      ) : (
        <>
          <div className="crm-spinner" style={{ margin: "0 auto 14px" }} />
          <h3>{done || "Finishing the connection…"}</h3>
          <p style={{ color: "var(--mut)", fontSize: 13 }}>Checking the connection with the server.</p>
        </>
      )}
    </div>
  );
}
