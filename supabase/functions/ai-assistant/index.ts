import { authorizeCrmRequest, createServiceClient } from "../_shared/auth.ts";
import { jsonResponse, optionsResponse } from "../_shared/cors.ts";
import { loadConnectorRuntime, runConnectorTool } from "../_shared/connections.ts";

/**
 * CRM AI assistant.
 *
 * POST { messages: [{ role: "user" | "assistant", content: string }] }
 *   - Authenticated CRM user with project rights (Admin, Development, Marketing).
 *   - Also callable with the service role key for internal automation.
 *
 * Runs Cloudflare Workers AI with tool calling so the assistant can answer
 * questions about the CRM and add, edit or delete projects.
 */

const MODEL = "@cf/openai/gpt-oss-120b";
const MAX_STEPS = 8;
const ALLOWED_ROLES = ["Admin", "Development", "Marketing"];

const SYSTEM_PROMPT = `You are the Purple Blaq Media CRM assistant. You help the team run the agency CRM: clients, projects, marketing and integrations.

Rules:
- Use the tools for every fact about the CRM. Never invent project names, ids, budgets or counts.
- To change data, call the matching tool, then report exactly what changed.
- To add a project, call propose_project so the new-project form opens pre-filled for the user to review and save. Only call create_project when the user explicitly asks to save it directly, or says the details come from another system (for example Supabase or Base44).
- Only delete a project when the user explicitly asks to delete that project. Match the project by name or id from a tool result first.
- Money is South African rand (R). Keep answers short and concrete. Use plain text, no markdown tables.

Live systems are wired in through the admin connections:
- supabase_* tools act on the connected Supabase project. list_tables shows the schema, execute_sql runs any SQL for reads and writes, apply_migration changes the schema.
- base44_* tools act on the connected Base44 workspace: base44_list_apps, base44_list_entities, base44_records (list, create, update, delete) and base44_api for any other endpoint.
- Both change real data. Read first to confirm the app, table, entity or record id, then make only the change the user asked for. Never delete or overwrite data the user did not name, and say which system you changed.`;

const PROJECT_TOOL_PROPERTIES = {
  name: { type: "string", description: "Project name." },
  client: { type: "string", description: "Client company name, if this is a client project." },
  kind: { type: "string", enum: ["client", "internal"], description: "Defaults to client." },
  type: { type: "string", description: "Website, WebApp, Workflow System, Marketing, Branding or Other." },
  description: { type: "string", description: "Scope / description." },
  budget: { type: "number", description: "Budget in rand." },
  platform: { type: "string", description: "Base44, Base Code, Claude, Gemini or Other." },
  backend: { type: "string", description: "Base44, Supabase, Local or Other." },
  deployment: { type: "string", description: "Base44, Netlify, Vercel, Cloudflare or Other." },
  goals: { type: "string", description: "Goals, one per line." },
  tasks: { type: "array", items: { type: "string" }, description: "Task titles." },
  app_url: { type: "string", description: "Live app URL." },
  workspace_name: { type: "string", description: "Workspace or repository name." },
};

