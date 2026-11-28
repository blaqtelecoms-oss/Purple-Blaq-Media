import { readableDetail } from "./mcp.ts";

/**
 * Base44 data access for the AI assistant, using the personal access token saved
 * on the Base44 connector. Base44's MCP server only accepts OAuth sign-in, so its
 * REST API is the way in.
 *
 *   GET    /api/apps                                    apps in the workspace
 *   GET    /api/apps/{app}/entity-schemas                entity names and fields
 *   GET    /api/apps/{app}/entities/{entity}?limit=n     records
 *   POST   /api/apps/{app}/entities/{entity}             create a record
 *   PUT    /api/apps/{app}/entities/{entity}/{id}        update a record
 *   DELETE /api/apps/{app}/entities/{entity}/{id}        delete a record
 */

const API = "https://app.base44.com";
const MAX_ROWS = 50;

type Args = Record<string, unknown>;

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export const BASE44_TOOLS = [
  {
    type: "function",
    function: {
      name: "base44_list_apps",
      description: "List the apps in the connected Base44 workspace, with each app's id, name and description.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "base44_list_entities",
      description: "List one Base44 app's entities (its data collections) and the fields each entity has. Pass the app id or name.",
      parameters: {
        type: "object",
        properties: { app: { type: "string", description: "Base44 app id or name." } },
        required: ["app"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "base44_records",
      description:
        "Read or change records in a Base44 app entity. action=list returns records; create, update and delete write real data, so only use them when the user asked for that change.",
      parameters: {
        type: "object",
        properties: {
          app: { type: "string", description: "Base44 app id or name." },
          entity: { type: "string", description: "Entity name, e.g. Customer." },
          action: { type: "string", enum: ["list", "create", "update", "delete"], description: "Defaults to list." },
          id: { type: "string", description: "Record id, required for update and delete." },
          data: { type: "object", description: "Field values to write for create and update." },
          limit: { type: "integer", description: "Maximum records to return for list. Default 20." },
          filter: { type: "object", description: "Optional field filters for list, e.g. {\"status\":\"open\"}." },
        },
        required: ["app", "entity"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "base44_api",
      description:
        "Call any other Base44 API path with the saved token, e.g. GET /api/apps/{app_id} for an app's details or POST /api/apps/{app_id}/functions/{name} to run a backend function.",
      parameters: {
        type: "object",
        properties: {
          method: { type: "string", enum: ["GET", "POST", "PUT", "DELETE"], description: "Defaults to GET." },
          path: { type: "string", description: "Path starting with /api/, e.g. /api/apps." },
          body: { type: "object", description: "JSON body for POST and PUT." },
        },
        required: ["path"],
      },
    },
  },
];

async function call(token: string, path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await fetch(`${API}${path}`, {
    method: init.method || "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let payload: any = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { ok: response.ok, status: response.status, payload };
}

function failure(status: number, payload: any) {
  const reason = payload?.message || payload?.error || payload?.error_type || (typeof payload === "string" ? payload : "");
  return { ok: false, error: readableDetail(String(reason || `Base44 answered HTTP ${status}.`)) };
}

async function loadApps(token: string) {
  const res = await call(token, "/api/apps");
  if (!res.ok) return { ok: false as const, ...failure(res.status, res.payload) };
  const apps = Array.isArray(res.payload)
    ? res.payload.map((app: any) => ({
      id: app.id,
      name: app.name,
      description: app.user_description || "",
      updated: app.updated_date,
    }))
    : [];
  return { ok: true as const, apps };
}

async function resolveApp(token: string, key: unknown) {
  const wanted = str(key).toLowerCase();
  if (!wanted) return { ok: false as const, error: "Pass the Base44 app id or name." };
  const list = await loadApps(token);
  if (!list.ok) return list;
  const apps = list.apps;
  const app = apps.find((item) => item.id === wanted)
    || apps.find((item) => (item.name || "").toLowerCase() === wanted)
    || apps.find((item) => (item.name || "").toLowerCase().includes(wanted));
  if (!app) {
    return { ok: false as const, error: `No Base44 app matches "${str(key)}". Apps: ${apps.slice(0, 15).map((a) => a.name).join(", ")}` };
  }
  return { ok: true as const, app };
}

export async function runBase44Tool(token: string, name: string, args: Args) {
  switch (name) {
    case "base44_list_apps": {
      const list = await loadApps(token);
      if (!list.ok) return list;
      return { ok: true, summary: `${list.apps.length} Base44 apps`, data: list.apps };
    }

    case "base44_list_entities": {
      const found = await resolveApp(token, args.app);
      if (!found.ok) return found;
      const res = await call(token, `/api/apps/${found.app.id}/entity-schemas`);
      if (!res.ok) return failure(res.status, res.payload);
      const schemas = Array.isArray(res.payload?.schemas) ? res.payload.schemas : [];
      return {
        ok: true,
        summary: `${found.app.name}: ${schemas.length} entities`,
        data: schemas.map((schema: any) => ({
          entity: schema.entity_name,
          fields: Object.keys(schema.entity_schema?.properties || {}),
          required: schema.entity_schema?.required || [],
        })),
      };
    }

    case "base44_records": {
      const found = await resolveApp(token, args.app);
      if (!found.ok) return found;
      const entity = str(args.entity);
      if (!entity) return { ok: false, error: "Pass the entity name." };
      const base = `/api/apps/${found.app.id}/entities/${encodeURIComponent(entity)}`;
      const action = str(args.action) || "list";

      if (action === "list") {
        const params = new URLSearchParams();
        params.set("limit", String(Math.min(Number(args.limit) || 20, MAX_ROWS)));
        const filter = args.filter && typeof args.filter === "object" ? args.filter as Record<string, unknown> : {};
        for (const [field, value] of Object.entries(filter)) {
          if (value !== undefined && value !== null && str(value) !== "") params.set(field, str(value));
        }
        const res = await call(token, `${base}?${params.toString()}`);
        if (!res.ok) return failure(res.status, res.payload);
        const rows = Array.isArray(res.payload) ? res.payload : [];
        return { ok: true, summary: `${rows.length} ${entity} record${rows.length === 1 ? "" : "s"} in ${found.app.name}`, data: rows };
      }

      if (action === "create") {
        const data = args.data && typeof args.data === "object" ? args.data : null;
        if (!data) return { ok: false, error: "Pass the field values in data." };
        const res = await call(token, base, { method: "POST", body: data });
        if (!res.ok) return failure(res.status, res.payload);
        return { ok: true, summary: `Created a ${entity} record in ${found.app.name}`, data: res.payload };
      }

      const id = str(args.id);
      if (!id) return { ok: false, error: `Pass the record id to ${action}.` };

      if (action === "update") {
        const data = args.data && typeof args.data === "object" ? args.data : null;
        if (!data) return { ok: false, error: "Pass the field values in data." };
        const res = await call(token, `${base}/${encodeURIComponent(id)}`, { method: "PUT", body: data });
        if (!res.ok) return failure(res.status, res.payload);
        return { ok: true, summary: `Updated ${entity} ${id} in ${found.app.name}`, data: res.payload };
      }

      if (action === "delete") {
        const res = await call(token, `${base}/${encodeURIComponent(id)}`, { method: "DELETE" });
        if (!res.ok) return failure(res.status, res.payload);
        return { ok: true, summary: `Deleted ${entity} ${id} in ${found.app.name}`, data: { id } };
      }

      return { ok: false, error: `Unknown action "${action}". Use list, create, update or delete.` };
    }

    case "base44_api": {
      const path = str(args.path);
      if (!path.startsWith("/api/")) return { ok: false, error: "The path must start with /api/." };
      const res = await call(token, path, {
        method: str(args.method).toUpperCase() || "GET",
        body: args.body && typeof args.body === "object" ? args.body : undefined,
      });
      if (!res.ok) return failure(res.status, res.payload);
      return { ok: true, summary: `${str(args.method).toUpperCase() || "GET"} ${path}`, data: res.payload };
    }

    default:
      return { ok: false, error: `Unknown Base44 tool "${name}".` };
  }
}
