import { useState } from "react";
import Modal, { ModalField, inputClass } from "@/components/crm/Modal";
import { AUTH_LABELS } from "@/lib/connectorConstants";

/**
 * Connector setup dialog, laid out like the connector dialogs on hosted
 * assistants: server URL, authentication choice, credentials, then connect.
 */
export default function ConnectorDialog({ connector, onClose, onSave }) {
  // Providers that only return sign-in to their own hosted assistants can't use
  // the browser flow from here, so they go straight to the token path.
  const oauthSupported = connector.oauthSupported !== false;
  const [serverUrl, setServerUrl] = useState(connector.server_url || connector.defaultServerUrl || "");
  const [authType, setAuthType] = useState(
    connector.auth_type === "oauth" && !oauthSupported
      ? "bearer"
      : connector.auth_type || connector.defaultAuthType || "oauth",
  );
  const [accessToken, setAccessToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setError("");
    if (!/^https?:\/\/[^\s]+$/i.test(serverUrl.trim())) {
      setError("Enter the connector URL, starting with https://");
      return;
    }
    setSaving(true);
    try {
      await onSave({ key: connector.key, serverUrl: serverUrl.trim(), authType, accessToken });
    } catch (err) {
      setError(err.message || "Could not save the connector.");
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Configure ${connector.label}`}
      onClose={onClose}
      onSave={submit}
      saving={saving}
      saveLabel={authType === "oauth" ? "Save & connect" : "Save & test"}
    >
      {error && <p className="crm-field-err" role="alert" style={{ marginBottom: 12 }}>{error}</p>}

      <ModalField label="Connector URL" required>
        <input
          className={inputClass}
          value={serverUrl}
          onChange={(e) => setServerUrl(e.target.value)}
          placeholder="https://example.com/mcp"
          autoComplete="off"
        />
      </ModalField>

      <ModalField label="Authentication">
        <select className={inputClass} value={authType} onChange={(e) => setAuthType(e.target.value)}>
          {oauthSupported && <option value="oauth">{AUTH_LABELS.oauth}</option>}
          <option value="bearer">{AUTH_LABELS.bearer}</option>
          <option value="none">{AUTH_LABELS.none}</option>
        </select>
      </ModalField>

      {!oauthSupported && connector.oauthNote && (
        <p style={{ color: "var(--mut)", fontSize: 12, margin: "0 0 4px", lineHeight: 1.5 }}>
          {connector.oauthNote}
        </p>
      )}

      {authType === "oauth" && (
        <p style={{ color: "var(--mut)", fontSize: 12, margin: "0 0 4px", lineHeight: 1.5 }}>
          {connector.oauthNote
            ? connector.oauthNote
            : connector.has_token
              ? `Already connected${connector.account_label ? ` as ${connector.account_label}` : ""}. Saving again asks ${connector.label} for a fresh sign-in.`
              : `You'll be sent to ${connector.label} to sign in and approve access, then brought back here.`}
        </p>
      )}

      {authType === "bearer" && (
        <ModalField label="Access token">
          <input
            className={inputClass}
            type="password"
            value={accessToken}
            onChange={(e) => setAccessToken(e.target.value)}
            placeholder={connector.has_token ? "Saved — leave blank to keep it" : "Paste the access token"}
            autoComplete="off"
          />
          <span style={{ display: "block", fontSize: 11, color: "var(--mut)", marginTop: 4 }}>
            {connector.tokenHint}{" "}
            {connector.tokenUrl && (
              <a href={connector.tokenUrl} target="_blank" rel="noreferrer">Create a token ↗</a>
            )}
          </span>
        </ModalField>
      )}

      {connector.docsUrl && (
        <p style={{ color: "var(--mut)", fontSize: 12, margin: "4px 0 0" }}>
          Where to find it: <a href={connector.docsUrl} target="_blank" rel="noreferrer">{connector.docsUrl}</a>
        </p>
      )}
    </Modal>
  );
}
