-- =============================================================================
-- Phase 8: pre-production hardening (D51–D55)
--
-- D51  Two-step sign-in (TOTP) for clinicians and administrators. Every staff
--      helper and every clinician-side policy now also requires an `aal2`
--      session, so a stolen password alone reads nothing. Recovery codes
--      (hashed), audited enrolment and removal, admin resets with a reason.
-- D52  Idle limits per country; a user's chart sessions close on sign-out.
-- D53  Uploaded documents stay pending until a malware scan, recorded by the
--      server, marks them clean; rejected files are quarantined.
-- D54  Security alerts (emergency bursts, failed lookups, sign-in failures,
--      overdue requests, blocked files) and a hash chain over the audit log.
-- D55  A shared rate limiter (sign-in, sign-up, password reset, AI turns,
--      exports) and dual control for refusing erasure or objection requests.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- D51: strong sessions
-- -----------------------------------------------------------------------------
-- True when the caller signed in with a second factor (Supabase `aal2`).
create function private.has_strong_session()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2';
$$;

-- Who must use two-step sign-in: anyone with a staff or platform role.
create function private.requires_mfa(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = p_user_id and p.is_platform_admin)
      or exists (select 1 from public.hospital_memberships m
                 where m.user_id = p_user_id and m.role in ('doctor', 'admin') and m.status = 'active')
      or exists (select 1 from public.licence_verifiers v where v.user_id = p_user_id and v.revoked_at is null);
$$;

-- The staff helpers answer "no" without a strong session. Checks about
-- another user (p_user_id given) are unchanged.
create or replace function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_strong_session() and coalesce(
    (select p.is_platform_admin from public.profiles p where p.id = (select auth.uid())),
    false
  );
$$;

