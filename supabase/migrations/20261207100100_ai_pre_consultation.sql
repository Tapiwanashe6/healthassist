-- =============================================================================
-- Phase 4 · AI pre-consultation. D27–D30, ARCHITECTURE §6.3 and §8.
--
-- * A patient prepares for an upcoming appointment by chatting with an AI
--   assistant, after accepting the current AI processing policy.
-- * Patient actions are SECURITY DEFINER functions that check ownership.
-- * Everything authored by the AI (replies, report versions, urgent flags,
--   usage) is written only by the server with the service role: those
--   functions are not executable by `authenticated`, so a patient cannot
--   forge "AI" content.
-- * Sharing creates a `selected` consent (created_via = report_share) for the
--   appointment's hospital, covering this report only; revoking it removes the
--   doctor's access. Doctors read a shared report only with an open chart
--   session plus that consent (can_view_patient_record). Hospital admins never
--   read any of it (D4).
-- * Messages, report versions, flags and reported items are append-only.
-- =============================================================================

create type public.pre_consultation_status as enum ('in_progress', 'urgent', 'report_ready', 'shared', 'abandoned');
create type public.pre_consultation_role as enum ('patient', 'assistant', 'notice');
create type public.report_author as enum ('ai', 'patient');
create type public.urgent_flag_source as enum ('rule', 'model');
create type public.symptom_severity as enum ('mild', 'moderate', 'severe', 'unknown');

-- -----------------------------------------------------------------------------
-- AI processing consent: the latest action on the CURRENT policy version.
-- -----------------------------------------------------------------------------
create function private.current_ai_policy_id(p_jurisdiction_code char(2))
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id from public.consent_policies p
  where p.kind = 'ai_processing' and p.jurisdiction_code = p_jurisdiction_code
    and p.locale = 'en' and p.effective_from <= now()
  order by p.version desc
  limit 1;
$$;

create function private.has_ai_consent(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select a.action = 'accepted'
    from public.policy_acceptances a
    join public.profiles pr on pr.id = p_user_id
    where a.user_id = p_user_id
      and a.policy_id = private.current_ai_policy_id(pr.jurisdiction_code)
    -- On a tie, a withdrawal wins (fail safe).
    order by a.created_at desc, (a.action = 'withdrawn') desc
    limit 1
  ), false);
$$;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.pre_consultations (
  id                 uuid primary key default gen_random_uuid(),
  patient_id         uuid not null references public.patient_profiles (id) on delete restrict,
  appointment_id     uuid not null references public.appointments (id) on delete restrict,
  hospital_id        uuid not null references public.hospitals (id) on delete restrict,
  locale             text not null default 'en' check (locale in ('en', 'rw')),
  status             public.pre_consultation_status not null default 'in_progress',
  patient_turns      integer not null default 0 check (patient_turns between 0 and 40),
  report_generations integer not null default 0 check (report_generations between 0 and 3),
  intake_state       jsonb not null default '{}'::jsonb check (jsonb_typeof(intake_state) = 'object'),
  model              text,
  prompt_version     text,
  consent_id         uuid references public.sharing_consents (id) on delete restrict,
  shared_report_id   uuid,
  created_by         uuid not null references public.profiles (id),
  started_at         timestamptz not null default now(),
  shared_at          timestamptz,
  updated_at         timestamptz not null default now(),
  constraint pre_consultations_shared_complete
    check ((status = 'shared') = (consent_id is not null and shared_report_id is not null and shared_at is not null))
);

-- One active pre-consultation per appointment.
create unique index pre_consultations_one_per_appointment
  on public.pre_consultations (appointment_id) where status <> 'abandoned';
create index pre_consultations_patient_idx on public.pre_consultations (patient_id);
create index pre_consultations_hospital_idx on public.pre_consultations (hospital_id);
create index pre_consultations_consent_idx on public.pre_consultations (consent_id);
create index pre_consultations_created_by_idx on public.pre_consultations (created_by);

create trigger pre_consultations_set_updated_at
  before update on public.pre_consultations
  for each row execute function private.set_updated_at();
create trigger pre_consultations_no_delete
  before delete on public.pre_consultations
  for each row execute function private.forbid_modification();

create function private.guard_pre_consultation_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.patient_id, new.appointment_id, new.hospital_id, new.locale, new.created_by, new.started_at)
     is distinct from
     (old.id, old.patient_id, old.appointment_id, old.hospital_id, old.locale, old.created_by, old.started_at) then
    raise exception 'Pre-consultation identity cannot change' using errcode = 'P0001';
  end if;
  if old.status in ('shared', 'abandoned') then
    raise exception 'pre_consultation_closed' using errcode = '22023';
  end if;
  if new.status <> old.status and not (
       (old.status = 'in_progress'  and new.status in ('urgent', 'report_ready', 'abandoned'))
    or (old.status = 'urgent'       and new.status in ('report_ready', 'abandoned'))
    or (old.status = 'report_ready' and new.status in ('shared', 'abandoned'))
  ) then
    raise exception 'invalid_status_transition' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger pre_consultations_guard_update
  before update on public.pre_consultations
  for each row execute function private.guard_pre_consultation_update();

