-- Add backend and deployment fields to projects.
alter table public.projects
	add column if not exists backend text,
	add column if not exists deployment text;