create or replace function private.is_hospital_admin(p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_strong_session() and exists (
    select 1 from public.hospital_memberships m
    where m.user_id = (select auth.uid())
      and m.hospital_id = p_hospital_id
      and m.role = 'admin'
      and m.status = 'active'
  );
$$;

create or replace function private.admin_hospital_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.hospital_id from public.hospital_memberships m
  where private.has_strong_session()
    and m.user_id = (select auth.uid()) and m.role = 'admin' and m.status = 'active';
$$;

create or replace function private.doctor_hospital_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.hospital_id from public.hospital_memberships m
  where private.has_strong_session()
    and m.user_id = (select auth.uid()) and m.role = 'doctor' and m.status = 'active';
$$;

create or replace function private.is_active_doctor_at(p_hospital_id uuid, p_user_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_user_id is not null or private.has_strong_session()) and exists (
    select 1
    from public.hospital_memberships m
    join public.hospitals h on h.id = m.hospital_id
    where m.user_id = coalesce(p_user_id, (select auth.uid()))
      and m.hospital_id = p_hospital_id
      and m.role = 'doctor'
      and m.status = 'active'
      and h.status = 'active'
      and private.doctor_has_valid_licence(m.user_id)
  );
$$;

create or replace function private.is_licence_verifier(p_jurisdiction_code text default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_strong_session() and exists (
    select 1 from public.licence_verifiers v
    where v.user_id = (select auth.uid())
      and v.revoked_at is null
      and (p_jurisdiction_code is null or v.jurisdiction_code = p_jurisdiction_code)
  );
$$;

-- Clinician-side policies that compare auth.uid() directly also need a
-- strong session. Each keeps its own condition; the check is added in front.
do $$
declare
  r       record;
  v_count integer := 0;
begin
  for r in
    select p.tablename, p.policyname, p.qual
    from pg_policies p
    where p.schemaname = 'public' and (p.tablename, p.policyname) in (values
      ('appointments', 'appointments_read_doctor'),
      ('care_assignments', 'care_assignments_read_doctor'),
      ('patient_profiles', 'patient_profiles_read_appointment_doctor'),
      ('patient_profiles', 'patient_profiles_read_emergency'),
      ('patient_profiles', 'patient_profiles_read_treating_doctor'),
      ('emergency_access_reviews', 'emergency_reviews_read_accessor'),
      ('record_access_sessions', 'access_sessions_read_accessor'),
      ('sharing_consents', 'sharing_consents_read_grantee_doctor'))
  loop
    execute format('alter policy %I on public.%I using ((select private.has_strong_session()) and (%s))',
                   r.policyname, r.tablename, r.qual);
    v_count := v_count + 1;
  end loop;
  if v_count <> 8 then
    raise exception 'expected 8 clinician policies, found %', v_count;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- D51: recovery codes, resets, audit of factor changes
-- -----------------------------------------------------------------------------
create table private.mfa_recovery_codes (
  user_id    uuid not null references auth.users (id) on delete cascade,
  code_hash  text not null,
  created_at timestamptz not null default now(),
  used_at    timestamptz,
  primary key (user_id, code_hash)
);
alter table private.mfa_recovery_codes enable row level security;

-- An authorisation to remove a user's factors, consumed once by the server
-- (service role) when it calls the Auth admin API.
create table private.mfa_reset_grants (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  reason      text not null check (reason in ('recovery_code', 'admin_reset')),
  granted_by  uuid not null references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  consumed_at timestamptz
);
create index mfa_reset_grants_user_idx on private.mfa_reset_grants (user_id, created_at desc);
alter table private.mfa_reset_grants enable row level security;

create function public.get_my_mfa_status()
returns table (required boolean, enrolled boolean, strong boolean, recovery_codes_left integer)
language sql
stable
security definer
set search_path = ''
as $$
  select private.requires_mfa((select auth.uid())),
         exists (select 1 from auth.mfa_factors f
                 where f.user_id = (select auth.uid()) and f.factor_type = 'totp' and f.status = 'verified'),
         private.has_strong_session(),
         (select count(*)::integer from private.mfa_recovery_codes c
          where c.user_id = (select auth.uid()) and c.used_at is null);
$$;

-- Ten new one-time codes, shown once; replaces any earlier set. Needs the
-- second factor just verified.
create function public.create_mfa_recovery_codes()
returns setof text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_code text;
begin
  if v_uid is null or not private.has_strong_session() then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  delete from private.mfa_recovery_codes where user_id = v_uid;
  for i in 1..10 loop
    v_code := upper(encode(extensions.gen_random_bytes(5), 'hex'));
    insert into private.mfa_recovery_codes (user_id, code_hash)
    values (v_uid, extensions.crypt(v_code, extensions.gen_salt('bf', 6)));
    return next substr(v_code, 1, 5) || '-' || substr(v_code, 6, 5);
  end loop;
  perform private.write_audit('mfa.recovery_codes_created', 'profiles', v_uid, null, null, '{}'::jsonb);
end;
$$;

-- With a password-only session: a valid unused code authorises removing the
-- lost factor (the server then removes it and the user enrols again).
create function public.redeem_mfa_recovery_code(p_code text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Fa-f]', '', 'g'));
  v_hash text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  perform private.take_rate_limit('mfa_recovery', v_uid::text, 5, interval '1 hour');
  select c.code_hash into v_hash from private.mfa_recovery_codes c
  where c.user_id = v_uid and c.used_at is null and extensions.crypt(v_code, c.code_hash) = c.code_hash
  limit 1;
  if v_hash is null or char_length(v_code) <> 10 then
    perform private.write_audit('mfa.recovery_code_rejected', 'profiles', v_uid, null, null, '{}'::jsonb);
    return false;
  end if;
  update private.mfa_recovery_codes set used_at = now() where user_id = v_uid and code_hash = v_hash;
  insert into private.mfa_reset_grants (user_id, reason, granted_by) values (v_uid, 'recovery_code', v_uid);
  perform private.write_audit('mfa.recovery_code_used', 'profiles', v_uid, null, null, '{}'::jsonb);
  return true;
end;
$$;

-- An administrator resets a colleague's lost factor: platform admins for
-- anyone, hospital admins for doctors and admins of their hospital.
create function public.reset_staff_mfa(p_user_id uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := trim(coalesce(p_reason, ''));
  v_hospital uuid;
begin
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'cannot_reset_own_mfa' using errcode = '42501';
  end if;
  if not private.is_platform_admin() then
    select m.hospital_id into v_hospital from public.hospital_memberships m
    where m.user_id = p_user_id and m.status = 'active' and m.role in ('doctor', 'admin')
      and private.is_hospital_admin(m.hospital_id)
    limit 1;
    if v_hospital is null
       or exists (select 1 from public.profiles p where p.id = p_user_id and p.is_platform_admin) then
      raise exception 'not_hospital_admin' using errcode = '42501';
    end if;
  end if;
  if char_length(v_reason) not between 10 and 500 then
    raise exception 'mfa_reset_reason_required' using errcode = '22023';
  end if;
  insert into private.mfa_reset_grants (user_id, reason, granted_by) values (p_user_id, 'admin_reset', v_uid);
  perform private.write_audit('mfa.reset_authorized', 'profiles', p_user_id, v_hospital, null,
                              jsonb_build_object('reason', v_reason));
end;
$$;

-- Server only (service role): uses one recent grant. Returns false if none.
create function public.consume_mfa_reset(p_user_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select g.id into v_id from private.mfa_reset_grants g
  where g.user_id = p_user_id and g.consumed_at is null and g.created_at > now() - interval '10 minutes'
  order by g.created_at desc limit 1
  for update;
  if v_id is null then
    return false;
  end if;
  update private.mfa_reset_grants set consumed_at = now() where id = v_id;
  delete from private.mfa_recovery_codes where user_id = p_user_id;
  return true;
end;
$$;

-- Factor enrolment and removal are audited; removal is also told to the user.
create function private.audit_mfa_factor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.status = 'unverified' and new.status = 'verified' then
    perform private.write_audit('mfa.factor_enrolled', 'profiles', new.user_id, null, null,
                                jsonb_build_object('factor_type', new.factor_type));
  elsif tg_op = 'DELETE' and old.status = 'verified' then
    perform private.write_audit('mfa.factor_removed', 'profiles', old.user_id, null, null,
                                jsonb_build_object('factor_type', old.factor_type));
    insert into public.notifications (user_id, type, payload) values (old.user_id, 'security.mfa_removed', '{}'::jsonb);
  end if;
  return null;
end;
$$;
create trigger audit_mfa_factor after update or delete on auth.mfa_factors
  for each row execute function private.audit_mfa_factor();

-- -----------------------------------------------------------------------------
-- D52: idle limits; chart sessions close on sign-out
-- -----------------------------------------------------------------------------
alter table public.jurisdictions
  add column staff_idle_minutes   integer not null default 15 check (staff_idle_minutes between 5 and 60),
  add column patient_idle_minutes integer not null default 30 check (patient_idle_minutes between 5 and 120);

create function public.get_my_session_policy()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.requires_mfa(p.id) then j.staff_idle_minutes else j.patient_idle_minutes end
  from public.profiles p
  join public.jurisdictions j on j.code = p.jurisdiction_code
  where p.id = (select auth.uid());
$$;

alter table public.record_access_sessions drop constraint record_access_sessions_closed_reason_check,
  add constraint record_access_sessions_closed_reason_check check (closed_reason = any (array[
    'closed_by_user', 'consent_revoked', 'superseded', 'membership_ended', 'signed_out']));

create function public.close_my_chart_sessions()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r       public.record_access_sessions%rowtype;
  v_count integer := 0;
begin
  for r in
    update public.record_access_sessions s
       set closed_at = now(), closed_reason = 'signed_out'
     where s.accessor_id = (select auth.uid()) and s.closed_at is null
    returning s.*
  loop
    perform private.write_audit('chart.closed', 'record_access_sessions', r.id, r.hospital_id, r.patient_id,
                                jsonb_build_object('reason', 'signed_out'));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- D53: malware scanning of documents
-- -----------------------------------------------------------------------------
alter table public.documents
  add column scanned_at     timestamptz,
  add column scan_engine    text check (char_length(scan_engine) between 1 and 100),
  add column scan_signature text check (char_length(scan_signature) <= 200);

alter table public.documents disable trigger documents_guard;
alter table public.documents disable trigger audit_documents;
-- Files stored before scanning existed are marked as such, not as clean.
update public.documents
   set scanned_at = coalesce(available_at, created_at), scan_engine = 'not scanned (before Phase 8)'
 where status <> 'pending';
alter table public.documents enable trigger documents_guard;
alter table public.documents enable trigger audit_documents;

alter table public.documents
  drop constraint documents_available,
  add constraint documents_available check ((status in ('available', 'withdrawn')) = (available_at is not null)),
  add constraint documents_scanned check ((status = 'pending') = (scanned_at is null) and (scanned_at is null) = (scan_engine is null)),
  add constraint documents_signature check (scan_signature is null or status = 'quarantined');

create or replace function private.guard_document_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_fixed text[] := array['status', 'available_at', 'withdrawn_at', 'withdrawn_reason',
                          'scanned_at', 'scan_engine', 'scan_signature'];
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - v_fixed) = (to_jsonb(old) - v_fixed)
     and ((old.status = 'pending' and new.status in ('available', 'quarantined')
           and new.scanned_at is not null and new.withdrawn_at is null and new.withdrawn_reason is null)
          or (old.status = 'available' and new.status = 'withdrawn'
              and new.available_at = old.available_at and new.scanned_at = old.scanned_at
              and new.scan_engine = old.scan_engine)) then
    return new;
  end if;
  raise exception 'Documents cannot be changed or deleted' using errcode = 'P0001';
end;
$$;

-- Quarantined files are readable by nobody, not even the uploader.
create or replace function private.can_view_document(p_document_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_document_id
      and case d.status
            when 'available' then public.can_view_patient_record(d.patient_id, d.hospital_id, 'document', d.id)
            when 'withdrawn' then d.patient_id = private.current_patient_id()
            when 'quarantined' then false
            else d.uploaded_by = (select auth.uid())
          end
  );
$$;

-- The uploader still sees the row (title, status) of a blocked upload, so
-- they know it was refused; the file itself stays unreadable.
create policy documents_read_quarantined_uploader on public.documents
  for select to authenticated
  using (status = 'quarantined' and uploaded_by = (select auth.uid()));

create or replace function public.open_document(p_document_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.documents%rowtype;
begin
  select * into v_d from public.documents where id = p_document_id;
  if not found or v_d.status not in ('available', 'withdrawn') or not private.can_view_document(p_document_id) then
    raise exception 'document_not_found' using errcode = '42501';
  end if;
  perform private.write_audit('document.opened', 'documents', p_document_id, v_d.hospital_id, v_d.patient_id,
                              '{}'::jsonb);
  return v_d.storage_path;
end;
$$;

-- The client can no longer make its own upload available: only the server's
-- scan result can.
drop function public.confirm_document_upload(uuid);

-- Server only (service role): the scan result for an upload the server has
-- just stored. Clean files become available; others are quarantined, the
-- uploader is told and administrators are alerted.
create function public.record_document_scan(
  p_document_id uuid,
  p_clean       boolean,
  p_engine      text,
  p_signature   text default null
)
returns public.document_status
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_d public.documents%rowtype;
begin
  select * into v_d from public.documents where id = p_document_id for update;
  if not found or v_d.status <> 'pending' then
    raise exception 'document_not_found' using errcode = '42501';
  end if;
  if p_clean is null or char_length(trim(coalesce(p_engine, ''))) not between 1 and 100 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (
       select 1 from storage.objects o
       where o.bucket_id = 'patient-documents' and o.name = v_d.storage_path
         and coalesce((o.metadata ->> 'size')::bigint, -1) = v_d.size_bytes
         and o.metadata ->> 'mimetype' = v_d.mime_type) then
    raise exception 'document_upload_missing' using errcode = '22023';
  end if;
  if p_clean then
    update public.documents
       set status = 'available', available_at = now(), scanned_at = now(), scan_engine = trim(p_engine)
     where id = p_document_id;
    perform private.write_audit('document.uploaded', 'documents', p_document_id, v_d.hospital_id, v_d.patient_id,
      jsonb_build_object('uploader', v_d.uploader, 'category', v_d.category, 'scan_engine', trim(p_engine)));
    return 'available'::public.document_status;
  end if;
  update public.documents
     set status = 'quarantined', scanned_at = now(), scan_engine = trim(p_engine),
         scan_signature = left(nullif(trim(p_signature), ''), 200)
   where id = p_document_id;
  perform private.write_audit('document.quarantined', 'documents', p_document_id, v_d.hospital_id, v_d.patient_id,
    jsonb_build_object('scan_engine', trim(p_engine), 'signature', left(nullif(trim(p_signature), ''), 200)));
  insert into public.notifications (user_id, type, payload)
  values (v_d.uploaded_by, 'document.quarantined', '{}'::jsonb);
  perform private.raise_security_alert('malware_blocked', v_d.hospital_id, p_document_id::text, 1, 1);
  return 'quarantined'::public.document_status;
end;
$$;

-- -----------------------------------------------------------------------------
-- D54: security alerts
-- -----------------------------------------------------------------------------
alter table public.jurisdictions
  add column alert_emergency_hospital_24h integer not null default 5 check (alert_emergency_hospital_24h between 1 and 100),
  add column alert_emergency_patient_24h  integer not null default 2 check (alert_emergency_patient_24h between 1 and 100),
  add column alert_failed_lookups_24h     integer not null default 5 check (alert_failed_lookups_24h between 1 and 100),
  add column alert_sign_in_failures_15m   integer not null default 10 check (alert_sign_in_failures_15m between 1 and 1000);

create type public.security_alert_kind as enum (
  'emergency_burst_hospital', 'emergency_burst_patient', 'failed_lookups', 'sign_in_failures',
  'data_request_overdue', 'malware_blocked'
);

create table public.security_alerts (
  id               uuid primary key default gen_random_uuid(),
  kind             public.security_alert_kind not null,
  hospital_id      uuid references public.hospitals (id) on delete restrict,
  -- What the alert is about, as an id or a hash; never a name or free text.
  subject_key      text check (subject_key ~ '^[0-9a-f-]{1,64}$'),
  observed         integer not null check (observed >= 0),
  threshold        integer not null check (threshold >= 0),
  created_at       timestamptz not null default now(),
  acknowledged_by  uuid references public.profiles (id) on delete restrict,
  acknowledged_at  timestamptz,
  acknowledgement  text check (char_length(acknowledgement) <= 500),
  constraint security_alerts_ack check ((acknowledged_at is null) = (acknowledged_by is null))
);
create index security_alerts_hospital_idx on public.security_alerts (hospital_id, created_at desc);
create index security_alerts_open_idx on public.security_alerts (kind, subject_key, created_at desc);

create function private.guard_security_alert_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.acknowledged_at is null and new.acknowledged_at is not null
     and (to_jsonb(new) - array['acknowledged_by', 'acknowledged_at', 'acknowledgement'])
         = (to_jsonb(old) - array['acknowledged_by', 'acknowledged_at', 'acknowledgement']) then
    return new;
  end if;
  raise exception 'Security alerts cannot be changed or deleted' using errcode = 'P0001';
end;
$$;
create trigger security_alerts_guard before update or delete on public.security_alerts
  for each row execute function private.guard_security_alert_update();
create trigger audit_security_alerts after insert or update on public.security_alerts
  for each row execute function private.audit_row_change();

alter table public.security_alerts enable row level security;
create policy security_alerts_read on public.security_alerts
  for select to authenticated
  using ((select private.is_platform_admin())
         or hospital_id in (select private.admin_hospital_ids()));
grant select on public.security_alerts to authenticated;

-- One alert per kind and subject per 24 hours; hospital admins (when there is
-- a hospital) and platform admins are notified, with the kind only.
create function private.raise_security_alert(
  p_kind        public.security_alert_kind,
  p_hospital_id uuid,
  p_subject_key text,
  p_observed    integer,
  p_threshold   integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
begin
  if exists (select 1 from public.security_alerts a
             where a.kind = p_kind and a.hospital_id is not distinct from p_hospital_id
               and a.subject_key is not distinct from p_subject_key
               and a.created_at > now() - interval '24 hours') then
    return;
  end if;
  insert into public.security_alerts (kind, hospital_id, subject_key, observed, threshold)
  values (p_kind, p_hospital_id, p_subject_key, p_observed, p_threshold);
  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'kind', p_kind,
    'hospital_name', (select h.name from public.hospitals h where h.id = p_hospital_id)));
  insert into public.notifications (user_id, type, payload)
  select distinct u, 'security.alert', v_payload from (
    select m.user_id as u from public.hospital_memberships m
    where p_hospital_id is not null and m.hospital_id = p_hospital_id and m.role = 'admin' and m.status = 'active'
    union
    select p.id from public.profiles p where p.is_platform_admin
  ) x;
end;
$$;

create function public.acknowledge_security_alert(p_alert_id uuid, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_a public.security_alerts%rowtype;
begin
  select * into v_a from public.security_alerts where id = p_alert_id for update;
  if not found or not (private.is_platform_admin()
                       or (v_a.hospital_id is not null and private.is_hospital_admin(v_a.hospital_id))) then
    raise exception 'security_alert_not_found' using errcode = '42501';
  end if;
  if v_a.acknowledged_at is not null then
    raise exception 'security_alert_acknowledged' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_note, ''))) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.security_alerts
     set acknowledged_by = (select auth.uid()), acknowledged_at = now(),
         acknowledgement = nullif(trim(p_note), '')
   where id = p_alert_id;
end;
$$;

-- Emergency bursts: per hospital and per patient over 24 hours.
create function private.check_emergency_burst()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_j     public.jurisdictions%rowtype;
  v_count integer;
begin
  select j.* into v_j from public.hospitals h join public.jurisdictions j on j.code = h.jurisdiction_code
  where h.id = new.hospital_id;
  select count(*) into v_count from public.record_access_sessions s
  where s.hospital_id = new.hospital_id and s.basis = 'emergency' and s.opened_at > now() - interval '24 hours';
  if v_count >= v_j.alert_emergency_hospital_24h then
    perform private.raise_security_alert('emergency_burst_hospital', new.hospital_id, new.hospital_id::text,
                                         v_count, v_j.alert_emergency_hospital_24h);
  end if;
  select count(*) into v_count from public.record_access_sessions s
  where s.patient_id = new.patient_id and s.basis = 'emergency' and s.opened_at > now() - interval '24 hours';
  if v_count >= v_j.alert_emergency_patient_24h then
    perform private.raise_security_alert('emergency_burst_patient', new.hospital_id, new.patient_id::text,
                                         v_count, v_j.alert_emergency_patient_24h);
  end if;
  return null;
end;
$$;
create trigger check_emergency_burst after insert on public.record_access_sessions
  for each row when (new.basis = 'emergency') execute function private.check_emergency_burst();

-- Repeated failed record-number lookups by one doctor.
create function private.check_failed_lookups()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_threshold integer;
  v_count     integer;
begin
  select coalesce(min(j.alert_failed_lookups_24h), 5) into v_threshold
  from public.hospitals h join public.jurisdictions j on j.code = h.jurisdiction_code
  where h.id = new.hospital_id;
  select count(*) into v_count from public.audit_logs a
  where a.action = 'emergency.lookup_failed' and a.actor_id = new.actor_id
    and a.created_at > now() - interval '24 hours';
  if v_count >= v_threshold then
    perform private.raise_security_alert('failed_lookups', new.hospital_id, new.actor_id::text, v_count, v_threshold);
  end if;
  return null;
end;
$$;
create trigger check_failed_lookups after insert on public.audit_logs
  for each row when (new.action = 'emergency.lookup_failed') execute function private.check_failed_lookups();

-- -----------------------------------------------------------------------------
-- D55: rate limiter
-- -----------------------------------------------------------------------------
create table private.rate_limit_hits (
  bucket  text not null,
  subject text not null,
  hit_at  timestamptz not null default now()
);
create index rate_limit_hits_idx on private.rate_limit_hits (bucket, subject, hit_at desc);
alter table private.rate_limit_hits enable row level security;

-- Counts this hit, or refuses (rate_limited) once `p_max` are in the window.
create function private.take_rate_limit(p_bucket text, p_subject text, p_max integer, p_window interval)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from private.rate_limit_hits h
      where h.bucket = p_bucket and h.subject = p_subject and h.hit_at > now() - p_window) >= p_max then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  insert into private.rate_limit_hits (bucket, subject) values (p_bucket, p_subject);