create table public.pre_consultation_messages (
  id                  bigint generated always as identity primary key,
  pre_consultation_id uuid not null references public.pre_consultations (id) on delete restrict,
  role                public.pre_consultation_role not null,
  content             text not null check (char_length(content) between 1 and 4000),
  -- English for clinicians, labelled "machine-translated" (only for rw sessions).
  content_en          text check (char_length(content_en) <= 6000),
  -- For assistant replies: did the output guard pass the model's text, or replace it?
  guard_result        text check (guard_result in ('passed', 'replaced')),
  created_at          timestamptz not null default now()
);

create index pre_consultation_messages_pc_idx on public.pre_consultation_messages (pre_consultation_id, id);

-- Append-only, except that a translation can be added once.
create function private.guard_pre_consultation_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.content_en is not null
     or (new.id, new.pre_consultation_id, new.role, new.content, new.guard_result, new.created_at)
        is distinct from (old.id, old.pre_consultation_id, old.role, old.content, old.guard_result, old.created_at) then
    raise exception 'Messages are append-only' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger pre_consultation_messages_guard_update
  before update on public.pre_consultation_messages
  for each row execute function private.guard_pre_consultation_message_update();
create trigger pre_consultation_messages_no_delete
  before delete on public.pre_consultation_messages
  for each row execute function private.forbid_modification();

create table public.pre_consultation_reports (
  id                  uuid primary key default gen_random_uuid(),
  pre_consultation_id uuid not null references public.pre_consultations (id) on delete restrict,
  version             integer not null check (version >= 1),
  author              public.report_author not null,
  content             jsonb not null check (jsonb_typeof(content) = 'object' and pg_column_size(content) < 65536),
  model               text,
  created_by          uuid references public.profiles (id),
  created_at          timestamptz not null default now(),
  unique (pre_consultation_id, version),
  constraint pre_consultation_reports_author check ((author = 'ai') = (created_by is null))
);

create index pre_consultation_reports_created_by_idx on public.pre_consultation_reports (created_by);

create trigger pre_consultation_reports_append_only
  before update or delete on public.pre_consultation_reports
  for each row execute function private.forbid_modification();

alter table public.pre_consultations
  add constraint pre_consultations_shared_report_fk
  foreign key (shared_report_id) references public.pre_consultation_reports (id) on delete restrict;
create index pre_consultations_shared_report_idx on public.pre_consultations (shared_report_id);

create table public.urgent_flags (
  id                  uuid primary key default gen_random_uuid(),
  pre_consultation_id uuid not null references public.pre_consultations (id) on delete restrict,
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id         uuid not null references public.hospitals (id) on delete restrict,
  source              public.urgent_flag_source not null,
  code                text not null check (code ~ '^[a-z_]+$'),
  detail              text check (char_length(detail) <= 500),
  created_at          timestamptz not null default now()
);

create index urgent_flags_pc_idx on public.urgent_flags (pre_consultation_id);
create index urgent_flags_patient_idx on public.urgent_flags (patient_id);
create index urgent_flags_hospital_idx on public.urgent_flags (hospital_id);

create trigger urgent_flags_append_only
  before update or delete on public.urgent_flags
  for each row execute function private.forbid_modification();

-- Patient-reported items, copied from the shared report version (provenance:
-- patient-reported, AI-assisted). Readable by doctors only under consent.
create table public.reported_symptoms (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  pre_consultation_id uuid not null references public.pre_consultations (id) on delete restrict,
  report_id           uuid not null references public.pre_consultation_reports (id) on delete restrict,
  name                text not null check (char_length(name) between 1 and 200),
  body_region         text check (char_length(body_region) <= 60),
  onset               text check (char_length(onset) <= 200),
  severity            public.symptom_severity not null default 'unknown',
  patient_quote       text not null check (char_length(patient_quote) between 1 and 1000),
  created_at          timestamptz not null default now()
);

create table public.reported_medications (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  pre_consultation_id uuid not null references public.pre_consultations (id) on delete restrict,
  report_id           uuid not null references public.pre_consultation_reports (id) on delete restrict,
  name                text not null check (char_length(name) between 1 and 200),
  how_taken           text check (char_length(how_taken) <= 300),
  patient_quote       text not null check (char_length(patient_quote) between 1 and 1000),
  created_at          timestamptz not null default now()
);

