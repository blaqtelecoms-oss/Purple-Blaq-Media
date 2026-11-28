import { AUTH_LABELS, STATUS_LABELS } from "@/lib/connectorConstants";

function formatWhen(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

/**
 * One admin connector card: live status, discovered server details and the
 * connect / configure / test / disconnect actions.
 */
export default function ConnectorCard({ connector, database, busy, onConnect, onConfigure, onTest, onDisconnect }) {
  const status = STATUS_LABELS[connector.status] || STATUS_LABELS.disconnected;
  const info = connector.server_info || {};
  const toolCount = connector.tool_names?.length || 0;
  const signedIn = connector.auth_type === "oauth" && connector.oauthSupported !== false;

  return (
    <div className="crm-card">
      <h3 style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        {connector.label}
        <span className={`crm-pill ${status.pill}`}>{status.text}</span>
      </h3>

      <p style={{ color: "var(--mut)", fontSize: 13, margin: "0 0 10px", lineHeight: 1.5 }}>
        {connector.description}
      </p>

      <span className="crm-pill">{AUTH_LABELS[connector.auth_type] || connector.auth_type}</span>

      <code style={{ display: "block", background: "var(--bg)", padding: 10, borderRadius: 10, wordBreak: "break-all", fontSize: 12, margin: "10px 0 0" }}>
        {connector.server_url || "No URL configured yet"}
      </code>

      {connector.status === "connected" && (info.name || toolCount > 0) && (
        <p style={{ color: "var(--mut)", fontSize: 12, margin: "10px 0 0" }}>
          {info.name ? `${info.name}${info.version ? ` ${info.version}` : ""}` : "Server answered"}
          {toolCount > 0 ? ` · ${toolCount} tool${toolCount === 1 ? "" : "s"} available` : ""}
        </p>
      )}

      {connector.status === "connected" && connector.account_label && (
        <p style={{ color: "var(--mut)", fontSize: 12, margin: "4px 0 0" }}>
          Signed in as {connector.account_label}
        </p>
      )}

      {connector.status === "connected" && connector.last_checked_at && (
        <p style={{ color: "var(--mut)", fontSize: 12, margin: "4px 0 0" }}>
          Last checked {formatWhen(connector.last_checked_at)}
        </p>
      )}

      {connector.status_detail && connector.status !== "connected" && (
        <p style={{ color: connector.status === "error" ? "var(--bad)" : "var(--mut)", fontSize: 12, margin: "8px 0 0", lineHeight: 1.5 }}>
          {connector.status_detail}
        </p>
      )}

      {connector.key === "supabase" && database && (
        <p style={{ color: "var(--mut)", fontSize: 12, margin: "8px 0 0" }}>
          {database.connected && database.counts
            ? `Project ${database.project_ref} · ${database.counts.projects} projects · ${database.counts.clients} clients · ${database.counts.team_members} team members`
            : database.detail}
        </p>
      )}

      <div style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap" }}>
        {signedIn && (
          <button className="crm-b" onClick={onConnect} disabled={busy}>
            {busy ? "Opening…" : connector.has_token ? "Reconnect" : "Connect"}
          </button>
        )}
        <button className="crm-b crm-b--g" onClick={onConfigure} disabled={busy}>
          {connector.configured ? "Edit configuration" : "Configure"}
        </button>
        <button className="crm-b" onClick={onTest} disabled={busy || !connector.configured}>
          {busy ? "Checking…" : "Test connection"}
        </button>
        {connector.has_token && (
          <button className="crm-b" onClick={onDisconnect} disabled={busy}>
            Disconnect
          </button>
        )}
      </div>
    </div>
  );
}
