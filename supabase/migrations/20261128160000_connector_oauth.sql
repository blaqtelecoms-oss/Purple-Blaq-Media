-- Sign-in (OAuth) support for admin connectors.
--
-- Connectors can now authenticate the way hosted assistants do: the admin
-- clicks Connect, approves access on the provider, and the provider hands back
-- tokens. Pending sign-in attempts (PKCE verifier + registered client) live in
-- their own table, service-role only, and are deleted once used.

alter table public.integration_connectors
	drop constraint if exists integration_connectors_auth_type_check;

alter table public.integration_connectors
	add constraint integration_connectors_auth_type_check
	check (auth_type in ('oauth', 'bearer', 'none'));

alter table public.integration_connectors
	add column if not exists refresh_token text,
	add column if not exists token_expires_at timestamptz,
	add column if not exists oauth_client_id text,
	add column if not exists oauth_client_secret text,
	add column if not exists oauth_token_endpoint text,
	add column if not exists oauth_scope text,
	add column if not exists account_label text;

create table if not exists public.integration_oauth_states (
	state text primary key,
	connector_key text not null,
	server_url text not null,
	redirect_uri text not null,
	client_id text not null,
	client_secret text,
	token_endpoint text not null,
	scope text,
	code_verifier text not null,
	created_date timestamptz not null default now()
);

alter table public.integration_oauth_states enable row level security;
revoke all on public.integration_oauth_states from anon, authenticated;