create table public.reported_allergies (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  pre_consultation_id uuid not null references public.pre_consultations (id) on delete restrict,
  report_id           uuid not null references public.pre_consultation_reports (id) on delete restrict,
  substance           text not null check (char_length(substance) between 1 and 200),
  reaction            text check (char_length(reaction) <= 300),
  patient_quote       text not null check (char_length(patient_quote) between 1 and 1000),
  created_at          timestamptz not null default now()
);

create table public.reported_conditions (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  pre_consultation_id uuid not null references public.pre_consultations (id) on delete restrict,
  report_id           uuid not null references public.pre_consultation_reports (id) on delete restrict,
  name                text not null check (char_length(name) between 1 and 200),
  patient_quote       text not null check (char_length(patient_quote) between 1 and 1000),
  created_at          timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['reported_symptoms', 'reported_medications', 'reported_allergies', 'reported_conditions'] loop
    execute format('create index %1$s_patient_idx on public.%1$s (patient_id)', t);
    execute format('create index %1$s_pc_idx on public.%1$s (pre_consultation_id)', t);
    execute format('create index %1$s_report_idx on public.%1$s (report_id)', t);
    execute format('create trigger %1$s_append_only before update or delete on public.%1$s
                    for each row execute function private.forbid_modification()', t);
  end loop;
end;
$$;

-- AI usage, for the per-day spending cap (D30). Server-only.
create table public.ai_usage_events (
  id                  bigint generated always as identity primary key,
  pre_consultation_id uuid references public.pre_consultations (id) on delete restrict,
  purpose             text not null check (purpose in ('turn', 'report', 'translation')),
  model               text not null,
  input_tokens        integer not null default 0 check (input_tokens >= 0),
  output_tokens       integer not null default 0 check (output_tokens >= 0),
  cost_micro_usd      bigint not null default 0 check (cost_micro_usd >= 0),
  created_at          timestamptz not null default now()
);

create index ai_usage_events_created_idx on public.ai_usage_events (created_at);
create index ai_usage_events_pc_idx on public.ai_usage_events (pre_consultation_id);

create trigger ai_usage_events_append_only
  before update or delete on public.ai_usage_events
  for each row execute function private.forbid_modification();

-- -----------------------------------------------------------------------------
-- Row level security. Clients read only; there are no client write grants.
-- -----------------------------------------------------------------------------
alter table public.pre_consultations          enable row level security;
alter table public.pre_consultation_messages  enable row level security;
alter table public.pre_consultation_reports   enable row level security;
alter table public.urgent_flags               enable row level security;
alter table public.reported_symptoms          enable row level security;
alter table public.reported_medications       enable row level security;
alter table public.reported_allergies         enable row level security;
alter table public.reported_conditions        enable row level security;
alter table public.ai_usage_events            enable row level security;

grant select on public.pre_consultations, public.pre_consultation_messages, public.pre_consultation_reports,
  public.urgent_flags, public.reported_symptoms, public.reported_medications, public.reported_allergies,
  public.reported_conditions to authenticated;

create function private.owns_pre_consultation(p_pre_consultation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.pre_consultations pc
    where pc.id = p_pre_consultation_id and pc.patient_id = private.current_patient_id()
  );
$$;

create policy pre_consultations_read_own on public.pre_consultations
  for select to authenticated using (patient_id = (select private.current_patient_id()));
create policy pre_consultation_messages_read_own on public.pre_consultation_messages
  for select to authenticated using (private.owns_pre_consultation(pre_consultation_id));
create policy pre_consultation_reports_read_own on public.pre_consultation_reports
  for select to authenticated using (private.owns_pre_consultation(pre_consultation_id));
create policy urgent_flags_read_own on public.urgent_flags
  for select to authenticated using (patient_id = (select private.current_patient_id()));

do $$
declare t text;
begin
  foreach t in array array['reported_symptoms', 'reported_medications', 'reported_allergies', 'reported_conditions'] loop
    execute format('create policy %1$s_read_own on public.%1$s for select to authenticated
                    using (patient_id = (select private.current_patient_id()))', t);
    -- Doctors: only with an open chart session and the patient's consent.
    execute format('create policy %1$s_read_consented on public.%1$s for select to authenticated
                    using (public.can_view_patient_record(patient_id, null, ''pre_consultation_report'', pre_consultation_id))', t);
  end loop;
end;
$$;
-- ai_usage_events: RLS on, no policies, no grants: server (service role) only.

-- Record counts in the consent preview now include shared reports.
create or replace function private.count_patient_records(p_patient_id uuid, p_resource_type public.record_resource_type)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case p_resource_type
    when 'pre_consultation_report' then
      (select count(*)::int from public.pre_consultations pc where pc.patient_id = p_patient_id and pc.status = 'shared')
    else 0
  end;
$$;

-- -----------------------------------------------------------------------------
-- Patient functions
-- -----------------------------------------------------------------------------
create function public.accept_ai_processing()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_patient uuid := private.current_patient_id();
  v_policy  uuid;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  select private.current_ai_policy_id(p.jurisdiction_code) into v_policy from public.profiles p where p.id = v_uid;
  if v_policy is null then
    raise exception 'invalid_or_outdated_policy' using errcode = '22023';
  end if;
  insert into public.policy_acceptances (user_id, policy_id, action) values (v_uid, v_policy, 'accepted');
  perform private.write_audit('ai_processing.accepted', 'consent_policies', v_policy, null, v_patient);
  return v_policy;
end;
$$;

-- Withdrawing stops every unfinished pre-consultation. Reports already shared
-- stay shared until the patient revokes that consent.
create function public.withdraw_ai_processing()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_patient uuid := private.current_patient_id();
  v_policy  uuid;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  select private.current_ai_policy_id(p.jurisdiction_code) into v_policy from public.profiles p where p.id = v_uid;
  insert into public.policy_acceptances (user_id, policy_id, action) values (v_uid, v_policy, 'withdrawn');
  update public.pre_consultations set status = 'abandoned'
   where patient_id = v_patient and status in ('in_progress', 'urgent', 'report_ready');
  perform private.write_audit('ai_processing.withdrawn', 'consent_policies', v_policy, null, v_patient);
end;
$$;

create function public.start_pre_consultation(p_appointment_id uuid, p_locale text default 'en')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_appt    public.appointments%rowtype;
  v_id      uuid;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  select * into v_appt from public.appointments where id = p_appointment_id and patient_id = v_patient;
  if not found or v_appt.status not in ('requested', 'scheduled')
     or (v_appt.starts_at is not null and v_appt.starts_at <= now()) then
    raise exception 'appointment_not_eligible' using errcode = '22023';
  end if;
  if not private.has_ai_consent((select auth.uid())) then
    raise exception 'ai_consent_required' using errcode = '42501';
  end if;

  select id into v_id from public.pre_consultations
  where appointment_id = p_appointment_id and status <> 'abandoned';
  if v_id is not null then
    return v_id;
  end if;

  insert into public.pre_consultations (patient_id, appointment_id, hospital_id, locale, created_by)
  values (v_patient, p_appointment_id, v_appt.hospital_id,
          case when p_locale in ('en', 'rw') then p_locale else 'en' end, (select auth.uid()))
  returning id into v_id;
  perform private.write_audit('pre_consultation.started', 'pre_consultations', v_id, null, v_patient,
    jsonb_build_object('appointment_id', p_appointment_id));
  return v_id;
end;
$$;

-- Limits (D30): 40 patient messages per pre-consultation, 60 per hour per
-- patient across all of them, 2,000 characters each.
create function public.append_patient_message(p_pre_consultation_id uuid, p_content text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_pc      public.pre_consultations%rowtype;
  v_id      bigint;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pre_consultation:' || v_patient, 0));
  select * into v_pc from public.pre_consultations where id = p_pre_consultation_id and patient_id = v_patient for update;
  if not found then
    raise exception 'pre_consultation_not_found' using errcode = '42501';
  end if;
  if v_pc.status <> 'in_progress' then
    raise exception 'pre_consultation_closed' using errcode = '22023';
  end if;
  if not private.has_ai_consent((select auth.uid())) then
    raise exception 'ai_consent_required' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_content, ''))) not between 1 and 2000 then
    raise exception 'invalid_message' using errcode = '22023';
  end if;
  if v_pc.patient_turns >= 40 then
    raise exception 'session_limit_reached' using errcode = '22023';
  end if;
  if (select count(*) from public.pre_consultation_messages m
      join public.pre_consultations pc on pc.id = m.pre_consultation_id
      where pc.patient_id = v_patient and m.role = 'patient' and m.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'hourly_limit_reached' using errcode = '22023';
  end if;

  insert into public.pre_consultation_messages (pre_consultation_id, role, content)
  values (p_pre_consultation_id, 'patient', trim(p_content))
  returning id into v_id;
  update public.pre_consultations set patient_turns = patient_turns + 1 where id = p_pre_consultation_id;
  return v_id;
end;
$$;

-- Patient edits create a new version (author = patient); nothing is overwritten.
create function public.save_report_edit(p_pre_consultation_id uuid, p_content jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_pc      public.pre_consultations%rowtype;
  v_version integer;
begin
  select * into v_pc from public.pre_consultations
  where id = p_pre_consultation_id and patient_id = v_patient for update;
  if not found then
    raise exception 'pre_consultation_not_found' using errcode = '42501';
  end if;
  if v_pc.status <> 'report_ready' then
    raise exception 'report_not_ready' using errcode = '22023';
  end if;
  if p_content is null or jsonb_typeof(p_content) <> 'object' or pg_column_size(p_content) >= 65536 then
    raise exception 'invalid_report' using errcode = '22023';
  end if;
  select coalesce(max(version), 0) + 1 into v_version
  from public.pre_consultation_reports where pre_consultation_id = p_pre_consultation_id;
  insert into public.pre_consultation_reports (pre_consultation_id, version, author, content, created_by)
  values (p_pre_consultation_id, v_version, 'patient', p_content, (select auth.uid()));
  perform private.write_audit('pre_consultation.report_edited', 'pre_consultations', p_pre_consultation_id,
    null, v_patient, jsonb_build_object('version', v_version));
  return v_version;
end;
$$;

-- Sharing: a `selected` consent for the appointment's hospital covering this
-- report, through the standard consent function (policy text, acceptance and
-- audit). The latest version is shared and copied into the reported_* tables.
create function public.share_pre_consultation_report(p_pre_consultation_id uuid, p_policy_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_pc      public.pre_consultations%rowtype;
  v_report  public.pre_consultation_reports%rowtype;
  v_doctor  uuid;
  v_consent uuid;
begin
  select * into v_pc from public.pre_consultations
  where id = p_pre_consultation_id and patient_id = v_patient for update;
  if not found then
    raise exception 'pre_consultation_not_found' using errcode = '42501';
  end if;
  if v_pc.status <> 'report_ready' then
    raise exception 'report_not_ready' using errcode = '22023';
  end if;
  select * into v_report from public.pre_consultation_reports
  where pre_consultation_id = p_pre_consultation_id order by version desc limit 1;
  if not found then
    raise exception 'report_not_ready' using errcode = '22023';
  end if;

  v_consent := public.grant_sharing_consent(
    'selected', p_policy_id, v_pc.hospital_id, null,
    jsonb_build_array(jsonb_build_object('resource_type', 'pre_consultation_report', 'resource_id', p_pre_consultation_id)),
    null, 'report_share'
  );

  update public.pre_consultations
     set status = 'shared', consent_id = v_consent, shared_report_id = v_report.id, shared_at = now()
   where id = p_pre_consultation_id;

  insert into public.reported_symptoms (patient_id, pre_consultation_id, report_id, name, body_region, onset, severity, patient_quote)
  select v_patient, p_pre_consultation_id, v_report.id, left(s ->> 'name', 200), left(nullif(s ->> 'body_region', ''), 60),
         left(nullif(s ->> 'onset', ''), 200),
         case when s ->> 'severity' in ('mild', 'moderate', 'severe') then (s ->> 'severity')::public.symptom_severity else 'unknown' end,
         left(s ->> 'patient_quote', 1000)
  from jsonb_array_elements(coalesce(v_report.content -> 'symptoms', '[]'::jsonb)) s
  where coalesce(s ->> 'name', '') <> '' and coalesce(s ->> 'patient_quote', '') <> '';

  insert into public.reported_medications (patient_id, pre_consultation_id, report_id, name, how_taken, patient_quote)
  select v_patient, p_pre_consultation_id, v_report.id, left(m ->> 'name', 200), left(nullif(m ->> 'how_taken', ''), 300),
         left(m ->> 'patient_quote', 1000)
  from jsonb_array_elements(coalesce(v_report.content -> 'medications', '[]'::jsonb)) m
  where coalesce(m ->> 'name', '') <> '' and coalesce(m ->> 'patient_quote', '') <> '';

  insert into public.reported_allergies (patient_id, pre_consultation_id, report_id, substance, reaction, patient_quote)
  select v_patient, p_pre_consultation_id, v_report.id, left(a ->> 'substance', 200), left(nullif(a ->> 'reaction', ''), 300),
         left(a ->> 'patient_quote', 1000)
  from jsonb_array_elements(coalesce(v_report.content -> 'allergies', '[]'::jsonb)) a
  where coalesce(a ->> 'substance', '') <> '' and coalesce(a ->> 'patient_quote', '') <> '';

  insert into public.reported_conditions (patient_id, pre_consultation_id, report_id, name, patient_quote)
  select v_patient, p_pre_consultation_id, v_report.id, left(c ->> 'name', 200), left(c ->> 'patient_quote', 1000)
  from jsonb_array_elements(coalesce(v_report.content -> 'conditions', '[]'::jsonb)) c
  where coalesce(c ->> 'name', '') <> '' and coalesce(c ->> 'patient_quote', '') <> '';

  select a.doctor_id into v_doctor from public.appointments a where a.id = v_pc.appointment_id;
  if v_doctor is not null then
    insert into public.notifications (user_id, type, payload)
    values (v_doctor, 'pre_consultation.shared',
            jsonb_build_object('pre_consultation_id', p_pre_consultation_id, 'appointment_id', v_pc.appointment_id));
  end if;

  perform private.write_audit('pre_consultation.shared', 'pre_consultations', p_pre_consultation_id,
    v_pc.hospital_id, v_patient, jsonb_build_object('consent_id', v_consent, 'version', v_report.version));
  return v_consent;
end;
$$;

-- -----------------------------------------------------------------------------
-- Doctors: the shared report, only with an open chart session + consent.
-- Every read is audited.
-- -----------------------------------------------------------------------------
create function public.get_pre_consultation_report(p_pre_consultation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pc     public.pre_consultations%rowtype;
  v_report public.pre_consultation_reports%rowtype;
  v_result jsonb;
begin
  select * into v_pc from public.pre_consultations where id = p_pre_consultation_id and status = 'shared';
  -- Reports are patient-authored: no record hospital, so only consent opens them.
  if not found or not public.can_view_patient_record(v_pc.patient_id, null, 'pre_consultation_report', v_pc.id)
     or private.current_patient_id() is not distinct from v_pc.patient_id then
    raise exception 'no_access' using errcode = '42501';
  end if;
  select * into v_report from public.pre_consultation_reports where id = v_pc.shared_report_id;

  select jsonb_build_object(
    'pre_consultation_id', v_pc.id,
    'patient_id', v_pc.patient_id,
    'patient_name', p.full_name,
    'record_number', p.record_number,
    'appointment_starts_at', a.starts_at,
    'locale', v_pc.locale,
    'shared_at', v_pc.shared_at,
    'version', v_report.version,
    'edited_by_patient', exists (select 1 from public.pre_consultation_reports r
                                 where r.pre_consultation_id = v_pc.id and r.author = 'patient' and r.version <= v_report.version),
    'model', v_pc.model,
    'prompt_version', v_pc.prompt_version,
    'content', v_report.content,
    'urgent_flags', coalesce((select jsonb_agg(jsonb_build_object('source', f.source, 'code', f.code, 'detail', f.detail,
                                                                   'created_at', f.created_at) order by f.created_at)
                              from public.urgent_flags f where f.pre_consultation_id = v_pc.id), '[]'::jsonb)
  ) into v_result
  from public.patient_profiles p
  join public.appointments a on a.id = v_pc.appointment_id
  where p.id = v_pc.patient_id;

  perform private.write_audit('pre_consultation.report_viewed', 'pre_consultations', v_pc.id,
    v_pc.hospital_id, v_pc.patient_id, jsonb_build_object('version', v_report.version));
  return v_result;
end;
$$;

-- -----------------------------------------------------------------------------
-- Server-only (service role): what the AI produces.
-- -----------------------------------------------------------------------------
create function private.record_ai_usage(
  p_pre_consultation_id uuid, p_purpose text, p_model text,
  p_input_tokens integer, p_output_tokens integer, p_cost_micro_usd bigint
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.ai_usage_events (pre_consultation_id, purpose, model, input_tokens, output_tokens, cost_micro_usd)
  values (p_pre_consultation_id, p_purpose, p_model, greatest(coalesce(p_input_tokens, 0), 0),
          greatest(coalesce(p_output_tokens, 0), 0), greatest(coalesce(p_cost_micro_usd, 0), 0));
$$;

create function public.ai_usage_today_micro_usd()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(cost_micro_usd), 0)::bigint from public.ai_usage_events
  where created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
$$;

create function public.ai_record_turn(
  p_pre_consultation_id uuid,
  p_patient_message_id  bigint,
  p_patient_message_en  text,
  p_reply               text,
  p_reply_en            text,
  p_guard_result        text,
  p_intake_state        jsonb,
  p_model               text,
  p_prompt_version      text,
  p_input_tokens        integer,
  p_output_tokens       integer,
  p_cost_micro_usd      bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pc public.pre_consultations%rowtype;
  v_id bigint;
begin
  select * into v_pc from public.pre_consultations where id = p_pre_consultation_id for update;
  if not found or v_pc.status <> 'in_progress' then
    raise exception 'pre_consultation_closed' using errcode = '22023';
  end if;
  if p_patient_message_en is not null then
    update public.pre_consultation_messages set content_en = left(p_patient_message_en, 6000)
     where id = p_patient_message_id and pre_consultation_id = p_pre_consultation_id and content_en is null;
  end if;
  insert into public.pre_consultation_messages (pre_consultation_id, role, content, content_en, guard_result)
  values (p_pre_consultation_id, 'assistant', left(p_reply, 4000), left(p_reply_en, 6000), p_guard_result)
  returning id into v_id;
  update public.pre_consultations
     set intake_state = coalesce(p_intake_state, intake_state), model = p_model, prompt_version = p_prompt_version
   where id = p_pre_consultation_id;
  perform private.record_ai_usage(p_pre_consultation_id, 'turn', p_model, p_input_tokens, p_output_tokens, p_cost_micro_usd);
  return v_id;
end;
$$;

-- An urgent flag stops the chat. The patient sees the escalation message; the
-- assigned doctor is told only that the patient was advised to seek urgent
-- care (no symptom detail until the patient shares the report).
create function public.ai_record_urgent(
  p_pre_consultation_id uuid,
  p_source              public.urgent_flag_source,
  p_code                text,
  p_detail              text,
  p_message             text,
  p_model               text default null,
  p_input_tokens        integer default 0,
  p_output_tokens       integer default 0,
  p_cost_micro_usd      bigint default 0
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pc     public.pre_consultations%rowtype;
  v_doctor uuid;
begin
  select * into v_pc from public.pre_consultations where id = p_pre_consultation_id for update;
  if not found or v_pc.status not in ('in_progress', 'urgent') then
    raise exception 'pre_consultation_closed' using errcode = '22023';
  end if;
  insert into public.urgent_flags (pre_consultation_id, patient_id, hospital_id, source, code, detail)
  values (v_pc.id, v_pc.patient_id, v_pc.hospital_id, p_source, p_code, left(p_detail, 500));
  insert into public.pre_consultation_messages (pre_consultation_id, role, content)
  values (v_pc.id, 'notice', left(p_message, 4000));
  if v_pc.status = 'in_progress' then
    update public.pre_consultations set status = 'urgent' where id = v_pc.id;
    select a.doctor_id into v_doctor from public.appointments a where a.id = v_pc.appointment_id;
    if v_doctor is not null then
      insert into public.notifications (user_id, type, payload)
      values (v_doctor, 'pre_consultation.urgent_advice',
              jsonb_build_object('appointment_id', v_pc.appointment_id));
    end if;
  end if;
  if p_model is not null then
    perform private.record_ai_usage(v_pc.id, 'turn', p_model, p_input_tokens, p_output_tokens, p_cost_micro_usd);
  end if;
  perform private.write_audit('pre_consultation.urgent_flagged', 'pre_consultations', v_pc.id, v_pc.hospital_id,
    v_pc.patient_id, jsonb_build_object('source', p_source, 'code', p_code));
end;
$$;

-- At most three AI report generations per pre-consultation (D30).
create function public.ai_save_report(
  p_pre_consultation_id uuid,
  p_content             jsonb,
  p_model               text,
  p_input_tokens        integer,
  p_output_tokens       integer,
  p_cost_micro_usd      bigint
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pc      public.pre_consultations%rowtype;
  v_version integer;
begin
  select * into v_pc from public.pre_consultations where id = p_pre_consultation_id for update;
  if not found or v_pc.status not in ('in_progress', 'urgent', 'report_ready') then
    raise exception 'pre_consultation_closed' using errcode = '22023';
  end if;
  if v_pc.report_generations >= 3 then
    raise exception 'report_limit_reached' using errcode = '22023';
  end if;
  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception 'invalid_report' using errcode = '22023';
  end if;
  select coalesce(max(version), 0) + 1 into v_version
  from public.pre_consultation_reports where pre_consultation_id = p_pre_consultation_id;
  insert into public.pre_consultation_reports (pre_consultation_id, version, author, content, model)
  values (p_pre_consultation_id, v_version, 'ai', p_content, p_model);
  update public.pre_consultations
     set status = 'report_ready', report_generations = report_generations + 1, model = p_model
   where id = p_pre_consultation_id;
  perform private.record_ai_usage(p_pre_consultation_id, 'report', p_model, p_input_tokens, p_output_tokens, p_cost_micro_usd);
  perform private.write_audit('pre_consultation.report_generated', 'pre_consultations', p_pre_consultation_id,
    null, v_pc.patient_id, jsonb_build_object('version', v_version, 'model', p_model));
  return v_version;
end;
$$;

-- -----------------------------------------------------------------------------
-- Appointment read models gain the pre-consultation (replaces Phase 3 versions)
-- -----------------------------------------------------------------------------
drop function public.get_my_appointments();
create function public.get_my_appointments()
returns table (
  id                      uuid,
  hospital_id             uuid,
  hospital_name           text,
  timezone                text,
  department_name         text,
  doctor_name             text,
  starts_at               timestamptz,
  ends_at                 timestamptz,
  status                  public.appointment_status,
  reason                  text,
  preferred_date          date,
  preferred_period        public.day_period,
  created_via             public.appointment_created_via,
  cancellation_reason     text,
  cancelled_by_me         boolean,
  created_at              timestamptz,
  pre_consultation_id     uuid,
  pre_consultation_status public.pre_consultation_status
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.hospital_id, h.name, j.timezone, dep.name, doc.full_name, a.starts_at, a.ends_at,
         a.status, a.reason, a.preferred_date, a.preferred_period, a.created_via, a.cancellation_reason,
         a.cancelled_by = (select auth.uid()), a.created_at, pc.id, pc.status
  from public.appointments a
  join public.hospitals h on h.id = a.hospital_id
  join public.jurisdictions j on j.code = h.jurisdiction_code
  left join public.departments dep on dep.id = a.department_id
  left join public.profiles doc on doc.id = a.doctor_id
  left join public.pre_consultations pc on pc.appointment_id = a.id and pc.status <> 'abandoned'
  where a.patient_id = private.current_patient_id()
  order by coalesce(a.starts_at, a.preferred_date::timestamptz, a.created_at) desc;
$$;

drop function public.get_doctor_appointments(timestamptz, timestamptz);
create function public.get_doctor_appointments(p_from timestamptz default null, p_to timestamptz default null)
returns table (
  id                  uuid,
  hospital_id         uuid,
  hospital_name       text,
  timezone            text,
  patient_id          uuid,
  patient_name        text,
  record_number       text,
  department_name     text,
  starts_at           timestamptz,
  ends_at             timestamptz,
  status              public.appointment_status,
  reason              text,
  shared_report_id    uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.hospital_id, h.name, j.timezone, a.patient_id, p.full_name, p.record_number, dep.name,
         a.starts_at, a.ends_at, a.status, a.reason,
         -- Only a report the patient shared with this hospital and hasn't revoked.
         (select pc.id from public.pre_consultations pc
          join public.sharing_consents c on c.id = pc.consent_id
          where pc.appointment_id = a.id and pc.status = 'shared'
            and c.status = 'active' and (c.expires_at is null or c.expires_at > now())
          limit 1)
  from public.appointments a
  join public.hospitals h on h.id = a.hospital_id
  join public.jurisdictions j on j.code = h.jurisdiction_code
  join public.patient_profiles p on p.id = a.patient_id
  left join public.departments dep on dep.id = a.department_id
  where a.doctor_id = (select auth.uid())
    and a.status <> 'requested'
    and (p_from is null or a.starts_at >= p_from)
    and (p_to is null or a.starts_at < p_to)
  order by a.starts_at
  limit 500;
$$;

-- -----------------------------------------------------------------------------
-- Execute grants
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.accept_ai_processing() from public, anon;
revoke execute on function public.withdraw_ai_processing() from public, anon;
revoke execute on function public.start_pre_consultation(uuid, text) from public, anon;
revoke execute on function public.append_patient_message(uuid, text) from public, anon;
revoke execute on function public.save_report_edit(uuid, jsonb) from public, anon;
revoke execute on function public.share_pre_consultation_report(uuid, uuid) from public, anon;
revoke execute on function public.get_pre_consultation_report(uuid) from public, anon;
revoke execute on function public.get_my_appointments() from public, anon;
revoke execute on function public.get_doctor_appointments(timestamptz, timestamptz) from public, anon;

grant execute on function public.accept_ai_processing() to authenticated;
grant execute on function public.withdraw_ai_processing() to authenticated;
grant execute on function public.start_pre_consultation(uuid, text) to authenticated;
grant execute on function public.append_patient_message(uuid, text) to authenticated;
grant execute on function public.save_report_edit(uuid, jsonb) to authenticated;
grant execute on function public.share_pre_consultation_report(uuid, uuid) to authenticated;
grant execute on function public.get_pre_consultation_report(uuid) to authenticated;
grant execute on function public.get_my_appointments() to authenticated;
grant execute on function public.get_doctor_appointments(timestamptz, timestamptz) to authenticated;

-- AI-authored writes: the server's service role only, never a signed-in user.
revoke execute on function public.ai_usage_today_micro_usd() from public, anon, authenticated;
revoke execute on function public.ai_record_turn(uuid, bigint, text, text, text, text, jsonb, text, text, integer, integer, bigint) from public, anon, authenticated;
revoke execute on function public.ai_record_urgent(uuid, public.urgent_flag_source, text, text, text, text, integer, integer, bigint) from public, anon, authenticated;
revoke execute on function public.ai_save_report(uuid, jsonb, text, integer, integer, bigint) from public, anon, authenticated;
revoke execute on function private.record_ai_usage(uuid, text, text, integer, integer, bigint) from authenticated;
grant execute on function public.ai_usage_today_micro_usd() to service_role;
grant execute on function public.ai_record_turn(uuid, bigint, text, text, text, text, jsonb, text, text, integer, integer, bigint) to service_role;
grant execute on function public.ai_record_urgent(uuid, public.urgent_flag_source, text, text, text, text, integer, integer, bigint) to service_role;
grant execute on function public.ai_save_report(uuid, jsonb, text, integer, integer, bigint) to service_role;
