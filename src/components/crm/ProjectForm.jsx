import { ModalField, inputClass } from "@/components/crm/Modal";
import FileUpload from "@/components/crm/FileUpload";
import { PROJECT_TYPES } from "@/lib/crmConstants";

export const PLATFORMS = ["Base44", "Base Code", "Claude", "Gemini", "Other"];
export const BACKENDS = ["Base44", "Supabase", "Local", "Other"];
export const DEPLOYMENTS = ["Base44", "Netlify", "Vercel", "Cloudflare", "Other"];
export const LOGIN_METHODS = [
  { value: "password", label: "Email & password" },
  { value: "google", label: "Google" },
];

export const emptyProjectForm = () => ({
  name: "",
  type: "Website",
  description: "",
  image: "",
  goals: "",
  tasks: "",
  budget: 0,
  client_id: "",
  platform: "",
  backend: "",
  deployment: "",
  login_method: "password",
  login_email: "",
  login_password: "",
  workspace_name: "",
  app_url: "",
});

export const projectToForm = (project) => ({
  name: project.name || "",
  type: project.type || "Website",
  description: project.description || "",
  image: project.image || "",
  goals: project.goals || "",
  tasks: (project.tasks || []).map((t) => t.title).join("\n"),
  budget: project.budget ?? 0,
  client_id: project.client_id || "",
  platform: project.platform || "",
  backend: project.backend || "",
  deployment: project.deployment || "",
  login_method: project.login_method || "password",
  login_email: project.login_email || "",
  login_password: project.login_password || "",
  workspace_name: project.workspace_name || "",
  app_url: project.app_url || "",
});

// Maps an assistant project draft onto the same form the projects page uses.
export const projectDraftToForm = (draft = {}, clientId = "") => ({
  ...emptyProjectForm(),
  name: draft.name || "",
  type: draft.type || "Website",
  description: draft.description || "",
  goals: draft.goals || "",
  tasks: Array.isArray(draft.tasks) ? draft.tasks.join("\n") : "",
  budget: draft.budget ?? 0,
  client_id: clientId,
  platform: draft.platform || "",
  backend: draft.backend || "",
  deployment: draft.deployment || "",
  workspace_name: draft.workspace_name || "",
  app_url: draft.app_url || "",
});

export const formToTasks = (tasksText, existing = []) =>
  (tasksText || "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((title) => ({
      title,
      done: existing.some((t) => t.title === title && t.done),
    }));

export const validateProjectForm = (form, kind) => {
  const errors = {};
  if (!form.name?.trim()) errors.name = "Project name is required";
  if (kind === "client" && !form.client_id) errors.client_id = "Select a client";
  return errors;
};

export const projectPayload = (form, kind, existingTasks = []) => ({
  name: form.name.trim(),
  kind,
  client_id: kind === "client" ? form.client_id : "",
  type: form.type,
  description: form.description,
  image: form.image,
  goals: form.goals,
  tasks: formToTasks(form.tasks, existingTasks),
  budget: Number(form.budget) || 0,
  platform: form.platform || "",
  backend: form.backend || "",
  deployment: form.deployment || "",
  login_method: form.login_method || "password",
  login_email: form.login_email || "",
  login_password: form.login_method === "google" ? "" : (form.login_password || ""),
  workspace_name: form.workspace_name || "",
  app_url: form.app_url || "",
});

export default function ProjectFormFields({ form, setForm, errors = {}, kind, clients = [] }) {
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <>
      {kind === "client" && (
        <ModalField label="Client" required error={errors.client_id}>
          <select className={inputClass} value={form.client_id} onChange={set("client_id")}>
            <option value="">Select a client…</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.company_name}</option>
            ))}
          </select>
        </ModalField>
      )}
      <ModalField label="Project name" required error={errors.name}>
        <input className={inputClass} value={form.name} onChange={set("name")} />
      </ModalField>
      <ModalField label="Type">
        <select className={inputClass} value={form.type} onChange={set("type")}>
          {PROJECT_TYPES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </ModalField>
      <ModalField label="Scope / description">
        <textarea className={inputClass} rows={3} value={form.description} onChange={set("description")} />
      </ModalField>
      <FileUpload label="Project image" accept="image/*" value={form.image} onChange={(v) => setForm({ ...form, image: v })} bucketName="project-images" />
      <ModalField label="Goals (one per line)">
        <textarea className={inputClass} rows={3} value={form.goals} onChange={set("goals")} />
      </ModalField>
      <ModalField label="Tasks (one per line)">
        <textarea className={inputClass} rows={3} value={form.tasks} onChange={set("tasks")} />
      </ModalField>
      <ModalField label="Budget (R)">
        <input className={inputClass} type="number" min="0" value={form.budget} onChange={set("budget")} />
      </ModalField>
      <ModalField label="Platform">
        <select className={inputClass} value={form.platform} onChange={set("platform")}>
          <option value="">Select a platform…</option>
          {form.platform && !PLATFORMS.includes(form.platform) && (
            <option value={form.platform}>{form.platform}</option>
          )}
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </ModalField>
      <ModalField label="Backend">
        <select className={inputClass} value={form.backend} onChange={set("backend")}>
          <option value="">Select a backend…</option>
          {BACKENDS.map((b) => (
            <option key={b} value={b}>{b}</option>
          ))}
        </select>
      </ModalField>
      <ModalField label="Deployment">
        <select className={inputClass} value={form.deployment} onChange={set("deployment")}>
          <option value="">Select a deployment…</option>
          {DEPLOYMENTS.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
      </ModalField>
      <ModalField label="Login method">
        <select className={inputClass} value={form.login_method} onChange={set("login_method")}>
          {LOGIN_METHODS.map((m) => (
            <option key={m.value} value={m.value}>{m.label}</option>
          ))}
        </select>
      </ModalField>
      <ModalField label={form.login_method === "google" ? "Google account email" : "Login email"}>
        <input className={inputClass} type="email" value={form.login_email} onChange={set("login_email")} />
      </ModalField>
      {form.login_method !== "google" && (
        <ModalField label="Login password">
          <input
            className={inputClass}
            type="password"
            autoComplete="new-password"
            value={form.login_password}
            onChange={set("login_password")}
          />
        </ModalField>
      )}
      <ModalField label="Workspace name">
        <input className={inputClass} value={form.workspace_name} onChange={set("workspace_name")} placeholder="e.g. my-team" />
      </ModalField>
      <ModalField label="App URL">
        <input className={inputClass} type="url" value={form.app_url} onChange={set("app_url")} placeholder="https://your-app.example.com" />
      </ModalField>
    </>
  );
}
