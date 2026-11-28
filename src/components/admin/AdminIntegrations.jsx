import { useCallback, useEffect, useState } from "react";
import { callAdminIntegrations } from "@/lib/integrationsApi";
import ConfirmDialog from "@/components/crm/ConfirmDialog";
import { CONNECTOR_PRESETS } from "@/lib/connectorConstants";
import ConnectorCard from "./ConnectorCard";
import ConnectorDialog from "./ConnectorDialog";

/**
 * Admin-level connectors. Supabase and Base44 are configured like connectors on
 * hosted assistants: a server URL, an authentication choice, then a live MCP
 * handshake. Signing in sends the admin to the provider and back to
 * /admin/integrations/callback; credentials never reach the browser.
 */
export default function AdminIntegrations() {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(null);

  const load = useCallback(async () => {
    setError("");
    try {
      setState(await callAdminIntegrations({ action: "status" }));
    } catch (err) {
      setError(err.message || "Could not load the admin connectors.");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const test = async (connector) => {
    setBusy(connector.key);
    setNotice(null);
    try {
      const result = await callAdminIntegrations({ action: "test", key: connector.key });
      setNotice({
        ok: result.connector.status === "connected",
        text: result.connector.status_detail || "Connection checked.",
      });
      await load();
    } catch (err) {
      setNotice({ ok: false, text: err.message || "Could not test the connection." });
    } finally {
      setBusy("");
    }
  };

  /** Sends the browser to the provider's sign-in page. */
  const connect = async ({ key, serverUrl }) => {
    setBusy(key);
    setNotice(null);
    try {
      const result = await callAdminIntegrations({
        action: "oauth_start",
        key,
        serverUrl,
        origin: window.location.origin,
      });
      window.location.assign(result.authorizationUrl);
    } catch (err) {
      setBusy("");
      throw err;
    }
  };

  const save = async (form) => {
    setBusy(form.key);
    setNotice(null);
    if (form.authType === "oauth") {
      // The browser leaves for the provider; the dialog stays open if that fails.
      await connect(form);
      return;
    }
    try {
      const result = await callAdminIntegrations({ action: "save", ...form });
      setEditing(null);
      setNotice({
        ok: result.connector.status === "connected",
        text: result.connector.status_detail || "Connector saved.",
      });
      await load();
    } finally {
      setBusy("");
    }
  };

  const disconnect = async (connector) => {
    setConfirming(null);
    setBusy(connector.key);
    setNotice(null);
    try {
      await callAdminIntegrations({ action: "disconnect", key: connector.key });
      setNotice({ ok: true, text: `${connector.label} disconnected.` });
      await load();
    } catch (err) {
      setNotice({ ok: false, text: err.message || "Could not disconnect." });
    } finally {
      setBusy("");
    }
  };

  const connectors = (state?.connectors || []).map((connector) => ({
    ...(CONNECTOR_PRESETS.find((preset) => preset.key === connector.key) || {}),
    ...connector,
    server_url: connector.server_url || CONNECTOR_PRESETS.find((preset) => preset.key === connector.key)?.defaultServerUrl || "",
  }));

  return (
    <section>
      <div className="crm-top" style={{ marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>Admin level integrations</h2>
          <div className="crm-sub">
            Each connector is a remote MCP server: sign in with the provider (or use a token), then check the handshake.
          </div>
        </div>
        <button className="crm-b crm-b--g" onClick={load} disabled={Boolean(busy)}>
          {busy ? "Checking…" : "Refresh status"}
        </button>
      </div>

      {error && <p className="crm-field-err" role="alert">{error}</p>}

      {notice && (
        <div className="crm-card" style={{ marginBottom: 18, borderColor: notice.ok ? "var(--ok)" : "var(--warn)" }}>
          <p style={{ margin: 0, color: notice.ok ? "var(--ok)" : "var(--warn)" }}>{notice.text}</p>
        </div>
      )}

      {!state && !error ? (
        <div className="crm-loading"><div className="crm-spinner" /></div>
      ) : (
        <div className="crm-grid crm-k3">
          {connectors.map((connector) => (
            <ConnectorCard
              key={connector.key}
              connector={connector}
              database={connector.key === "supabase" ? state?.database : null}
              busy={busy === connector.key}
              onConfigure={() => { setNotice(null); setEditing(connector); }}
              onConnect={() => {
                connect({ key: connector.key, serverUrl: connector.server_url }).catch((err) =>
                  setNotice({ ok: false, text: err.message || "Could not start the sign-in." })
                );
              }}
              onTest={() => test(connector)}
              onDisconnect={() => setConfirming(connector)}
            />
          ))}
        </div>
      )}

      {editing && (
        <ConnectorDialog connector={editing} onClose={() => setEditing(null)} onSave={save} />
      )}

      {confirming && (
        <ConfirmDialog
          title={`Disconnect ${confirming.label}?`}
          message="The saved credentials are removed. You can connect again at any time."
          confirmLabel="Disconnect"
          onConfirm={() => disconnect(confirming)}
          onCancel={() => setConfirming(null)}
        />
      )}
    </section>
  );
}
