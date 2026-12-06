-- =============================================================================
-- Phase 7b: messaging, body diagram, operational metrics. ARCHITECTURE D46–D50.
--   D46 conversations between a patient and the care team at one hospital;
--       administrators never read content.
--   D47 messages are append-only; red-flag marking; daily limit; doctors'
--       openings audited; notifications carry the conversation id only.
--   D48 body marks: structured regions from our own code list, recorded by
--       the patient (pre-consultation) or a doctor (visit examination).
--   D49/D50 operational metrics only, as totals from checked functions, with
--       any count from 1 to 4 suppressed.
-- RLS stays SELECT-only; every write is a SECURITY DEFINER function.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Notification payloads may now name a conversation (D42 allow-list).
-- -----------------------------------------------------------------------------
create or replace function private.notification_payload_is_safe(p_payload jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_payload) = 'object' and not exists (
    select 1 from jsonb_each(p_payload) e
    where e.key <> all (array[
            'appointment_id', 'conversation_id', 'doctor_id', 'encounter_id', 'hospital_id',
            'hospital_name', 'investigation_id', 'invitation_id', 'jurisdiction_code', 'kind',
            'licence_id', 'outcome', 'pre_consultation_id', 'request_id', 'role', 'session_id',
            'starts_at', 'status'])
       or jsonb_typeof(e.value) in ('object', 'array')
  );
$$;

-- =============================================================================
-- D46/D47 messaging
-- =============================================================================
create type public.conversation_status as enum ('open', 'closed');
create type public.message_sender as enum ('patient', 'clinician');

