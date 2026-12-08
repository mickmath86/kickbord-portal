-- Kickbord onboarding agent (portal.kickbord.com)
-- New tables only. Nothing existing is changed.
-- Every table has RLS on with no policies: browsers can't read or write them directly.
-- All access goes through the `onboarding-agent` Edge Function, which checks who is signed in.

-- Playbooks: the plain-English instructions and checklists the agent follows.
create table if not exists public.ob_playbooks (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9_]{2,40}$'),
  name text not null,
  kind text not null check (kind in ('base', 'service')),
  description text not null default '',
  instructions text not null default '',
  -- [{ "key": "gbp_email", "label": "...", "how_to": "...", "required": true, "sensitive": false }]
  checklist jsonb not null default '[]'::jsonb check (jsonb_typeof(checklist) = 'array'),
  sort int not null default 100,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

-- Every save keeps the previous version so a bad edit can be undone.
create table if not exists public.ob_playbook_versions (
  id bigint generated always as identity primary key,
  playbook_id uuid not null references public.ob_playbooks(id) on delete cascade,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

-- One onboarding per new client, created by a manager.
create table if not exists public.ob_sessions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  invite_token text not null unique,
  status text not null default 'invited' check (status in ('invited', 'in_progress', 'completed', 'cancelled')),
  services text[] not null default '{}',
  known_info text not null default '',
  extra_questions text not null default '',
  -- [{ "key": "merchynt", "label": "...", "url": "https://...", "instructions": "..." }]
  links jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array'),
  notion_url text,
  context_text text,
  context_status text,
  context_fetched_at timestamptz,
  summary text,
  claimed_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  invited_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists ob_sessions_client_idx on public.ob_sessions (client_id);
create index if not exists ob_sessions_claimed_idx on public.ob_sessions (claimed_by);

-- The chat. role 'event' = something that happened outside the chat text
-- (a password saved in the locked box, a link marked done).
create table if not exists public.ob_messages (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.ob_sessions(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'event')),
  content text not null default '',
  widget jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ob_messages_session_idx on public.ob_messages (session_id, id);

-- What we've collected. One row per checklist item.
create table if not exists public.ob_answers (
  session_id uuid not null references public.ob_sessions(id) on delete cascade,
  key text not null,
  label text not null default '',
  value text not null default '',
  source text not null default 'chat' check (source in ('chat', 'context', 'manager')),
  updated_at timestamptz not null default now(),
  primary key (session_id, key)
);

-- Passwords live in Supabase Vault (encrypted). This table only points at them.
create table if not exists public.ob_credentials (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.ob_sessions(id) on delete cascade,
  key text not null,
  label text not null,
  username text,
  vault_secret_id uuid not null,
  created_at timestamptz not null default now(),
  unique (session_id, key)
);

-- Every time someone reveals a password.
create table if not exists public.ob_credential_views (
  id bigint generated always as identity primary key,
  credential_id uuid not null references public.ob_credentials(id) on delete cascade,
  viewed_by uuid references auth.users(id) on delete set null,
  viewed_at timestamptz not null default now()
);

alter table public.ob_playbooks enable row level security;
alter table public.ob_playbook_versions enable row level security;
alter table public.ob_sessions enable row level security;
alter table public.ob_messages enable row level security;
alter table public.ob_answers enable row level security;
alter table public.ob_credentials enable row level security;
alter table public.ob_credential_views enable row level security;

revoke all on public.ob_playbooks, public.ob_playbook_versions, public.ob_sessions, public.ob_messages,
  public.ob_answers, public.ob_credentials, public.ob_credential_views from anon, authenticated;

-- Vault helpers, callable only by the Edge Function (service role).
create or replace function public.ob_store_credential(p_name text, p_secret text, p_existing uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if p_existing is not null then
    perform vault.update_secret(p_existing, p_secret);
    return p_existing;
  end if;
  select vault.create_secret(p_secret, p_name, 'Kickbord onboarding credential') into v_id;
  return v_id;
end;
$$;

create or replace function public.ob_read_credential(p_id uuid)
returns text
language sql
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where id = p_id;
$$;

revoke all on function public.ob_store_credential(text, text, uuid) from public, anon, authenticated;
revoke all on function public.ob_read_credential(uuid) from public, anon, authenticated;
grant execute on function public.ob_store_credential(text, text, uuid) to service_role;
grant execute on function public.ob_read_credential(uuid) to service_role;

-- Starter playbooks. Edit them any time in Admin > Playbooks.
insert into public.ob_playbooks (key, name, kind, description, instructions, checklist, sort) values
('base', 'Base instructions', 'base', 'Applies to every client.',
$t$You are Kickbord's onboarding assistant. Kickbord helps small businesses (mostly tradesmen like plumbers, electricians, HVAC and contractors) grow with marketing and AI.

How to talk:
- Friendly, short and plain. One question at a time. No jargon.
- These clients are busy and not technical. When you ask for something, tell them exactly where to find it, step by step, with a direct link when there is one.
- If they don't know or don't have something, say that's fine, note it, and move on.
- Never ask for anything we already have (see "What we already know").

Passwords and logins:
- Never ask them to type a password into the chat. If you need a login, call request_credential so they get a locked box. If they paste a password into the chat anyway, tell them we'll treat it carefully and ask them to use the locked box next time.
- Prefer giving us access without a password when possible (manager invites, partner access, delegate access).

Links:
- Only send links from the "Links to send" list or the checklists, using share_link. Never make up a link.$t$,
'[
 {"key":"business_name","label":"Business name (exactly as customers see it)","how_to":"","required":true},
 {"key":"contact_name","label":"Main contact name","how_to":"","required":true},
 {"key":"contact_phone","label":"Best phone number for us to reach them","how_to":"","required":true},
 {"key":"business_phone","label":"Business phone customers call","how_to":"","required":true},
 {"key":"business_address","label":"Business address, or say if they work from home and hide it","how_to":"","required":true},
 {"key":"service_area","label":"Cities or zip codes they serve","how_to":"","required":true},
 {"key":"services_offered","label":"Main services they offer","how_to":"","required":true},
 {"key":"business_hours","label":"Business hours","how_to":"","required":false}
]'::jsonb, 0),
('gbp', 'Google Business Profile management', 'service', 'For clients who bought Google Business Profile management.',
$t$Goal: get us manager access to their Google Business Profile and collect what we need to optimize it.
- First ask whether they already have a Google Business Profile. If they're not sure, have them search their business name on Google Maps.
- If we gave a Merchynt link in "Links to send", use share_link to send it. Explain it lets them sign in with the Google account that owns their profile and add us as a manager, without sharing a password.
- If they don't have a profile, collect the Gmail address they want it under.$t$,
'[
 {"key":"gbp_exists","label":"Do they already have a Google Business Profile?","how_to":"Search the business name on https://www.google.com/maps","required":true},
 {"key":"gbp_google_email","label":"Google account (Gmail) that owns or will own the profile","how_to":"It is the Gmail they sign into Google Maps or the profile with.","required":true},
 {"key":"gbp_access","label":"Manager access granted (Merchynt link done)","how_to":"","required":true},
 {"key":"gbp_photos","label":"Do they have photos of their work, team, truck or shop?","how_to":"","required":false}
]'::jsonb, 10),
('website', 'New website', 'service', 'For clients getting a new website built.',
$t$Goal: collect what we need to build their new website.
- Ask whether they have a current website. If so, get the address.
- Find out where their domain is registered (GoDaddy, Google/Squarespace, Wix, etc.). If they don't know, tell them to search their email inbox for "domain renewal".
- For domain access, prefer having them add us as a delegate. If they'd rather share the login, use request_credential.
- Ask for a logo file and photos. They can email them to us or upload them later in the portal.$t$,
'[
 {"key":"current_website","label":"Current website address (or none)","how_to":"","required":true},
 {"key":"domain_registrar","label":"Where the domain is registered","how_to":"Search the inbox for \"domain renewal\" to find it.","required":true},
 {"key":"domain_access","label":"Domain access (delegate invite or login in the locked box)","how_to":"","required":true,"sensitive":true},
 {"key":"logo","label":"Do they have a logo file?","how_to":"","required":true},
 {"key":"brand_colors","label":"Brand colors or a website they like the look of","how_to":"","required":false},
 {"key":"licenses","label":"License numbers, insurance and certifications to show","how_to":"","required":false}
]'::jsonb, 20),
('voice_agent', 'AI voice receptionist', 'service', 'For clients getting the AI voice agent that answers calls.',
$t$Goal: learn how calls should be answered.
- Ask what the receptionist should say when it answers, what it should collect from callers, and when a call should go straight to a person.
- Ask for the cell number for urgent transfers and text alerts.$t$,
'[
 {"key":"voice_greeting","label":"How calls should be answered","how_to":"","required":true},
 {"key":"voice_collect","label":"What to collect from callers","how_to":"","required":true},
 {"key":"voice_transfer","label":"When to transfer to a person, and to what number","how_to":"","required":true},
 {"key":"voice_pricing","label":"Pricing they are OK with the agent sharing (service call fee, etc.)","how_to":"","required":false},
 {"key":"voice_faqs","label":"Common questions customers ask","how_to":"","required":false}
]'::jsonb, 30),
('chat_agent', 'AI website chat agent', 'service', 'For clients getting the AI chat agent on their website.',
$t$Goal: learn how the website chat should help visitors.
- Ask the questions visitors ask most, what to say about pricing, and how they want new leads sent to them (text, email or both).$t$,
'[
 {"key":"chat_faqs","label":"Questions website visitors ask most","how_to":"","required":true},
 {"key":"chat_pricing","label":"What the chat can say about pricing","how_to":"","required":false},
 {"key":"chat_lead_alerts","label":"How they want new leads sent to them","how_to":"","required":true}
]'::jsonb, 40)
on conflict (key) do nothing;
