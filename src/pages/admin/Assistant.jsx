import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCrm } from "@/lib/CrmContext";
import { canAccess } from "@/lib/crmConstants";
import { supabase } from "@/utils/supabase";

const SUGGESTIONS = [
  "How many projects do we have?",
  "Which integrations are connected?",
  "List our clients",
  "Add a project for a new website",
];

export default function Assistant() {
  const { member } = useCrm();
  const navigate = useNavigate();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const logRef = useRef(null);

  useEffect(() => {
    if (member && !canAccess(member.role, "assistant")) {
      navigate("/admin", { replace: true });
    }
  }, [member, navigate]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages, busy]);

  const send = async (value) => {
    const content = (value ?? input).trim();
    if (!content || busy) return;
    const next = [...messages, { role: "user", content }];
    setMessages(next);
    setInput("");
    setBusy(true);
    setError("");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-assistant`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
        body: JSON.stringify({
          messages: next.map(({ role, content: text }) => ({ role, content: text })),
        }),
      });
      const result = await res.json();
      if (!res.ok || result.error) throw new Error(result.error || `The assistant returned ${res.status}.`);
      setMessages([
        ...next,
        { role: "assistant", content: result.reply || "Done.", actions: result.actions || [] },
      ]);
    } catch (err) {
      setError(err.message || "Could not reach the assistant.");
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setMessages([]);
    setError("");
    setInput("");
  };

  return (
    <>
      <div className="crm-top">
        <div>
          <h1>AI <em>ASSISTANT</em></h1>
          <div className="crm-sub">Ask about clients, projects and integrations — or tell it to add, edit or delete a project.</div>
        </div>
        {messages.length > 0 && (
          <button className="crm-b crm-b--g" onClick={reset} disabled={busy}>New chat</button>
        )}
      </div>

      <div className="crm-card crm-assistant">
        <div className="crm-chat" ref={logRef}>
          {messages.length === 0 && !busy && (
            <div className="crm-chat-empty">
              <p>Try one of these:</p>
              <div className="crm-chips" style={{ margin: 0 }}>
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => send(s)}>{s}</button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <div key={i} className={`crm-msg ${m.role === "user" ? "crm-msg--me" : "crm-msg--bot"}`}>
              <div className="crm-msg-b">{m.content}</div>
              {!!m.actions?.length && (
                <div className="crm-msg-acts">
                  {m.actions.map((a, j) => (
                    <span key={j} className={`crm-pill ${a.ok ? "ok" : "warn"}`}>
                      {a.ok ? "✓" : "⚠"} {a.summary || a.tool}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}

          {busy && (
            <div className="crm-msg crm-msg--bot">
              <div className="crm-msg-b">Thinking…</div>
            </div>
          )}
        </div>

        {error && <p className="crm-field-err" role="alert">{error}</p>}

        <form
          className="crm-chat-form"
          onSubmit={(e) => { e.preventDefault(); send(); }}
        >
          <textarea
            className="crm-input"
            rows={2}
            placeholder="Ask the assistant or describe a task…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <button className="crm-b" type="submit" disabled={busy || !input.trim()}>
            {busy ? "…" : "Send"}
          </button>
        </form>
      </div>
    </>
  );
}