end;
$$;

create function private.hits(p_bucket text, p_subject text, p_window interval)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from private.rate_limit_hits h
  where h.bucket = p_bucket and h.subject = p_subject and h.hit_at > now() - p_window;
$$;

-- Server only (service role), before calling Supabase Auth. Email and IP
-- arrive as keyed hashes, never in clear. Sign-in is limited on failures
-- only, so a busy clinician is never locked out by their own successes.
create function public.check_auth_rate_limit(p_action text, p_email_hash text, p_ip_hash text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_email_hash !~ '^[0-9a-f]{64}$' or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  case p_action
    when 'sign_in' then
      return private.hits('sign_in_failure:email', p_email_hash, interval '15 minutes') < 10
         and private.hits('sign_in_failure:ip', p_ip_hash, interval '15 minutes') < 50;
    when 'sign_up' then
      if private.hits('sign_up:email', p_email_hash, interval '1 hour') >= 5
         or private.hits('sign_up:ip', p_ip_hash, interval '1 hour') >= 50 then
        return false;
      end if;
      insert into private.rate_limit_hits (bucket, subject)
      values ('sign_up:email', p_email_hash), ('sign_up:ip', p_ip_hash);
      return true;
    when 'password_reset' then
      if private.hits('password_reset:email', p_email_hash, interval '1 hour') >= 5
         or private.hits('password_reset:ip', p_ip_hash, interval '1 hour') >= 20 then
        return false;
      end if;
      insert into private.rate_limit_hits (bucket, subject)
      values ('password_reset:email', p_email_hash), ('password_reset:ip', p_ip_hash);
      return true;
    else
      raise exception 'invalid_input' using errcode = '22023';
  end case;
end;
$$;

create function public.record_sign_in_failure(p_email_hash text, p_ip_hash text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_threshold integer;
  v_count     integer;
begin
  if p_email_hash !~ '^[0-9a-f]{64}$' or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into private.rate_limit_hits (bucket, subject)
  values ('sign_in_failure:email', p_email_hash), ('sign_in_failure:ip', p_ip_hash);
  select coalesce(min(j.alert_sign_in_failures_15m), 10) into v_threshold from public.jurisdictions j;
  v_count := private.hits('sign_in_failure:email', p_email_hash, interval '15 minutes');
  if v_count >= v_threshold then
    perform private.raise_security_alert('sign_in_failures', null, left(p_email_hash, 16), v_count, v_threshold);
  end if;
end;
$$;

-- Costly actions: AI turns and record downloads, per user.
create function private.limit_costly_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'pre_consultation_messages' then
    perform private.take_rate_limit('ai_turn', coalesce((select auth.uid())::text, 'system'), 60, interval '1 hour');
  else
    perform private.take_rate_limit('data_export', new.created_by::text, 5, interval '1 hour');
  end if;
  return new;
end;
$$;
create trigger limit_ai_turns before insert on public.pre_consultation_messages
  for each row when (new.role = 'patient') execute function private.limit_costly_action();
create trigger limit_data_exports before insert on public.data_subject_requests
  for each row when (new.kind = 'access') execute function private.limit_costly_action();

-- -----------------------------------------------------------------------------
-- D55: dual control when refusing erasure or objection
-- -----------------------------------------------------------------------------
alter table public.data_subject_requests
  add column refusal_proposed_by       uuid references public.profiles (id) on delete restrict,
  add column refusal_proposed_at       timestamptz,
  add column refusal_proposed_response text check (char_length(refusal_proposed_response) <= 4000),
  add constraint data_requests_refusal_proposal check (
    (refusal_proposed_by is null) = (refusal_proposed_at is null)
    and (refusal_proposed_by is null) = (refusal_proposed_response is null));

create or replace function public.answer_data_request(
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
  v_uid      uuid := (select auth.uid());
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

  -- D55: refusing erasure or objection is only proposed here; a second
  -- platform administrator confirms it (confirm_data_request_refusal).
  if v_r.kind in ('erasure', 'objection') and p_status = 'declined' then
    update public.data_subject_requests
       set refusal_proposed_by = v_uid, refusal_proposed_at = now(), refusal_proposed_response = v_response
     where id = p_request_id;
    insert into public.notifications (user_id, type, payload)
    select p.id, 'data_request.refusal_proposed', jsonb_build_object('request_id', p_request_id, 'kind', v_r.kind)
    from public.profiles p where p.is_platform_admin and p.id <> v_uid;
    perform private.write_audit('data_request.refusal_proposed', 'data_subject_requests', p_request_id,
      v_r.hospital_id, v_r.patient_id, jsonb_build_object('kind', v_r.kind));
    return;
  end if;

  update public.data_subject_requests
     set status = p_status, response = v_response, responded_by = v_uid, responded_at = now(),
         refusal_proposed_by = null, refusal_proposed_at = null, refusal_proposed_response = null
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

create function public.confirm_data_request_refusal(p_request_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_r    public.data_subject_requests%rowtype;
  v_uid  uuid := (select auth.uid());
  v_user uuid;
begin
  select * into v_r from public.data_subject_requests where id = p_request_id for update;
  if not found or v_r.kind not in ('erasure', 'objection') or not private.is_platform_admin() then
    raise exception 'data_request_not_found' using errcode = '42501';
  end if;
  if v_r.status <> 'open' or v_r.refusal_proposed_by is null then
    raise exception 'data_request_closed' using errcode = '22023';
  end if;
  if v_r.refusal_proposed_by = v_uid then
    raise exception 'second_admin_required' using errcode = '42501';
  end if;
  update public.data_subject_requests
     set status = 'declined', response = v_r.refusal_proposed_response, responded_by = v_uid, responded_at = now()
   where id = p_request_id;
  select p.user_id into v_user from public.patient_profiles p where p.id = v_r.patient_id;
  if v_user is not null then
    insert into public.notifications (user_id, type, payload)
    values (v_user, 'data_request.answered',
            jsonb_build_object('request_id', p_request_id, 'kind', v_r.kind, 'status', 'declined'));
  end if;
  perform private.write_audit('data_request.answered', 'data_subject_requests', p_request_id,
    v_r.hospital_id, v_r.patient_id,
    jsonb_build_object('kind', v_r.kind, 'status', 'declined', 'proposed_by', v_r.refusal_proposed_by));
end;
$$;

-- -----------------------------------------------------------------------------
-- D54: hash chain over the audit log
-- -----------------------------------------------------------------------------
alter table public.audit_logs
  add column chain_seq bigint,
  add column prev_hash text,
  add column row_hash  text;

create function private.audit_row_hash(p_prev text, r public.audit_logs)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(convert_to(concat_ws('|',
    p_prev, r.chain_seq::text, r.id::text, coalesce(r.actor_id::text, ''), coalesce(r.hospital_id::text, ''),
    coalesce(r.patient_id::text, ''), r.action, r.entity, coalesce(r.entity_id::text, ''), r.metadata::text,
    to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'UTF8'), 'sha256'), 'hex');
$$;

-- Existing rows are chained in id order once.
alter table public.audit_logs disable trigger audit_logs_append_only;
do $$
declare
  r      public.audit_logs%rowtype;
  v_prev text := repeat('0', 64);
  v_seq  bigint := 0;
begin
  for r in select * from public.audit_logs order by id loop
    v_seq := v_seq + 1;
    r.chain_seq := v_seq;
    r.prev_hash := v_prev;
    r.row_hash := private.audit_row_hash(v_prev, r);
    update public.audit_logs set chain_seq = r.chain_seq, prev_hash = r.prev_hash, row_hash = r.row_hash
     where id = r.id;
    v_prev := r.row_hash;
  end loop;
end;
$$;
alter table public.audit_logs enable trigger audit_logs_append_only;
alter table public.audit_logs
  alter column chain_seq set not null,
  alter column prev_hash set not null,
  alter column row_hash set not null;
create unique index audit_logs_chain_idx on public.audit_logs (chain_seq);

-- Each new row links to the previous one. Inserts are serialised by a
-- transaction lock so the chain has one order.
create function private.chain_audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seq  bigint;
  v_prev text;
begin
  perform pg_advisory_xact_lock(hashtext('healthassist.audit_chain'));
  select a.chain_seq, a.row_hash into v_seq, v_prev from public.audit_logs a order by a.chain_seq desc limit 1;
  new.chain_seq := coalesce(v_seq, 0) + 1;
  new.prev_hash := coalesce(v_prev, repeat('0', 64));
  new.row_hash := private.audit_row_hash(new.prev_hash, new);
  return new;
end;
$$;
create trigger audit_logs_chain before insert on public.audit_logs
  for each row execute function private.chain_audit_row();

-- Platform administrators: recompute the chain. A changed, removed or
-- inserted row breaks it at that point.
create function public.verify_audit_chain()
returns table (rows_checked bigint, first_broken_seq bigint, last_seq bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r        public.audit_logs%rowtype;
  v_prev   text := repeat('0', 64);
  v_seq    bigint := 0;
  v_broken bigint;
begin
  if not private.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;
  for r in select * from public.audit_logs order by chain_seq loop
    v_seq := v_seq + 1;
    if v_broken is null and (r.chain_seq <> v_seq or r.prev_hash <> v_prev
                             or r.row_hash <> private.audit_row_hash(r.prev_hash, r)) then
      v_broken := r.chain_seq;
    end if;
    v_prev := r.row_hash;
  end loop;
  return query select v_seq, v_broken, v_seq;
end;
$$;

-- -----------------------------------------------------------------------------
-- Scheduled work (pg_cron): overdue requests and limiter clean-up
-- -----------------------------------------------------------------------------
create function private.raise_scheduled_alerts()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in select d.id, d.hospital_id from public.data_subject_requests d
           where d.status = 'open' and d.due_at < now() loop
    perform private.raise_security_alert('data_request_overdue', r.hospital_id, r.id::text, 1, 0);
  end loop;
  delete from private.rate_limit_hits where hit_at < now() - interval '2 days';
end;
$$;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('healthassist-security-alerts', '*/15 * * * *', 'select private.raise_scheduled_alerts()');

-- -----------------------------------------------------------------------------
-- Execute grants
-- -----------------------------------------------------------------------------
revoke execute on function public.get_my_mfa_status() from public, anon;
revoke execute on function public.create_mfa_recovery_codes() from public, anon;
revoke execute on function public.redeem_mfa_recovery_code(text) from public, anon;
revoke execute on function public.reset_staff_mfa(uuid, text) from public, anon;
revoke execute on function public.consume_mfa_reset(uuid) from public, anon, authenticated;
revoke execute on function public.get_my_session_policy() from public, anon;
revoke execute on function public.close_my_chart_sessions() from public, anon;
revoke execute on function public.acknowledge_security_alert(uuid, text) from public, anon;
revoke execute on function public.check_auth_rate_limit(text, text, text) from public, anon, authenticated;
revoke execute on function public.record_sign_in_failure(text, text) from public, anon, authenticated;
revoke execute on function public.confirm_data_request_refusal(uuid) from public, anon;
revoke execute on function public.verify_audit_chain() from public, anon;
revoke execute on function public.record_document_scan(uuid, boolean, text, text) from public, anon, authenticated;

grant execute on function public.get_my_mfa_status() to authenticated;
grant execute on function public.create_mfa_recovery_codes() to authenticated;
grant execute on function public.redeem_mfa_recovery_code(text) to authenticated;
grant execute on function public.reset_staff_mfa(uuid, text) to authenticated;
grant execute on function public.consume_mfa_reset(uuid) to service_role;
grant execute on function public.get_my_session_policy() to authenticated;
grant execute on function public.close_my_chart_sessions() to authenticated;
grant execute on function public.acknowledge_security_alert(uuid, text) to authenticated;
grant execute on function public.check_auth_rate_limit(text, text, text) to service_role;
grant execute on function public.record_sign_in_failure(text, text) to service_role;
grant execute on function public.confirm_data_request_refusal(uuid) to authenticated;
grant execute on function public.verify_audit_chain() to authenticated;
grant execute on function public.record_document_scan(uuid, boolean, text, text) to service_role;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.security_posture_problems() from authenticated;
