import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/utils/supabase";
import ConfirmDialog from "@/components/crm/ConfirmDialog";
import { CONNECTOR_PRESETS } from "@/lib/connectorConstants";
import ConnectorCard from "./ConnectorCard";
import ConnectorDialog from "./ConnectorDialog";

/**
 * Admin-level connectors. Supabase and Base44 are configured like connectors on
 * hosted assistants: a server URL, an authentication choice, then a live MCP
 * handshake. Credentials are stored by the admin-integrations edge function and
 * never sent back to the browser.
 */
export default function AdminIntegrations() {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(null);

  const call = useCallback(async (body) => {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-integrations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
      body: JSON.stringify(body),
    });
    const result = await res.json();
    if (!res.ok || result.error) throw new Error(result.error || `Request failed (${res.status}).`);
    return result;
  }, []);

  const load = useCallback(async () => {
    setError("");
    try {
      setState(await call({ action: "status" }));
    } catch (err) {
      setError(err.message || "Could not load the admin connectors.");
    }
  }, [call]);

  useEffect(() => { load(); }, [load]);

  const test = async (connector) => {
    setBusy(connector.key);
    setNotice(null);
    try {
      const result = await call({ action: "test", key: connector.key });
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

  const save = async (form) => {
    setBusy(form.key);
    setNotice(null);
    try {
      const result = await call({ action: "save", ...form });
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
      await call({ action: "disconnect", key: connector.key });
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
  }));

  return (
    <section>
      <div className="crm-top" style={{ marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>Admin level integrations</h2>
          <div className="crm-sub">
            Each connector is a remote MCP server: enter its URL, choose how to authenticate, then test the handshake.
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
