-- F.R.I. Marketing site analytics
-- Reserved migration block: 500-599 (400-499 is cmc-mastermind's; see the "400+ reserved for any
-- future repo" note in TAE_Supabase_Database_Audit.md — record this block there too).
--
-- Run in the Supabase SQL Editor for the shared TAE project (zbwcyjhczzgowmjzgsim). After running,
-- add "fri" to Project Settings -> API -> Exposed schemas (PostgREST config, not settable from SQL).

create schema if not exists fri;

-- First-party, cookie-less site analytics. The F.R.I. site is a single page with one goal (get
-- someone to email Jim), so events are just: page views, contact-button clicks, which sections a
-- visitor scrolled to, and time on page.
create table if not exists fri.events (
  id bigint generated always as identity primary key,
  event_type text not null
    check (event_type in ('page_view', 'cta_click', 'section_view', 'time_on_page')),
  label text,
  path text,
  session_id text,
  referrer text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  device_type text,
  country text,
  region text,
  city text,
  duration_ms int,
  created_at timestamptz not null default now()
);

create index if not exists events_created_at_idx on fri.events (created_at desc);
create index if not exists events_type_idx on fri.events (event_type);
create index if not exists events_session_idx on fri.events (session_id);

alter table fri.events enable row level security;
-- No policies for anon/authenticated: only the site's own Vercel functions touch this, using the
-- service_role key (bypasses RLS). Default-deny for everything else.

grant usage on schema fri to service_role;
grant all on all tables in schema fri to service_role;
grant all on all sequences in schema fri to service_role;
alter default privileges in schema fri grant all on tables to service_role;
alter default privileges in schema fri grant all on sequences to service_role;

notify pgrst, 'reload schema';
