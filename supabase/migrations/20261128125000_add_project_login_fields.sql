-- Add login details to projects.
alter table public.projects
	add column if not exists login_email text,
	add column if not exists login_password text,
	add column if not exists login_method text not null default 'password';
