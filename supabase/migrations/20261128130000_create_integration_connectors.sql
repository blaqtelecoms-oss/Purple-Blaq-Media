-- Admin connectors: configure and connect external platforms (Supabase MCP, Base44 MCP)
-- the way hosted assistants do it — a connector URL plus an authentication choice.
--
-- Credentials live only in this table. RLS is enabled with no policies and the
-- browser roles are revoked, so only the service role (admin-integrations edge
-- function) can read or write them.

create table public.integration_connectors (
	id text primary key default gen_random_uuid()::text,
	key text not null unique,
	label text not null,
	server_url text not null,
	auth_type text not null default 'none' check (auth_type in ('bearer', 'none')),
	access_token text,
	status text not null default 'disconnected' check (status in ('connected', 'disconnected', 'error')),
	status_detail text,
	server_info jsonb not null default '{}'::jsonb,
	tool_names text[] not null default '{}',
	last_checked_at timestamptz,
	created_date timestamptz not null default now(),
	updated_date timestamptz not null default now(),
	created_by_id text,
	created_by text
);

alter table public.integration_connectors enable row level security;
revoke all on public.integration_connectors from anon, authenticated;