create table public.conversations (
  id              uuid primary key default gen_random_uuid(),
  patient_id      uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id     uuid not null references public.hospitals (id) on delete restrict,
  subject         text not null check (char_length(subject) between 3 and 120),
  status          public.conversation_status not null default 'open',
  urgent          boolean not null default false,
  created_by      uuid not null references public.profiles (id) on delete restrict,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  last_sender     public.message_sender not null default 'patient',
  closed_at       timestamptz,
  closed_by       uuid references public.profiles (id) on delete restrict,
  close_note      text check (char_length(close_note) <= 500),
  constraint conversations_closed_complete
    check ((status = 'closed') = (closed_at is not null and closed_by is not null))
);
create index conversations_patient_idx on public.conversations (patient_id, last_message_at desc);
create index conversations_hospital_idx on public.conversations (hospital_id, status, last_message_at desc);
create index conversations_created_by_idx on public.conversations (created_by);
create index conversations_closed_by_idx on public.conversations (closed_by) where closed_by is not null;

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete restrict,
  patient_id      uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id     uuid not null references public.hospitals (id) on delete restrict,
  sender_id       uuid not null references public.profiles (id) on delete restrict,
  sender          public.message_sender not null,
  -- Display name at the time of writing, set by the database (patients
  -- cannot read clinicians' profiles).
  sender_name     text not null check (char_length(sender_name) between 1 and 200),
  body            text not null check (char_length(body) between 1 and 4000),
  red_flag_code   text check (red_flag_code ~ '^[a-z_]+$'),
  created_at      timestamptz not null default now(),
  constraint messages_red_flag_from_patient check (red_flag_code is null or sender = 'patient')
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index messages_sender_idx on public.messages (sender_id, created_at);
create index messages_patient_idx on public.messages (patient_id, created_at);
create index messages_hospital_idx on public.messages (hospital_id);

create trigger messages_append_only
  before update or delete on public.messages
  for each row execute function private.forbid_modification();

-- Conversations change only by a new message (time, sender, urgency) or by
-- closing; they are never deleted or reopened.
create function private.guard_conversation_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or old.status = 'closed'
     or (new.patient_id, new.hospital_id, new.subject, new.created_by, new.created_at)
        is distinct from (old.patient_id, old.hospital_id, old.subject, old.created_by, old.created_at)
     or (old.urgent and not new.urgent) then
    raise exception 'conversation_closed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger conversations_guard
  before update or delete on public.conversations
  for each row execute function private.guard_conversation_update();

-- Changed columns only, never the text (§6.1).
create trigger audit_conversations after insert or update on public.conversations
  for each row execute function private.audit_row_change();
create trigger audit_messages after insert on public.messages
  for each row execute function private.audit_row_change();

-- The patient has a current care relationship at the hospital: a care
-- assignment or a non-cancelled appointment with any doctor there.
create function private.patient_has_care_at(p_patient_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.care_assignments c
    where c.patient_id = p_patient_id and c.hospital_id = p_hospital_id
      and c.starts_at <= now() and (c.ends_at is null or c.ends_at > now())
  ) or exists (
    select 1 from public.appointments a
    where a.patient_id = p_patient_id and a.hospital_id = p_hospital_id and a.doctor_id is not null
      and private.has_appointment_relationship(p_patient_id, a.doctor_id, p_hospital_id)
  );
$$;

-- The caller is on the patient's care team at that hospital (D46).
create function private.is_on_care_team(p_patient_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_doctor_at(p_hospital_id)
     and private.has_care_relationship(p_patient_id, (select auth.uid()), p_hospital_id);
$$;

create function private.can_view_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id
      and (c.patient_id = private.current_patient_id()
           or private.is_on_care_team(c.patient_id, c.hospital_id))
  );
$$;

alter table public.conversations enable row level security;
alter table public.messages enable row level security;
grant select on public.conversations, public.messages to authenticated;
create policy conversations_read on public.conversations
  for select to authenticated using (private.can_view_conversation(id));
create policy messages_read on public.messages
  for select to authenticated using (private.can_view_conversation(conversation_id));

-- Tell the other side. Payloads hold ids and the hospital name only (D42).
create function private.notify_conversation(p_c public.conversations, p_sender public.message_sender, p_type text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb := jsonb_build_object(
    'conversation_id', p_c.id, 'hospital_id', p_c.hospital_id,
    'hospital_name', (select h.name from public.hospitals h where h.id = p_c.hospital_id));
begin
  if p_sender = 'patient' then
    insert into public.notifications (user_id, type, payload)
    select distinct d.doctor_id, p_type, v_payload
    from (
      select c.doctor_id from public.care_assignments c
      where c.patient_id = p_c.patient_id and c.hospital_id = p_c.hospital_id
        and c.starts_at <= now() and (c.ends_at is null or c.ends_at > now())
      union
      select a.doctor_id from public.appointments a
      where a.patient_id = p_c.patient_id and a.hospital_id = p_c.hospital_id and a.doctor_id is not null
        and private.has_appointment_relationship(p_c.patient_id, a.doctor_id, p_c.hospital_id)
    ) d
    where private.is_active_doctor_at(p_c.hospital_id, d.doctor_id);
  else
    insert into public.notifications (user_id, type, payload)
    select p.user_id, p_type, v_payload from public.patient_profiles p
    where p.id = p_c.patient_id and p.user_id is not null;
  end if;
end;
$$;

-- Shared by start and send: the limits and the insert.
create function private.add_message(
  p_c            public.conversations,
  p_sender       public.message_sender,
  p_body         text,
  p_red_flag     text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_body text := trim(p_body);
  v_flag text := case when p_sender = 'patient' then nullif(trim(p_red_flag), '') end;
  v_id   uuid;
begin
  if char_length(coalesce(v_body, '')) < 1 or char_length(v_body) > 4000 then
    raise exception 'message_length' using errcode = '22023';
  end if;
  if v_flag is not null and v_flag !~ '^[a-z_]{1,60}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_sender = 'patient' and (
       select count(*) from public.messages m
       where m.sender_id = v_uid and m.created_at > now() - interval '24 hours') >= 20 then
    raise exception 'message_limit_reached' using errcode = '42501';
  end if;

  insert into public.messages (conversation_id, patient_id, hospital_id, sender_id, sender, sender_name, body, red_flag_code)
  values (p_c.id, p_c.patient_id, p_c.hospital_id, v_uid, p_sender,
          coalesce((select nullif(left(pr.full_name, 200), '') from public.profiles pr where pr.id = v_uid), '—'),
          v_body, v_flag)
  returning id into v_id;

  update public.conversations
     set last_message_at = now(), last_sender = p_sender, urgent = urgent or v_flag is not null
   where id = p_c.id;

  perform private.notify_conversation(p_c, p_sender,
    case when v_flag is not null then 'message.urgent' else 'message.received' end);
  return v_id;
end;
$$;

create function public.start_conversation(
  p_hospital_id uuid,
  p_subject     text,
  p_body        text,
  p_red_flag    text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_c       public.conversations%rowtype;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  if not private.patient_has_care_at(v_patient, p_hospital_id) then
    raise exception 'no_care_team_here' using errcode = '42501';
  end if;
  if char_length(coalesce(trim(p_subject), '')) not between 3 and 120 then
    raise exception 'message_subject_required' using errcode = '22023';
  end if;
  insert into public.conversations (patient_id, hospital_id, subject, created_by)
  values (v_patient, p_hospital_id, trim(p_subject), (select auth.uid()))
  returning * into v_c;
  perform private.add_message(v_c, 'patient', p_body, p_red_flag);
  return v_c.id;
end;
$$;

create function public.send_message(p_conversation_id uuid, p_body text, p_red_flag text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c      public.conversations%rowtype;
  v_sender public.message_sender;
begin
  select * into v_c from public.conversations where id = p_conversation_id for update;
  if not found then
    raise exception 'conversation_not_found' using errcode = '42501';
  end if;
  if v_c.patient_id = private.current_patient_id() then
    v_sender := 'patient';
    -- Patients write only while they still have care there.
    if not private.patient_has_care_at(v_c.patient_id, v_c.hospital_id) then
      raise exception 'no_care_team_here' using errcode = '42501';
    end if;
  elsif private.is_on_care_team(v_c.patient_id, v_c.hospital_id) then
    v_sender := 'clinician';
  else
    raise exception 'conversation_not_found' using errcode = '42501';
  end if;
  if v_c.status = 'closed' then
    raise exception 'conversation_closed' using errcode = '22023';
  end if;
  return private.add_message(v_c, v_sender, p_body, p_red_flag);
end;
$$;

create function public.close_conversation(p_conversation_id uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.conversations%rowtype;
begin
  select * into v_c from public.conversations where id = p_conversation_id for update;
  if not found or not private.is_on_care_team(v_c.patient_id, v_c.hospital_id) then
    raise exception 'conversation_not_found' using errcode = '42501';
  end if;
  if v_c.status = 'closed' then
    raise exception 'conversation_closed' using errcode = '22023';
  end if;
  update public.conversations
     set status = 'closed', closed_at = now(), closed_by = (select auth.uid()),
         close_note = nullif(left(trim(p_note), 500), '')
   where id = p_conversation_id;
  perform private.notify_conversation(v_c, 'clinician', 'message.closed');
end;
$$;

-- D47: a doctor opening a conversation is recorded (patients reading their
-- own are not).
create function public.record_conversation_view(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.conversations%rowtype;
begin
  select * into v_c from public.conversations where id = p_conversation_id;
  if not found or not private.can_view_conversation(p_conversation_id) then
    raise exception 'conversation_not_found' using errcode = '42501';
  end if;
  if v_c.patient_id is distinct from private.current_patient_id() then
    perform private.write_audit('conversation.viewed', 'conversations', v_c.id, v_c.hospital_id, v_c.patient_id);
  end if;
end;
$$;

-- =============================================================================
-- D48 body marks
-- =============================================================================
create type public.body_mark_kind as enum ('pain', 'swelling', 'rash', 'injury', 'other');
create type public.body_side as enum ('left', 'right', 'both');

-- Our own region list. Lateral regions need a side; central ones have none.
create function private.body_region_is_valid(p_region text, p_side public.body_side)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_region = any (array['head', 'face', 'neck', 'chest', 'upper_abdomen', 'lower_abdomen',
                               'groin', 'back_of_head', 'back_of_neck', 'upper_back', 'lower_back',
                               'buttocks']) then p_side is null
    when p_region = any (array['eye', 'ear', 'shoulder', 'upper_arm', 'elbow', 'forearm', 'hand',
                               'hip', 'thigh', 'knee', 'lower_leg', 'foot', 'back_of_thigh', 'calf',
                               'heel']) then p_side is not null
    else false
  end;
$$;

create table public.body_marks (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id         uuid not null references public.hospitals (id) on delete restrict,
  pre_consultation_id uuid references public.pre_consultations (id) on delete restrict,
  encounter_id        uuid references public.encounters (id) on delete restrict,
  source              public.record_reporter not null,
  region              text not null,
  side                public.body_side,
  kind                public.body_mark_kind not null,
  note                text check (char_length(note) <= 200),
  created_by          uuid not null references public.profiles (id) on delete restrict,
  created_at          timestamptz not null default now(),
  constraint body_marks_region check (private.body_region_is_valid(region, side)),
  constraint body_marks_one_parent check ((pre_consultation_id is null) <> (encounter_id is null)),
  constraint body_marks_source check ((source = 'patient') = (pre_consultation_id is not null))
);
create index body_marks_pre_consultation_idx on public.body_marks (pre_consultation_id) where pre_consultation_id is not null;
create index body_marks_encounter_idx on public.body_marks (encounter_id) where encounter_id is not null;
create index body_marks_patient_idx on public.body_marks (patient_id);
create index body_marks_hospital_idx on public.body_marks (hospital_id);
create index body_marks_created_by_idx on public.body_marks (created_by);

-- Marks change only while their pre-consultation or visit is still open.
create function private.guard_body_marks()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_row public.body_marks := coalesce(new, old);
begin
  if tg_op = 'UPDATE' then
    raise exception 'body_marks_locked' using errcode = 'P0001';
  end if;
  if v_row.pre_consultation_id is not null and exists (
       select 1 from public.pre_consultations p
       where p.id = v_row.pre_consultation_id and p.status in ('shared', 'abandoned')) then
    raise exception 'body_marks_locked' using errcode = 'P0001';
  end if;
  if v_row.encounter_id is not null and exists (
       select 1 from public.encounters e where e.id = v_row.encounter_id and e.status <> 'draft') then
    raise exception 'body_marks_locked' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger body_marks_guard
  before insert or update or delete on public.body_marks
  for each row execute function private.guard_body_marks();
create trigger audit_body_marks after insert or delete on public.body_marks
  for each row execute function private.audit_row_change();

alter table public.body_marks enable row level security;
grant select on public.body_marks to authenticated;
-- Patient: their own. Doctors: visit marks follow the visit's visibility;
-- pre-consultation marks come with the shared summary (function below).
-- Patients read their own marks, and a clinician's only once the visit is
-- signed (open notes, D33): never from a draft.
create policy body_marks_read_own on public.body_marks
  for select to authenticated using (
    patient_id = (select private.current_patient_id())
    and (encounter_id is null
         or exists (select 1 from public.encounters e
                    where e.id = body_marks.encounter_id and e.status in ('signed', 'superseded')))
  );
create policy body_marks_read_visit on public.body_marks
  for select to authenticated using (encounter_id is not null and private.can_view_encounter(encounter_id));

-- Validates and normalises a JSON array of marks.
create function private.parse_body_marks(p_marks jsonb)
returns table (region text, side public.body_side, kind public.body_mark_kind, note text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v jsonb;
begin
  if p_marks is null or jsonb_typeof(p_marks) <> 'array' or jsonb_array_length(p_marks) > 30 then
    raise exception 'invalid_body_marks' using errcode = '22023';
  end if;
  for v in select * from jsonb_array_elements(p_marks) loop
    begin
      region := v ->> 'region';
      side := nullif(v ->> 'side', '')::public.body_side;
      kind := (v ->> 'kind')::public.body_mark_kind;
      note := nullif(left(trim(coalesce(v ->> 'note', '')), 200), '');
    exception when invalid_text_representation then
      raise exception 'invalid_body_marks' using errcode = '22023';
    end;
    if not private.body_region_is_valid(region, side) then
      raise exception 'invalid_body_marks' using errcode = '22023';
    end if;
    return next;
  end loop;
end;
$$;

-- The patient replaces the marks on their open pre-consultation.
create function public.set_pre_consultation_body_marks(p_pre_consultation_id uuid, p_marks jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pc    public.pre_consultations%rowtype;
  v_count integer;
begin
  select * into v_pc from public.pre_consultations where id = p_pre_consultation_id for update;
  if not found or v_pc.patient_id is distinct from private.current_patient_id() then
    raise exception 'pre_consultation_not_found' using errcode = '42501';
  end if;
  if v_pc.status in ('shared', 'abandoned') then
    raise exception 'pre_consultation_closed' using errcode = '22023';
  end if;
  delete from public.body_marks where pre_consultation_id = p_pre_consultation_id;
  insert into public.body_marks (patient_id, hospital_id, pre_consultation_id, source, region, side, kind, note, created_by)
  select v_pc.patient_id, v_pc.hospital_id, v_pc.id, 'patient', m.region, m.side, m.kind, m.note, (select auth.uid())
  from private.parse_body_marks(p_marks) m;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The doctor replaces the examination marks on their draft visit.
create function public.set_encounter_body_marks(p_encounter_id uuid, p_marks jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e     public.encounters%rowtype;
  v_count integer;
begin
  v_e := private.editable_encounter(p_encounter_id);
  delete from public.body_marks where encounter_id = p_encounter_id;
  insert into public.body_marks (patient_id, hospital_id, encounter_id, source, region, side, kind, note, created_by)
  select v_e.patient_id, v_e.hospital_id, v_e.id, 'clinician', m.region, m.side, m.kind, m.note, (select auth.uid())
  from private.parse_body_marks(p_marks) m;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The shared summary now includes where the patient marked symptoms.
create or replace function public.get_pre_consultation_report(p_pre_consultation_id uuid)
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
                              from public.urgent_flags f where f.pre_consultation_id = v_pc.id), '[]'::jsonb),
    'body_marks', coalesce((select jsonb_agg(jsonb_build_object('region', b.region, 'side', b.side, 'kind', b.kind,
                                                                 'note', b.note) order by b.region, b.side)
                            from public.body_marks b where b.pre_consultation_id = v_pc.id), '[]'::jsonb)
  ) into v_result
  from public.patient_profiles p
  join public.appointments a on a.id = v_pc.appointment_id
  where p.id = v_pc.patient_id;

  perform private.write_audit('pre_consultation.report_viewed', 'pre_consultations', v_pc.id,
    v_pc.hospital_id, v_pc.patient_id, jsonb_build_object('version', v_report.version));
  return v_result;
end;
$$;

-- =============================================================================
-- D49/D50 operational metrics
-- =============================================================================
-- Counts from 1 to 4 are withheld (null, suppressed); 0 and 5+ are shown.
create function private.suppress(p_value numeric, p_count bigint)
returns table (value numeric, suppressed boolean)
language sql
immutable
set search_path = ''
as $$
  select case when p_count between 1 and 4 then null else p_value end, p_count between 1 and 4;
$$;

-- Hospital admins: their hospital. Platform admins: any hospital, or all
-- together (p_hospital_id null). Totals only, never a row per patient.
--   weekly:  appointments, no_shows, emergency_accesses   (period_start = week)
--   window:  no_show_rate (%), median_hours_to_schedule, pre_consultation_share_rate (%),
--            emergency_unjustified, data_requests_on_time_rate (%), conversations_awaiting_reply
create function public.get_operational_metrics(p_hospital_id uuid default null, p_weeks integer default 12)
returns table (metric text, period_start date, value numeric, suppressed boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_weeks integer := least(greatest(coalesce(p_weeks, 12), 1), 52);
  v_from  date := (date_trunc('week', now()) - make_interval(weeks => v_weeks - 1))::date;
begin
  if p_hospital_id is null then
    if not private.is_platform_admin() then
      raise exception 'not_platform_admin' using errcode = '42501';
    end if;
  elsif not (private.is_hospital_admin(p_hospital_id) or private.is_platform_admin()) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;

  return query
  with weeks as (
    select generate_series(v_from, date_trunc('week', now())::date, interval '1 week')::date as wk
  ),
  appts as (
    select a.* from public.appointments a
    where (p_hospital_id is null or a.hospital_id = p_hospital_id)
      and coalesce(a.starts_at, a.created_at) >= v_from
  ),
  weekly as (
    select 'appointments'::text as m, w.wk,
           (select count(*) from appts a where a.status <> 'cancelled'
              and date_trunc('week', coalesce(a.starts_at, a.created_at))::date = w.wk) as n
    from weeks w
    union all
    select 'no_shows', w.wk,
           (select count(*) from appts a where a.status = 'no_show'
              and date_trunc('week', a.starts_at)::date = w.wk)
    from weeks w
    union all
    select 'emergency_accesses', w.wk,
           (select count(*) from public.record_access_sessions s
             where s.basis = 'emergency' and (p_hospital_id is null or s.hospital_id = p_hospital_id)
               and date_trunc('week', s.opened_at)::date = w.wk)
    from weeks w
  )
  select w.m, w.wk, s.value, s.suppressed
  from weekly w cross join lateral private.suppress(w.n, w.n) s;

  -- Window totals. Rates are withheld when their denominator is 1 to 4.
  return query
  with appts as (
    select a.* from public.appointments a
    where (p_hospital_id is null or a.hospital_id = p_hospital_id)
      and coalesce(a.starts_at, a.created_at) >= v_from
  ),
  booked as (
    select count(*) filter (where status in ('completed', 'no_show')) as attended_or_not,
           count(*) filter (where status = 'no_show') as no_shows
    from appts
  ),
  scheduling as (
    -- Requests later scheduled by staff: hours from request to the scheduling change.
    select percentile_cont(0.5) within group (order by extract(epoch from (al.created_at - a.created_at)) / 3600) as hours,
           count(*) as n
    from appts a
    join lateral (
      select l.created_at from public.audit_logs l
      where l.entity = 'appointments' and l.entity_id = a.id and l.action = 'appointments.update'
        and l.metadata -> 'changed' ? 'starts_at'
      order by l.created_at limit 1
    ) al on true
    where a.created_via = 'patient'
  ),
  pcs as (
    select count(*) as started, count(*) filter (where p.status = 'shared') as shared
    from public.pre_consultations p
    where (p_hospital_id is null or p.hospital_id = p_hospital_id) and p.started_at >= v_from
  ),
  emerg as (
    select count(*) as n from public.emergency_access_reviews r
    join public.record_access_sessions s on s.id = r.session_id
    where r.outcome = 'unjustified' and (p_hospital_id is null or s.hospital_id = p_hospital_id)
      and s.opened_at >= v_from
  ),
  requests as (
    select count(*) as answered, count(*) filter (where d.responded_at <= d.due_at) as on_time
    from public.data_subject_requests d
    where d.kind <> 'access' and d.status <> 'open' and d.created_at >= v_from
      and (p_hospital_id is null or d.hospital_id = p_hospital_id)
  ),
  waiting as (
    select count(*) as n from public.conversations c
    where c.status = 'open' and c.last_sender = 'patient'
      and (p_hospital_id is null or c.hospital_id = p_hospital_id)
  )
  select x.m, null::date, s.value, s.suppressed
  from (
    select 'no_show_rate'::text as m,
           round(100.0 * b.no_shows / nullif(b.attended_or_not, 0), 1) as v, b.attended_or_not as n from booked b
    union all
    select 'median_hours_to_schedule', round(sc.hours::numeric, 1), sc.n from scheduling sc
    union all
    select 'pre_consultation_share_rate', round(100.0 * p.shared / nullif(p.started, 0), 1), p.started from pcs p
    union all
    select 'emergency_unjustified', e.n, e.n from emerg e
    union all
    select 'data_requests_on_time_rate', round(100.0 * r.on_time / nullif(r.answered, 0), 1), r.answered from requests r
    union all
    select 'conversations_awaiting_reply', w.n, w.n from waiting w
  ) x
  cross join lateral private.suppress(x.v, x.n) s;
end;
$$;

-- A doctor's own workload: their tasks, not a statistic, so nothing is
-- withheld. Only their own rows are counted.
create function public.get_my_workload()
returns table (metric text, value integer)
language sql
stable
security definer
set search_path = ''
as $$
  select * from (values
    ('appointments_next_7_days', (select count(*)::int from public.appointments a
        where a.doctor_id = (select auth.uid()) and a.status in ('scheduled', 'checked_in')
          and a.starts_at between now() and now() + interval '7 days')),
    ('draft_visits', (select count(*)::int from public.encounters e
        where e.doctor_id = (select auth.uid()) and e.status = 'draft')),
    ('results_to_review', (select count(*)::int from public.investigation_results r
        join public.investigations i on i.id = r.investigation_id
        where i.ordered_by = (select auth.uid())
          and not exists (select 1 from public.investigation_results n where n.supersedes_id = r.id)
          and not exists (select 1 from public.result_reviews v where v.result_id = r.id))),
    ('conversations_awaiting_reply', (select count(*)::int from public.conversations c
        where c.status = 'open' and c.last_sender = 'patient'
          and private.is_on_care_team(c.patient_id, c.hospital_id))),
    ('correction_requests_open', (select count(*)::int from public.data_subject_requests d
        where d.kind = 'correction' and d.status = 'open' and private.can_answer_data_request(d)))
  ) t(metric, value)
  where (select auth.uid()) is not null;
$$;

-- -----------------------------------------------------------------------------
-- Execute grants
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.security_posture_problems() from authenticated;

revoke execute on function public.start_conversation(uuid, text, text, text) from public, anon;
revoke execute on function public.send_message(uuid, text, text) from public, anon;
revoke execute on function public.close_conversation(uuid, text) from public, anon;
revoke execute on function public.record_conversation_view(uuid) from public, anon;
revoke execute on function public.set_pre_consultation_body_marks(uuid, jsonb) from public, anon;
revoke execute on function public.set_encounter_body_marks(uuid, jsonb) from public, anon;
revoke execute on function public.get_operational_metrics(uuid, integer) from public, anon;
revoke execute on function public.get_my_workload() from public, anon;

grant execute on function public.start_conversation(uuid, text, text, text) to authenticated;
grant execute on function public.send_message(uuid, text, text) to authenticated;
grant execute on function public.close_conversation(uuid, text) to authenticated;
grant execute on function public.record_conversation_view(uuid) to authenticated;
grant execute on function public.set_pre_consultation_body_marks(uuid, jsonb) to authenticated;
grant execute on function public.set_encounter_body_marks(uuid, jsonb) to authenticated;
grant execute on function public.get_operational_metrics(uuid, integer) to authenticated;
grant execute on function public.get_my_workload() to authenticated;