const TOOLS = [
  {
    type: "function",
    function: {
      name: "list_projects",
      description: "List CRM projects with client, type, platform, backend, deployment, budget and task progress.",
      parameters: {
        type: "object",
        properties: {
          search: { type: "string", description: "Optional text to match in the project name." },
          kind: { type: "string", enum: ["client", "internal"], description: "Optional project kind filter." },
          limit: { type: "integer", description: "Maximum projects to return. Default 20." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_project",
      description: "Get one project in full by id or by (part of) its name.",
      parameters: {
        type: "object",
        properties: { project: { type: "string", description: "Project id or name." } },
        required: ["project"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_project",
      description:
        "Open the new-project form, pre-filled with these details, so the user can review and save it. Use this whenever the user asks to add or create a project.",
      parameters: { type: "object", properties: PROJECT_TOOL_PROPERTIES, required: ["name"] },
    },
  },
  {
    type: "function",
    function: {
      name: "create_project",
      description:
        "Create a new CRM project directly, without the review form. Only use when the user explicitly asks to save it directly, or says the details come from another system such as Supabase or Base44.",
      parameters: { type: "object", properties: PROJECT_TOOL_PROPERTIES, required: ["name"] },
    },
  },
  {
    type: "function",
    function: {
      name: "update_project",
      description: "Update fields on an existing project. Only the fields you pass are changed.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project id or name." },
          name: { type: "string" },
          client: { type: "string", description: "Client company name." },
          type: { type: "string" },
          description: { type: "string" },
          budget: { type: "number" },
          spent: { type: "number" },
          platform: { type: "string" },
          backend: { type: "string" },
          deployment: { type: "string" },
          goals: { type: "string" },
          tasks: { type: "array", items: { type: "string" }, description: "Replaces the task list; existing done state is kept for matching titles." },
          app_url: { type: "string" },
          workspace_name: { type: "string" },
        },
        required: ["project"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_project",
      description: "Delete a project. Only use when the user explicitly asked to delete it.",
      parameters: {
        type: "object",
        properties: { project: { type: "string", description: "Project id or name." } },
        required: ["project"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_clients",
      description: "List client companies with contact details.",
      parameters: {
        type: "object",
        properties: { search: { type: "string", description: "Optional text to match in the company name." } },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "integration_status",
      description: "Show which integrations are connected (Google, Resend, Supabase, Base44, AI assistant).",
      parameters: { type: "object", properties: {} },
    },
  },
];

type Args = Record<string, unknown>;
type Db = ReturnType<typeof createServiceClient>;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
};

function tasksFrom(list: unknown, previous: { title: string; done?: boolean }[] = []) {
  if (!Array.isArray(list)) return previous;
  return list
    .map((item) => text(item))
    .filter(Boolean)
    .map((title) => ({
      title,
      done: Boolean(previous.find((p) => p.title?.toLowerCase() === title.toLowerCase())?.done),
    }));
}

async function findProject(db: Db, key: unknown) {
  const k = text(key);
  if (!k) return null;
  const byId = await db.from("projects").select("*").eq("id", k).maybeSingle();
  if (byId.data) return byId.data;
  const byName = await db.from("projects").select("*").ilike("name", `%${k}%`).limit(1);
  return byName.data?.[0] || null;
}

async function findClientId(db: Db, name: unknown) {
  const n = text(name);
  if (!n) return undefined;
  const { data } = await db.from("clients").select("id, company_name").ilike("company_name", `%${n}%`).limit(1);
  return data?.[0]?.id;
}

async function runTool(db: Db, name: string, args: Args) {
  switch (name) {
    case "list_projects": {
      let query = db
        .from("projects")
        .select("id,name,kind,type,client_id,platform,backend,deployment,budget,spent,tasks,app_url,created_date")
        .order("created_date", { ascending: false })
        .limit(Math.min(Number(args.limit) || 20, 50));
      const search = text(args.search);
      if (search) query = query.ilike("name", `%${search}%`);
      const kind = text(args.kind);
      if (kind) query = query.eq("kind", kind);
      const { data, error } = await query;
      if (error) return { ok: false, error: error.message };
      const clients = (await db.from("clients").select("id,company_name")).data || [];
      const rows = (data || []).map((p) => ({
        id: p.id,
        name: p.name,
        client: clients.find((c) => c.id === p.client_id)?.company_name || null,
        kind: p.kind,
        type: p.type,
        platform: p.platform,
        backend: p.backend,
        deployment: p.deployment,
        budget: p.budget,
        spent: p.spent,
        tasks: Array.isArray(p.tasks) ? `${p.tasks.filter((t) => t.done).length}/${p.tasks.length} done` : "0 tasks",
      }));
      return { ok: true, summary: `${rows.length} project${rows.length === 1 ? "" : "s"}`, data: rows };
    }

    case "get_project": {
      const project = await findProject(db, args.project);
      if (!project) return { ok: false, error: `No project found for "${text(args.project)}".` };
      const client = project.client_id
        ? (await db.from("clients").select("company_name").eq("id", project.client_id).maybeSingle()).data
        : null;
      return { ok: true, summary: `Loaded "${project.name}"`, data: { ...project, client: client?.company_name || null } };
    }

    case "propose_project": {
      const name = text(args.name);
      if (!name) return { ok: false, error: "A project name is required." };
      return {
        ok: true,
        summary: `Opened the new-project form for "${name}"`,
        draft: {
          name,
          kind: text(args.kind) === "internal" ? "internal" : "client",
          client: text(args.client),
          type: text(args.type) || "Website",
          description: text(args.description),
          goals: text(args.goals),
          tasks: Array.isArray(args.tasks) ? args.tasks.map(text).filter(Boolean) : [],
          budget: num(args.budget) ?? 0,
          platform: text(args.platform),
          backend: text(args.backend),
          deployment: text(args.deployment),
          workspace_name: text(args.workspace_name),
          app_url: text(args.app_url),
        },
        note: "The new-project form is now open for the user to review and save. Do not create the project yourself.",
      };
    }

    case "create_project": {
      const name = text(args.name);
      if (!name) return { ok: false, error: "A project name is required." };
      const clientId = await findClientId(db, args.client);
      const { data, error } = await db
        .from("projects")
        .insert({
          name,
          kind: text(args.kind) === "internal" ? "internal" : "client",
          type: text(args.type) || "Website",
          description: text(args.description),
          goals: text(args.goals),
          tasks: tasksFrom(args.tasks),
          budget: num(args.budget) ?? 0,
          spent: 0,
          platform: text(args.platform),
          backend: text(args.backend),
          deployment: text(args.deployment),
          workspace_name: text(args.workspace_name),
          app_url: text(args.app_url),
          client_id: clientId || null,
        })
        .select("id,name")
        .single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, summary: `Created project "${data.name}"`, data };
    }

    case "update_project": {
      const project = await findProject(db, args.project);
      if (!project) return { ok: false, error: `No project found for "${text(args.project)}".` };
      const patch: Record<string, unknown> = {};
      if (text(args.name)) patch.name = text(args.name);
      if (text(args.type)) patch.type = text(args.type);
      if (args.description !== undefined) patch.description = text(args.description);
      if (args.goals !== undefined) patch.goals = text(args.goals);
      if (args.tasks !== undefined) patch.tasks = tasksFrom(args.tasks, project.tasks || []);
      if (num(args.budget) !== undefined) patch.budget = num(args.budget);
      if (num(args.spent) !== undefined) patch.spent = num(args.spent);
      if (args.platform !== undefined) patch.platform = text(args.platform);
      if (args.backend !== undefined) patch.backend = text(args.backend);
      if (args.deployment !== undefined) patch.deployment = text(args.deployment);
      if (args.app_url !== undefined) patch.app_url = text(args.app_url);
      if (args.workspace_name !== undefined) patch.workspace_name = text(args.workspace_name);
      if (text(args.client)) {
        const clientId = await findClientId(db, args.client);
        if (!clientId) return { ok: false, error: `No client found for "${text(args.client)}".` };
        patch.client_id = clientId;
      }
      if (!Object.keys(patch).length) return { ok: false, error: "No fields to update." };
      const { data, error } = await db.from("projects").update(patch).eq("id", project.id).select("id,name").single();
      if (error) return { ok: false, error: error.message };
      return { ok: true, summary: `Updated project "${data.name}" (${Object.keys(patch).join(", ")})`, data };
    }

    case "delete_project": {
      const project = await findProject(db, args.project);
      if (!project) return { ok: false, error: `No project found for "${text(args.project)}".` };
      const { error } = await db.from("projects").delete().eq("id", project.id);
      if (error) return { ok: false, error: error.message };
      return { ok: true, summary: `Deleted project "${project.name}"`, data: { id: project.id, name: project.name } };
    }

    case "list_clients": {
      let query = db.from("clients").select("id,company_name,contact_person,email,phone").order("company_name");
      const search = text(args.search);
      if (search) query = query.ilike("company_name", `%${search}%`);
      const { data, error } = await query;
      if (error) return { ok: false, error: error.message };
      return { ok: true, summary: `${data?.length || 0} clients`, data: data || [] };
    }

    case "integration_status": {
      const { data, error } = await db.from("integration_connections").select("key,status,account_label");
      if (error) return { ok: false, error: error.message };
      const rows = data || [];
      const connected = rows.filter((r) => r.status === "connected").map((r) => r.account_label || r.key);
      return {
        ok: true,
        summary: `${connected.length} connected integration${connected.length === 1 ? "" : "s"}`,
        data: {
          connections: rows,
          connected,
          ai_assistant: "connected (Cloudflare Workers AI)",
          supabase: "connected (admin level)",
          base44: "connected (admin level)",
        },
      };
    }

    default:
      return { ok: false, error: `Unknown tool "${name}".` };
  }
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return optionsResponse();
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const accountId = Deno.env.get("CLOUDFLARE_ACCOUNT_ID");
  const aiToken = Deno.env.get("CLOUDFLARE_AI_TOKEN");
  if (!accountId || !aiToken) {
    return jsonResponse({ error: "The AI assistant is not configured: set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN." }, 503);
  }

  // CRM users with project rights, or the service role for internal automation.
  const authorization = request.headers.get("Authorization") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const isInternal = Boolean(serviceKey) && authorization === `Bearer ${serviceKey}`;
  if (!isInternal) {
    const auth = await authorizeCrmRequest(request, ALLOWED_ROLES);
    if (auth instanceof Response) return auth;
  }

  let body: { messages?: { role?: string; content?: string }[] };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  const history = (body.messages || [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && text(m.content))
    .slice(-16)
    .map((m) => ({ role: m.role, content: text(m.content) }));

  if (!history.length || history[history.length - 1].role !== "user") {
    return jsonResponse({ error: "Send at least one user message." }, 400);
  }

  const db = createServiceClient();
  // The Supabase and Base44 tools come from the connections saved on the admin
  // integrations page, so the assistant works on whatever those point at.
  const runtime = await loadConnectorRuntime(db);
  const tools = [...TOOLS, ...runtime.tools];
  const messages: Record<string, unknown>[] = [{ role: "system", content: SYSTEM_PROMPT }, ...history];
  const actions: { tool: string; ok: boolean; summary: string }[] = [];
  let projectDraft: Record<string, unknown> | null = null;

  for (let step = 0; step < MAX_STEPS; step++) {
    let aiRes: Response;
    try {
      aiRes = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${aiToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: MODEL,
          messages,
          tools,
          tool_choice: "auto",
          max_tokens: 1024,
          temperature: 0.2,
        }),
      });
    } catch (error) {
      return jsonResponse({ error: `Could not reach Cloudflare Workers AI: ${(error as Error).message}` }, 502);
    }

    if (!aiRes.ok) {
      const detail = await aiRes.text();
      if (aiRes.status === 429) {
        return jsonResponse({ error: "The AI service is busy right now. Please try again in a moment." }, 429);
      }
      return jsonResponse({ error: `Cloudflare Workers AI error (${aiRes.status}): ${detail.slice(0, 300)}` }, 502);
    }

    const payload = await aiRes.json();
    const message = payload?.choices?.[0]?.message;
    if (!message) return jsonResponse({ error: "The AI model returned an empty response." }, 502);

    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    messages.push({
      role: "assistant",
      content: message.content || "",
      ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    });

    if (!toolCalls.length) {
      return jsonResponse({ reply: message.content || "", actions, projectDraft });
    }

    for (const call of toolCalls) {
      const name = call?.function?.name || "";
      let args: Args = {};
      try {
        args = call?.function?.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        args = {};
      }
      const connectorResult = await runConnectorTool(runtime, name, args || {});
      const result: any = connectorResult || await runTool(db, name, args || {});
      actions.push({ tool: name, ok: Boolean(result.ok), summary: result.summary || result.error || "" });
      if (name === "propose_project" && result.ok && result.draft) projectDraft = result.draft;
      const answer = JSON.stringify(result);
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: answer.length > 12_000 ? `${answer.slice(0, 12_000)}…` : answer,
      });
    }
  }

  return jsonResponse({
    reply: "I ran several steps but could not finish that request. Try asking for one change at a time.",
    actions,
    projectDraft,
  });
});
