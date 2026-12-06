-- =============================================================================
-- Phase 7a: safety and patient rights. ARCHITECTURE.md D41–D45.
--   D41 emergency ("break-glass") access: read-only, short, capped, notified,
--       reviewed by an administrator.
--   D42 in-app notifications inbox: marked read through a function; payloads
--       hold identifiers and names only, never clinical details.
--   D43 data-protection requests (Rwanda Law 058/2021): access/copy, correction,
--       erasure, objection, each with a status, a deadline and a written answer.
--   D44 per-country answer deadline (default 30 days, confirm with counsel) and
--       an empty retention_rules table. Nothing here deletes data.
-- RLS stays SELECT-only for new tables; every write is a SECURITY DEFINER
-- function that checks the caller and writes the audit log.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- D41: emergency sessions are read-only. Writes need a non-emergency session.
-- -----------------------------------------------------------------------------
create or replace function private.has_open_session(p_patient_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_doctor_at(p_hospital_id) and exists (
    select 1 from public.record_access_sessions s
    where s.patient_id = p_patient_id and s.accessor_id = (select auth.uid())
      and s.hospital_id = p_hospital_id and s.closed_at is null and s.expires_at > now()
      and s.basis <> 'emergency'
  );
$$;

-- Emergency sessions per doctor in the last 24 hours (D41 cap: 3).
create function private.emergency_sessions_today(p_doctor_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.record_access_sessions s
  where s.accessor_id = p_doctor_id and s.basis = 'emergency'
    and s.opened_at > now() - interval '24 hours';
$$;

-- -----------------------------------------------------------------------------
-- Notifications (D42): payloads carry identifiers, names, times and statuses
-- only. Any other key, or a nested value, is refused by the database.
-- -----------------------------------------------------------------------------
create function private.notification_payload_is_safe(p_payload jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_payload) = 'object' and not exists (
    select 1 from jsonb_each(p_payload) e
    where e.key <> all (array[
            'appointment_id', 'doctor_id', 'encounter_id', 'hospital_id', 'hospital_name',
            'investigation_id', 'invitation_id', 'jurisdiction_code', 'kind', 'licence_id',
            'outcome', 'pre_consultation_id', 'request_id', 'role', 'session_id', 'starts_at',
            'status'])
       or jsonb_typeof(e.value) in ('object', 'array')
  );
$$;

alter table public.notifications
  add constraint notifications_payload_safe check (private.notification_payload_is_safe(payload));

-- Read state changes only through mark_notifications_read (no client writes).
drop policy notifications_update_own on public.notifications;
revoke update on public.notifications from authenticated;

create function public.mark_notifications_read(p_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  update public.notifications
     set read_at = now()
   where user_id = v_uid and read_at is null
     and (p_ids is null or id = any (p_ids));
  get diagnostics v_count = row_count;
  if v_count > 0 then
    perform private.write_audit('notifications.marked_read', 'notifications', null, null, null,
                                jsonb_build_object('count', v_count));
  end if;
  return v_count;
end;
$$;

-- Everyone who should review an emergency at this hospital.
create function private.notify_emergency_reviewers(p_hospital_id uuid, p_type text, p_payload jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, type, payload)
  select distinct u.user_id, p_type, p_payload
  from (
    select m.user_id from public.hospital_memberships m
    where m.hospital_id = p_hospital_id and m.role = 'admin' and m.status = 'active'
    union
    select p.id from public.profiles p where p.is_platform_admin
  ) u;
$$;

-- -----------------------------------------------------------------------------
-- open_patient_chart (§5.3), D41: `p_emergency` opens a read-only emergency
-- session without a care relationship. Otherwise unchanged from Phase 5.
-- -----------------------------------------------------------------------------
create or replace function public.open_patient_chart(
  p_patient_id    uuid,
  p_hospital_id   uuid,
  p_reason        text default null,
  p_emergency     boolean default false,
  p_justification text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid           uuid := (select auth.uid());
  v_basis         public.access_basis;
  v_consent_id    uuid;
  v_minutes       integer;
  v_session_id    uuid;
  v_hospital      public.hospitals%rowtype;
  v_patient_user  uuid;
  v_justification text := nullif(trim(p_justification), '');
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not private.is_active_doctor_at(p_hospital_id) then
    raise exception 'not_an_active_verified_doctor' using errcode = '42501';
  end if;
  select * into v_hospital from public.hospitals h where h.id = p_hospital_id;

  if coalesce(p_emergency, false) then
    -- D41: the patient must be registered here; no care relationship needed.
    if not private.is_registered_at(p_patient_id, p_hospital_id) then
      raise exception 'patient_not_registered_here' using errcode = '42501';
    end if;
    if char_length(coalesce(v_justification, '')) < 20 or char_length(v_justification) > 2000 then
      raise exception 'emergency_justification_required' using errcode = '22023';
    end if;
    if private.emergency_sessions_today(v_uid) >= 3 then
      raise exception 'emergency_limit_reached' using errcode = '42501';
    end if;
    v_basis := 'emergency';
    v_minutes := v_hospital.emergency_session_minutes;
  else
    if not private.has_care_relationship(p_patient_id, v_uid, p_hospital_id) then
      raise exception 'no_care_relationship' using errcode = '42501';
    end if;
    select c.id into v_consent_id
    from public.sharing_consents c
    where c.patient_id = p_patient_id
      and c.status = 'active'
      and c.granted_at <= now()
      and (c.expires_at is null or c.expires_at > now())
      and (c.grantee_hospital_id = p_hospital_id or c.grantee_professional_id = v_uid)
    order by (c.scope = 'full_history') desc, c.granted_at desc
    limit 1;
    v_basis := case when v_consent_id is not null then 'consent'::public.access_basis
                    else 'own_hospital'::public.access_basis end;
    v_minutes := v_hospital.access_session_minutes;
    v_justification := null;
  end if;

  update public.record_access_sessions
     set closed_at = now(), closed_reason = 'superseded'
   where accessor_id = v_uid and patient_id = p_patient_id and hospital_id = p_hospital_id
     and closed_at is null;

  insert into public.record_access_sessions (
    patient_id, accessor_id, hospital_id, basis, consent_id, reason, justification, expires_at
  ) values (
    p_patient_id, v_uid, p_hospital_id, v_basis, v_consent_id, left(p_reason, 500), v_justification,
    now() + make_interval(mins => v_minutes)
  )
  returning id into v_session_id;

  if v_basis = 'emergency' then
    -- The patient is told at once; administrators must review (D41).
    select p.user_id into v_patient_user from public.patient_profiles p where p.id = p_patient_id;
    if v_patient_user is not null then
      insert into public.notifications (user_id, type, payload)
      values (v_patient_user, 'access.emergency_opened',
              jsonb_build_object('session_id', v_session_id, 'hospital_id', p_hospital_id,
                                 'hospital_name', v_hospital.name));
    end if;
    perform private.notify_emergency_reviewers(p_hospital_id, 'emergency.review_needed',
      jsonb_build_object('session_id', v_session_id, 'hospital_id', p_hospital_id,
                         'hospital_name', v_hospital.name));
    perform private.write_audit(
      'chart.emergency_opened', 'record_access_sessions', v_session_id, p_hospital_id, p_patient_id,
      jsonb_build_object('basis', v_basis, 'minutes', v_minutes)
    );
  else
    perform private.write_audit(
      'chart.opened', 'record_access_sessions', v_session_id, p_hospital_id, p_patient_id,
      jsonb_build_object('basis', v_basis, 'consent_id', v_consent_id,
                         'holds_records', private.hospital_holds_records(p_patient_id, p_hospital_id))
    );
  end if;
  return v_session_id;
end;
$$;

-- Emergencies start from the patient's HealthAssist record number (printed on
-- their card), never from a search. An unknown number and a patient not
-- registered here give the same answer: no patient (null). Failed lookups are
-- audited (raising would roll the audit back), and ten in 24 hours stop the
-- doctor's emergency access until the window passes.
create function public.open_emergency_chart(
  p_hospital_id   uuid,
  p_record_number text,
  p_justification text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_patient uuid;
begin
  if not private.is_active_doctor_at(p_hospital_id) then
    raise exception 'not_an_active_verified_doctor' using errcode = '42501';
  end if;
  if (select count(*) from public.audit_logs a
      where a.actor_id = v_uid and a.action = 'emergency.lookup_failed'
        and a.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'emergency_limit_reached' using errcode = '42501';
  end if;
  select p.id into v_patient from public.patient_profiles p
  where p.record_number = upper(trim(p_record_number));
  if v_patient is null or not private.is_registered_at(v_patient, p_hospital_id) then
    perform private.write_audit('emergency.lookup_failed', 'hospitals', p_hospital_id, p_hospital_id, null);
    return null;
  end if;
  perform public.open_patient_chart(v_patient, p_hospital_id, null, true, p_justification);
  return v_patient;
end;
$$;

-- During an emergency session the doctor sees who the patient is.
create policy patient_profiles_read_emergency on public.patient_profiles
  for select to authenticated
  using (exists (
    select 1 from public.record_access_sessions s
    where s.patient_id = patient_profiles.id
      and s.accessor_id = (select auth.uid())
      and s.basis = 'emergency'
      and s.closed_at is null and s.expires_at > now()
      and private.is_active_doctor_at(s.hospital_id)
  ));

-- -----------------------------------------------------------------------------
-- D41 review: every emergency is reviewed by an administrator of that hospital
-- or a platform administrator — never by the doctor who opened it.
-- -----------------------------------------------------------------------------
create function private.can_review_emergency(p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_platform_admin() or private.is_hospital_admin(p_hospital_id);
$$;

create function public.review_emergency_access(
  p_session_id uuid,
  p_outcome    public.emergency_review_outcome,
  p_notes      text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_s     public.record_access_sessions%rowtype;
  v_notes text := nullif(trim(p_notes), '');
  v_user  uuid;
  v_id    uuid;
begin
  select * into v_s from public.record_access_sessions where id = p_session_id;
  if not found or v_s.basis <> 'emergency' or not private.can_review_emergency(v_s.hospital_id) then
    raise exception 'emergency_session_not_found' using errcode = '42501';
  end if;
  if v_s.accessor_id = v_uid then
    raise exception 'cannot_review_own_emergency' using errcode = '42501';
  end if;
  if p_outcome is null or char_length(coalesce(v_notes, '')) > 4000
     or (p_outcome <> 'justified' and char_length(coalesce(v_notes, '')) < 10) then
    raise exception 'emergency_review_notes_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.emergency_access_reviews r where r.session_id = p_session_id) then
    raise exception 'emergency_already_reviewed' using errcode = '23505';
  end if;

  insert into public.emergency_access_reviews (session_id, reviewer_id, outcome, notes)
  values (p_session_id, v_uid, p_outcome, v_notes)
  returning id into v_id;

  select p.user_id into v_user from public.patient_profiles p where p.id = v_s.patient_id;
  insert into public.notifications (user_id, type, payload)
  select u, 'access.emergency_reviewed',
         jsonb_build_object('session_id', p_session_id, 'outcome', p_outcome)
  from unnest(array[v_user, v_s.accessor_id]) u
  where u is not null;

  perform private.write_audit('emergency.reviewed', 'emergency_access_reviews', v_id,
    v_s.hospital_id, v_s.patient_id, jsonb_build_object('session_id', p_session_id, 'outcome', p_outcome));
  return v_id;
end;
$$;

-- The doctor who opened an emergency sees its review (they are notified of it).
create policy emergency_reviews_read_accessor on public.emergency_access_reviews
  for select to authenticated
  using (exists (
    select 1 from public.record_access_sessions s
    where s.id = emergency_access_reviews.session_id and s.accessor_id = (select auth.uid())
  ));

-- The review queue. Shows the record number, not the patient's name: the
-- reviewer judges the doctor's justification, not the patient.
create function public.get_emergency_access_reviews(p_pending_only boolean default false)
returns table (
  session_id     uuid,
  hospital_id    uuid,
  hospital_name  text,
  doctor_name    text,
  record_number  text,
  justification  text,
  opened_at      timestamptz,
  expires_at     timestamptz,
  closed_at      timestamptz,
  outcome        public.emergency_review_outcome,
  notes          text,
  reviewer_name  text,
  reviewed_at    timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.hospital_id, h.name, d.full_name, p.record_number, s.justification,
         s.opened_at, s.expires_at, s.closed_at, r.outcome, r.notes, rv.full_name, r.reviewed_at
  from public.record_access_sessions s
  join public.hospitals h on h.id = s.hospital_id
  join public.profiles d on d.id = s.accessor_id
  join public.patient_profiles p on p.id = s.patient_id
  left join public.emergency_access_reviews r on r.session_id = s.id
  left join public.profiles rv on rv.id = r.reviewer_id
  where s.basis = 'emergency'
    and private.can_review_emergency(s.hospital_id)
    and (not coalesce(p_pending_only, false) or r.id is null)
  order by (r.id is null) desc, s.opened_at desc
  limit 200;
$$;

-- Patients see each access, the emergency justification and the review outcome.
drop function public.get_my_access_history(integer);
create function public.get_my_access_history(p_limit integer default 50)
returns table (
  id             uuid,
  accessor_name  text,
  hospital_name  text,
  basis          public.access_basis,
  reason         text,
  justification  text,
  opened_at      timestamptz,
  expires_at     timestamptz,
  closed_at      timestamptz,
  review_outcome public.emergency_review_outcome,
  reviewed_at    timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, p.full_name, h.name, s.basis, s.reason, s.justification,
         s.opened_at, s.expires_at, s.closed_at, r.outcome, r.reviewed_at
  from public.record_access_sessions s
  join public.profiles p on p.id = s.accessor_id
  join public.hospitals h on h.id = s.hospital_id
  left join public.emergency_access_reviews r on r.session_id = s.id
  where s.patient_id = private.current_patient_id()
  order by s.opened_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- -----------------------------------------------------------------------------
-- D44: answer deadline per country. 30 days is a placeholder until counsel
-- confirms the period under Law 058/2021.
-- -----------------------------------------------------------------------------
alter table public.jurisdictions
  add column data_request_days integer not null default 30 check (data_request_days between 1 and 90);
comment on column public.jurisdictions.data_request_days is
  'Days to answer a data-protection request. Default 30: confirm with counsel (D44).';

-- Retention periods, to be filled by counsel. Nothing reads this table to
-- delete data; it records what has been agreed.
create table public.retention_rules (
  id                uuid primary key default gen_random_uuid(),
  jurisdiction_code char(2) not null references public.jurisdictions (code),
  record_kind       text not null check (record_kind ~ '^[a-z_]+$'),
  retain_years      integer check (retain_years between 1 and 100),
  legal_basis       text not null check (char_length(legal_basis) between 5 and 1000),
  confirmed_by      text check (char_length(confirmed_by) <= 200),
  created_at        timestamptz not null default now(),
  unique (jurisdiction_code, record_kind)
);
alter table public.retention_rules enable row level security;
grant select on public.retention_rules to authenticated;
create policy retention_rules_read_platform_admin on public.retention_rules
  for select to authenticated using ((select private.is_platform_admin()));
create trigger audit_retention_rules after insert or update or delete on public.retention_rules
  for each row execute function private.audit_row_change();

-- -----------------------------------------------------------------------------
-- D43: data-protection requests.
-- -----------------------------------------------------------------------------
create type public.data_request_kind as enum ('access', 'correction', 'erasure', 'objection');
create type public.data_request_status as enum ('open', 'completed', 'declined');

create table public.data_subject_requests (
  id            uuid primary key default gen_random_uuid(),
  patient_id    uuid not null references public.patient_profiles (id) on delete restrict,
  kind          public.data_request_kind not null,
  -- Corrections go to the hospital that holds the record.
  hospital_id   uuid references public.hospitals (id) on delete restrict,
  resource_type public.record_resource_type,
  resource_id   uuid,
  details       text not null check (char_length(details) between 1 and 2000),
  status        public.data_request_status not null default 'open',
  due_at        timestamptz not null,
  response      text check (char_length(response) <= 4000),
  responded_by  uuid references public.profiles (id) on delete restrict,
  responded_at  timestamptz,
  created_by    uuid not null references public.profiles (id) on delete restrict,
  created_at    timestamptz not null default now(),
  constraint data_requests_correction_hospital check ((kind = 'correction') = (hospital_id is not null)),
  constraint data_requests_resource_pair check ((resource_type is null) = (resource_id is null)),
  constraint data_requests_answered check (
    (status = 'open') = (responded_at is null)
    and (status = 'open' or (response is not null and responded_by is not null)))
);

create index data_subject_requests_patient_idx on public.data_subject_requests (patient_id, created_at desc);
create index data_subject_requests_hospital_idx on public.data_subject_requests (hospital_id, status)
  where hospital_id is not null;
create index data_subject_requests_open_idx on public.data_subject_requests (kind, due_at) where status = 'open';
create index data_subject_requests_responded_by_idx on public.data_subject_requests (responded_by)
  where responded_by is not null;
create index data_subject_requests_created_by_idx on public.data_subject_requests (created_by);

-- Only an open request may change, and only to its answer.
create function private.guard_data_request_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or old.status <> 'open'
     or (new.patient_id, new.kind, new.hospital_id, new.resource_type, new.resource_id,
         new.details, new.due_at, new.created_by, new.created_at)
        is distinct from
        (old.patient_id, old.kind, old.hospital_id, old.resource_type, old.resource_id,
         old.details, old.due_at, old.created_by, old.created_at) then
    raise exception 'data_request_closed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger data_subject_requests_guard
  before update or delete on public.data_subject_requests
  for each row execute function private.guard_data_request_update();

-- Who answers: a verified doctor at the hospital who cares for the patient
-- (corrections); a platform administrator (erasure and objection).
create function private.can_answer_data_request(p_request public.data_subject_requests)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_request.kind
    when 'correction' then
      private.is_active_doctor_at(p_request.hospital_id)
      and private.has_care_relationship(p_request.patient_id, (select auth.uid()), p_request.hospital_id)
    when 'erasure' then private.is_platform_admin()
    when 'objection' then private.is_platform_admin()
    else false
  end;
$$;

alter table public.data_subject_requests enable row level security;
grant select on public.data_subject_requests to authenticated;
create policy data_requests_read_own on public.data_subject_requests
  for select to authenticated using (patient_id = (select private.current_patient_id()));
create policy data_requests_read_answerer on public.data_subject_requests
  for select to authenticated using (private.can_answer_data_request(data_subject_requests));

create function private.data_request_due(p_patient_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select now() + make_interval(days => coalesce((
    select j.data_request_days from public.patient_profiles p
    join public.jurisdictions j on j.code = p.jurisdiction_code
    where p.id = p_patient_id), 30));
$$;

-- Access/copy: the download is immediate; this records it (D43).
create function public.record_my_data_export()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_id      uuid;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  insert into public.data_subject_requests (patient_id, kind, details, status, due_at, response,
                                            responded_by, responded_at, created_by)
  values (v_patient, 'access', 'Copy of my record (download)', 'completed', now(),
          'Downloaded at once', (select auth.uid()), now(), (select auth.uid()))
  returning id into v_id;
  perform private.write_audit('data_request.exported', 'data_subject_requests', v_id, null, v_patient);
  return v_id;
end;
$$;

create function public.submit_data_request(
  p_kind          public.data_request_kind,
  p_details       text,
  p_hospital_id   uuid default null,
  p_resource_type public.record_resource_type default null,
  p_resource_id   uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_details text := trim(p_details);
  v_id      uuid;
  v_due     timestamptz;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  if p_kind is null or p_kind = 'access' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if char_length(coalesce(v_details, '')) < 10 or char_length(v_details) > 2000 then
    raise exception 'data_request_details_required' using errcode = '22023';
  end if;
  if (p_resource_type is null) <> (p_resource_id is null) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_kind = 'correction' then
    if p_hospital_id is null or not private.is_registered_at(v_patient, p_hospital_id) then
      raise exception 'hospital_not_holding_records' using errcode = '22023';
    end if;
  elsif p_hospital_id is not null or p_resource_type is not null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  v_due := private.data_request_due(v_patient);
  insert into public.data_subject_requests (patient_id, kind, hospital_id, resource_type, resource_id,
                                            details, due_at, created_by)
  values (v_patient, p_kind, p_hospital_id, p_resource_type, p_resource_id, v_details, v_due,
          (select auth.uid()))
  returning id into v_id;

  if p_kind = 'correction' then
    -- The patient's doctors at that hospital.
    insert into public.notifications (user_id, type, payload)
    select distinct c.doctor_id, 'data_request.received',
           jsonb_build_object('request_id', v_id, 'kind', p_kind, 'hospital_id', p_hospital_id,
                              'hospital_name', (select h.name from public.hospitals h where h.id = p_hospital_id))
    from public.care_assignments c
    where c.patient_id = v_patient and c.hospital_id = p_hospital_id
      and c.starts_at <= now() and (c.ends_at is null or c.ends_at > now());
  else
    insert into public.notifications (user_id, type, payload)
    select p.id, 'data_request.received', jsonb_build_object('request_id', v_id, 'kind', p_kind)
    from public.profiles p where p.is_platform_admin;
  end if;

  perform private.write_audit('data_request.submitted', 'data_subject_requests', v_id, p_hospital_id,
    v_patient, jsonb_build_object('kind', p_kind, 'due_at', v_due));
  return v_id;
end;
$$;

create function public.answer_data_request(
  p_request_id uuid,
  p_status     public.data_request_status,
  p_response   text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r        public.data_subject_requests%rowtype;
  v_response text := trim(p_response);
  v_user     uuid;
  v_min      integer;
begin
  select * into v_r from public.data_subject_requests where id = p_request_id for update;
  if not found or not private.can_answer_data_request(v_r) then
    raise exception 'data_request_not_found' using errcode = '42501';
  end if;
  if v_r.status <> 'open' then
    raise exception 'data_request_closed' using errcode = '22023';
  end if;
  if p_status is null or p_status = 'open' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- Erasure and objection answers must give the legal reason (D43).
  v_min := 20;
  if v_r.kind = 'correction' then
    v_min := 10;
  end if;
  if char_length(coalesce(v_response, '')) < v_min or char_length(v_response) > 4000 then
    raise exception 'data_request_response_required' using errcode = '22023';
  end if;

  update public.data_subject_requests
     set status = p_status, response = v_response, responded_by = (select auth.uid()), responded_at = now()
   where id = p_request_id;

  select p.user_id into v_user from public.patient_profiles p where p.id = v_r.patient_id;
  if v_user is not null then
    insert into public.notifications (user_id, type, payload)
    values (v_user, 'data_request.answered',
            jsonb_build_object('request_id', p_request_id, 'kind', v_r.kind, 'status', p_status));
  end if;
  perform private.write_audit('data_request.answered', 'data_subject_requests', p_request_id,
    v_r.hospital_id, v_r.patient_id, jsonb_build_object('kind', v_r.kind, 'status', p_status));
end;
$$;

-- Counts only (no request text) for administrators' dashboards: unreviewed
-- emergencies, and open or overdue requests they are responsible for.
create function public.get_safety_counts(p_hospital_id uuid default null)
returns table (
  emergencies_unreviewed integer,
  corrections_open       integer,
  corrections_overdue    integer,
  rights_open            integer,
  rights_overdue         integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select count(*)::int from public.record_access_sessions s
      where s.basis = 'emergency'
        and (case when p_hospital_id is null then private.is_platform_admin()
                  else s.hospital_id = p_hospital_id and private.can_review_emergency(p_hospital_id) end)
        and not exists (select 1 from public.emergency_access_reviews r where r.session_id = s.id)),
    (select count(*)::int from public.data_subject_requests d
      where d.kind = 'correction' and d.status = 'open' and p_hospital_id is not null
        and d.hospital_id = p_hospital_id and private.is_hospital_admin(p_hospital_id)),
    (select count(*)::int from public.data_subject_requests d
      where d.kind = 'correction' and d.status = 'open' and d.due_at < now() and p_hospital_id is not null
        and d.hospital_id = p_hospital_id and private.is_hospital_admin(p_hospital_id)),
    (select count(*)::int from public.data_subject_requests d
      where d.kind in ('erasure', 'objection') and d.status = 'open' and private.is_platform_admin()),
    (select count(*)::int from public.data_subject_requests d
      where d.kind in ('erasure', 'objection') and d.status = 'open' and d.due_at < now()
        and private.is_platform_admin());
$$;

-- -----------------------------------------------------------------------------
-- D45: the security posture, as data the test suite checks. Returns one row
-- per problem; an empty result means: every table in public and private has
-- RLS on; clients (anon, authenticated) hold no table-wide write privilege,
-- no DELETE/TRUNCATE, and only the reviewed column writes listed here, each
-- covered by a policy; every SECURITY DEFINER function pins search_path.
-- Adding a client write means adding it here, in review.
-- -----------------------------------------------------------------------------
create function private.security_posture_problems()
returns table (problem text, object text)
language sql
stable
security definer
set search_path = ''
as $$
  with allowed(tbl, priv, col) as (values
    -- Phase 1 self-service and administration, each with an RLS policy.
    ('care_assignments', 'INSERT', 'assigned_by'), ('care_assignments', 'INSERT', 'hospital_id'),
    ('care_assignments', 'INSERT', 'ends_at'), ('care_assignments', 'INSERT', 'patient_id'),
    ('care_assignments', 'INSERT', 'doctor_id'), ('care_assignments', 'INSERT', 'starts_at'),
    ('care_assignments', 'UPDATE', 'ends_at'),
    ('departments', 'INSERT', 'active'), ('departments', 'INSERT', 'name'),
    ('departments', 'INSERT', 'hospital_id'),
    ('departments', 'UPDATE', 'name'), ('departments', 'UPDATE', 'active'),
    ('doctor_licences', 'UPDATE', 'document_path'),
    ('doctor_profiles', 'INSERT', 'user_id'), ('doctor_profiles', 'INSERT', 'specialty'),
    ('doctor_profiles', 'UPDATE', 'specialty'),
    ('hospital_memberships', 'UPDATE', 'status'), ('hospital_memberships', 'UPDATE', 'department_id'),
    ('hospitals', 'INSERT', 'jurisdiction_code'), ('hospitals', 'INSERT', 'name'),
    ('hospitals', 'INSERT', 'slug'), ('hospitals', 'UPDATE', 'name'),
    ('licensing_authorities', 'INSERT', 'profession'), ('licensing_authorities', 'INSERT', 'registry_url'),
    ('licensing_authorities', 'INSERT', 'name'), ('licensing_authorities', 'INSERT', 'jurisdiction_code'),
    ('licensing_authorities', 'INSERT', 'abbreviation'),
    ('licensing_authorities', 'UPDATE', 'profession'), ('licensing_authorities', 'UPDATE', 'abbreviation'),
    ('licensing_authorities', 'UPDATE', 'name'), ('licensing_authorities', 'UPDATE', 'active'),
    ('licensing_authorities', 'UPDATE', 'registry_url'),
    ('patient_profiles', 'INSERT', 'jurisdiction_code'), ('patient_profiles', 'INSERT', 'full_name'),
    ('patient_profiles', 'INSERT', 'emergency_contact_relationship'),
    ('patient_profiles', 'INSERT', 'emergency_contact_phone'),
    ('patient_profiles', 'INSERT', 'emergency_contact_name'), ('patient_profiles', 'INSERT', 'date_of_birth'),
    ('patient_profiles', 'INSERT', 'created_by'), ('patient_profiles', 'INSERT', 'sex_at_birth'),
    ('patient_profiles', 'INSERT', 'user_id'), ('patient_profiles', 'INSERT', 'phone'),
    ('patient_profiles', 'UPDATE', 'emergency_contact_relationship'), ('patient_profiles', 'UPDATE', 'phone'),
    ('patient_profiles', 'UPDATE', 'emergency_contact_name'), ('patient_profiles', 'UPDATE', 'date_of_birth'),
    ('patient_profiles', 'UPDATE', 'sex_at_birth'), ('patient_profiles', 'UPDATE', 'emergency_contact_phone'),
    ('patient_profiles', 'UPDATE', 'full_name'),
    ('policy_acceptances', 'INSERT', 'user_id'), ('policy_acceptances', 'INSERT', 'policy_id'),
    ('policy_acceptances', 'INSERT', 'action'),
    ('profiles', 'UPDATE', 'phone'), ('profiles', 'UPDATE', 'full_name'),
    ('profiles', 'UPDATE', 'preferred_locale')
  )
  select 'rls_disabled', n.nspname || '.' || c.relname
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private') and c.relkind in ('r', 'p') and not c.relrowsecurity
  union all
  select 'table_write_grant', g.table_name || ':' || g.grantee || ':' || g.privilege_type
  from information_schema.role_table_grants g
  where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated', 'PUBLIC')
    and g.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
  union all
  select 'column_write_not_allowed', p.table_name || '.' || p.column_name || ':' || p.grantee || ':' || p.privilege_type
  from information_schema.column_privileges p
  where p.table_schema = 'public' and p.grantee in ('anon', 'authenticated', 'PUBLIC')
    and p.privilege_type in ('INSERT', 'UPDATE')
    and (p.grantee <> 'authenticated'
         or (p.table_name, p.privilege_type, p.column_name) not in (select tbl, priv, col from allowed))
  union all
  select 'write_grant_without_policy', a.tbl || ':' || a.priv
  from (select distinct tbl, priv from allowed) a
  where not exists (
    select 1 from pg_policies pol
    where pol.schemaname = 'public' and pol.tablename = a.tbl and pol.cmd in (a.priv, 'ALL'))
  union all
  select 'security_definer_without_search_path', n.nspname || '.' || p.proname
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%');
$$;

-- -----------------------------------------------------------------------------
-- Execute grants
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
-- The posture check is for the test suite and operators, not for clients.
revoke execute on function private.security_posture_problems() from authenticated;

revoke execute on function public.mark_notifications_read(uuid[]) from public, anon;
revoke execute on function public.open_emergency_chart(uuid, text, text) from public, anon;
revoke execute on function public.review_emergency_access(uuid, public.emergency_review_outcome, text) from public, anon;
revoke execute on function public.get_emergency_access_reviews(boolean) from public, anon;
revoke execute on function public.get_my_access_history(integer) from public, anon;
revoke execute on function public.record_my_data_export() from public, anon;
revoke execute on function public.submit_data_request(public.data_request_kind, text, uuid, public.record_resource_type, uuid) from public, anon;
revoke execute on function public.answer_data_request(uuid, public.data_request_status, text) from public, anon;
revoke execute on function public.get_safety_counts(uuid) from public, anon;

grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
grant execute on function public.open_emergency_chart(uuid, text, text) to authenticated;
grant execute on function public.review_emergency_access(uuid, public.emergency_review_outcome, text) to authenticated;
grant execute on function public.get_emergency_access_reviews(boolean) to authenticated;
grant execute on function public.get_my_access_history(integer) to authenticated;
grant execute on function public.record_my_data_export() to authenticated;
grant execute on function public.submit_data_request(public.data_request_kind, text, uuid, public.record_resource_type, uuid) to authenticated;
grant execute on function public.answer_data_request(uuid, public.data_request_status, text) to authenticated;
grant execute on function public.get_safety_counts(uuid) to authenticated;
