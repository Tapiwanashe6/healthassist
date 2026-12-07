-- Phase 11: production readiness (D66–D70).
--   D66: the last client write policies (Phases 1–2) are replaced by
--        functions that check the role, validate and audit; clients keep no
--        INSERT/UPDATE grants on any public table.
--   D68: daily audit-chain anchors and a weekly report (counts only), sent
--        by the delivery worker to the data protection officer's mailbox.
--   D69: a health/readiness check for the server.
--   D70: per-address limits for public endpoints (keyed hashes only).

-- -----------------------------------------------------------------------------
-- D66: functions in place of client writes
-- -----------------------------------------------------------------------------

-- Interface language, on the caller's own profile.
create function public.set_my_locale(p_locale text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_locale is null or p_locale not in ('en', 'rw') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.profiles set preferred_locale = p_locale
  where id = v_uid and preferred_locale is distinct from p_locale;
  if found then
    perform private.write_audit('profile.locale_changed', 'profiles', v_uid, null, null,
                                jsonb_build_object('locale', p_locale));
  end if;
end;
$$;

-- Accepting the current terms and privacy notice (never record sharing:
-- that is a consent, made with grant_sharing_consent).
create function public.accept_policies(p_policy_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_policy_ids is null or cardinality(p_policy_ids) not between 1 and 10
     or exists (select 1 from unnest(p_policy_ids) i
                where not exists (select 1 from public.consent_policies cp
                                  where cp.id = i and cp.kind <> 'record_sharing')) then
    raise exception 'invalid_or_outdated_policy' using errcode = '22023';
  end if;
  insert into public.policy_acceptances (user_id, policy_id, action)
  select v_uid, i, 'accepted' from (select distinct unnest(p_policy_ids) as i) x;
  perform private.write_audit('policy.accepted', 'profiles', v_uid, null, null,
                              jsonb_build_object('policies', to_jsonb(p_policy_ids)));
end;
$$;

-- Self-registration as a patient (one profile per account).
create function public.create_my_patient_profile(
  p_date_of_birth date, p_sex_at_birth public.sex_at_birth,
  p_emergency_contact_name text default null, p_emergency_contact_phone text default null,
  p_emergency_contact_relationship text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_id uuid;
begin
  select * into v_profile from public.profiles where id = v_uid;
  if not found then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.patient_profiles where user_id = v_uid) then
    raise exception 'already_has_record' using errcode = '23505';
  end if;
  if p_date_of_birth is null or p_date_of_birth > current_date or p_date_of_birth < date '1900-01-01' then
    raise exception 'invalid_date_of_birth' using errcode = '22023';
  end if;
  if char_length(trim(v_profile.full_name)) < 2 then
    raise exception 'full_name_required' using errcode = '22023';
  end if;
  if char_length(coalesce(p_emergency_contact_name, '')) > 200
     or char_length(coalesce(p_emergency_contact_phone, '')) > 32
     or char_length(coalesce(p_emergency_contact_relationship, '')) > 60 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.patient_profiles (user_id, created_by, full_name, jurisdiction_code, date_of_birth,
                                       sex_at_birth, emergency_contact_name, emergency_contact_phone,
                                       emergency_contact_relationship)
  values (v_uid, v_uid, v_profile.full_name, v_profile.jurisdiction_code, p_date_of_birth, p_sex_at_birth,
          nullif(trim(p_emergency_contact_name), ''), nullif(trim(p_emergency_contact_phone), ''),
          nullif(trim(p_emergency_contact_relationship), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- A doctor's own specialty (the profile is created on first save).
create function public.save_my_doctor_profile(p_specialty text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_specialty text := nullif(trim(p_specialty), '');
begin
  if v_uid is null or not exists (
    select 1 from public.hospital_memberships m
    where m.user_id = v_uid and m.role = 'doctor' and m.status in ('invited', 'active')) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if char_length(coalesce(v_specialty, '')) > 120 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.doctor_profiles (user_id, specialty) values (v_uid, v_specialty)
  on conflict (user_id) do update set specialty = excluded.specialty;
end;
$$;

-- The document for a licence, once, by whoever submitted it, before review
-- (the licence guard trigger enforces "once" and "before review").
create function public.attach_licence_document(p_licence_id uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_l public.doctor_licences%rowtype;
begin
  select * into v_l from public.doctor_licences where id = p_licence_id for update;
  if not found or v_uid is null or not (v_l.doctor_id = v_uid or v_l.submitted_by = v_uid) then
    raise exception 'licence_not_found' using errcode = 'P0002';
  end if;
  if p_path is null or char_length(p_path) > 300
     or p_path not like v_l.doctor_id::text || '/' || v_l.id::text || '/%' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.doctor_licences set document_path = p_path where id = p_licence_id;
end;
$$;

-- Platform admin: a new hospital, pending until verified.
create function public.create_hospital(p_name text, p_slug text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not private.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;
  if p_name is null or char_length(trim(p_name)) not between 2 and 200
     or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug) > 80 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.hospitals (name, slug, jurisdiction_code, status)
  values (trim(p_name), p_slug, 'RW', 'pending')
  returning id into v_id;
  return v_id;
end;
$$;

-- Hospital admin: departments.
create function public.create_department(p_hospital_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  if p_name is null or char_length(trim(p_name)) not between 2 and 120 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.departments (hospital_id, name) values (p_hospital_id, trim(p_name))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.update_department(p_department_id uuid, p_name text, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hospital uuid;
begin
  select hospital_id into v_hospital from public.departments where id = p_department_id for update;
  if not found or not private.is_hospital_admin(v_hospital) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  if p_name is null or char_length(trim(p_name)) not between 2 and 120 or p_active is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.departments set name = trim(p_name), active = p_active where id = p_department_id;
end;
$$;

-- Hospital admin: a doctor's membership status or department (never their own).
create function public.update_doctor_membership(
  p_hospital_id uuid, p_user_id uuid, p_status public.membership_status default null,
  p_set_department boolean default false, p_department_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_hospital_admin(p_hospital_id) or private.is_platform_admin())
     or p_user_id is null or p_user_id = auth.uid() then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('active', 'suspended') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.hospital_memberships
  set status = coalesce(p_status, status),
      department_id = case when p_set_department then p_department_id else department_id end
  where hospital_id = p_hospital_id and user_id = p_user_id and role = 'doctor';
  if not found then
    raise exception 'doctor_not_at_hospital' using errcode = 'P0002';
  end if;
end;
$$;

-- Hospital admin: details of a patient with no account yet (once an account
-- is linked, the patient owns their details).
create function public.update_unlinked_patient(
  p_patient_id uuid, p_full_name text, p_date_of_birth date, p_sex_at_birth public.sex_at_birth,
  p_phone text default null, p_emergency_contact_name text default null,
  p_emergency_contact_phone text default null, p_emergency_contact_relationship text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.patient_profiles%rowtype;
begin
  select * into v_p from public.patient_profiles where id = p_patient_id for update;
  if not found or not private.admin_can_see_patient(p_patient_id) then
    raise exception 'patient_not_found' using errcode = 'P0002';
  end if;
  if v_p.user_id is not null then
    raise exception 'patient_owns_details' using errcode = '42501';
  end if;
  if p_full_name is null or char_length(trim(p_full_name)) not between 2 and 200 then
    raise exception 'full_name_required' using errcode = '22023';
  end if;
  if p_date_of_birth is null or p_date_of_birth > current_date or p_date_of_birth < date '1900-01-01' then
    raise exception 'invalid_date_of_birth' using errcode = '22023';
  end if;
  if char_length(coalesce(p_phone, '')) > 32 or char_length(coalesce(p_emergency_contact_name, '')) > 200
     or char_length(coalesce(p_emergency_contact_phone, '')) > 32
     or char_length(coalesce(p_emergency_contact_relationship, '')) > 60 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.patient_profiles
  set full_name = trim(p_full_name), date_of_birth = p_date_of_birth, sex_at_birth = p_sex_at_birth,
      phone = nullif(trim(p_phone), ''),
      emergency_contact_name = nullif(trim(p_emergency_contact_name), ''),
      emergency_contact_phone = nullif(trim(p_emergency_contact_phone), ''),
      emergency_contact_relationship = nullif(trim(p_emergency_contact_relationship), '')
  where id = p_patient_id;
end;
$$;

-- Hospital admin: care assignments.
create function public.assign_doctor(p_hospital_id uuid, p_patient_id uuid, p_doctor_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  if not private.is_registered_at(p_patient_id, p_hospital_id) then
    raise exception 'patient_not_registered_here' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.hospital_memberships m
                 where m.user_id = p_doctor_id and m.hospital_id = p_hospital_id
                   and m.role = 'doctor' and m.status = 'active') then
    raise exception 'doctor_not_at_hospital' using errcode = 'P0002';
  end if;
  insert into public.care_assignments (patient_id, doctor_id, hospital_id, assigned_by)
  values (p_patient_id, p_doctor_id, p_hospital_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.end_care_assignment(p_assignment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.care_assignments%rowtype;
begin
  select * into v_a from public.care_assignments where id = p_assignment_id for update;
  if not found or not private.is_hospital_admin(v_a.hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  if v_a.ends_at is not null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- clock_timestamp(): an assignment made earlier in this transaction still ends after it began.
  update public.care_assignments set ends_at = clock_timestamp() where id = p_assignment_id;
end;
$$;

-- Drop the policies and the column grants they relied on.
drop policy profiles_update_own on public.profiles;
drop policy patient_profiles_insert_self on public.patient_profiles;
drop policy patient_profiles_update_own on public.patient_profiles;
drop policy patient_profiles_update_hospital_admin on public.patient_profiles;
drop policy hospitals_insert_platform_admin on public.hospitals;
drop policy hospitals_update_admins on public.hospitals;
drop policy departments_write_hospital_admin on public.departments;
drop policy departments_update_hospital_admin on public.departments;
drop policy memberships_update_admins on public.hospital_memberships;
drop policy doctor_profiles_insert_self on public.doctor_profiles;
drop policy doctor_profiles_update_self on public.doctor_profiles;
drop policy care_assignments_insert_hospital_admin on public.care_assignments;
drop policy care_assignments_update_hospital_admin on public.care_assignments;
drop policy policy_acceptances_insert_own on public.policy_acceptances;
drop policy doctor_licences_attach_document on public.doctor_licences;
drop policy licensing_authorities_insert_platform_admin on public.licensing_authorities;
drop policy licensing_authorities_update_platform_admin on public.licensing_authorities;

revoke insert, update on public.profiles, public.patient_profiles, public.hospitals, public.departments,
  public.hospital_memberships, public.doctor_profiles, public.care_assignments, public.policy_acceptances,
  public.doctor_licences, public.licensing_authorities from authenticated, anon;
-- Column-level grants are separate from table-level ones in Postgres.
do $$
declare
  r record;
begin
  for r in select distinct p.table_name, p.privilege_type, p.column_name, p.grantee
           from information_schema.column_privileges p
           where p.table_schema = 'public' and p.grantee in ('anon', 'authenticated')
             and p.privilege_type in ('INSERT', 'UPDATE') loop
    execute format('revoke %s (%I) on public.%I from %I', r.privilege_type, r.column_name, r.table_name, r.grantee);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- D66: the posture check now allows no client writes at all
-- -----------------------------------------------------------------------------
create or replace function private.security_posture_problems()
returns table (problem text, object text)
language sql
stable
security definer
set search_path = ''
as $$
  select 'rls_disabled', n.nspname || '.' || c.relname
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private') and c.relkind in ('r', 'p') and not c.relrowsecurity
  union all
  select 'table_write_grant', g.table_name || ':' || g.grantee || ':' || g.privilege_type
  from information_schema.role_table_grants g
  where g.table_schema = 'public' and g.grantee in ('anon', 'authenticated', 'PUBLIC')
    and g.privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
  union all
  select 'column_write_grant', p.table_name || '.' || p.column_name || ':' || p.grantee || ':' || p.privilege_type
  from information_schema.column_privileges p
  where p.table_schema = 'public' and p.grantee in ('anon', 'authenticated', 'PUBLIC')
    and p.privilege_type in ('INSERT', 'UPDATE')
  union all
  select 'write_policy', pol.tablename || ':' || pol.policyname
  from pg_policies pol
  where pol.schemaname in ('public', 'private') and pol.cmd <> 'SELECT'
  union all
  select 'security_definer_without_search_path', n.nspname || '.' || p.proname
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%');
$$;

-- -----------------------------------------------------------------------------
-- D68: audit anchors and the weekly report
-- -----------------------------------------------------------------------------
create table private.audit_anchors (
  id          bigint generated always as identity primary key,
  chain_seq   bigint not null,
  row_hash    text not null check (row_hash ~ '^[0-9a-f]{64}$'),
  anchored_at timestamptz not null default now()
);
alter table private.audit_anchors enable row level security;

-- What the worker sends to the data protection officer: hashes and counts only.
create table private.operator_reports (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('audit_anchor', 'weekly')),
  body        jsonb not null,
  status      text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts    integer not null default 0,
  claimed_at  timestamptz,
  sent_at     timestamptz,
  created_at  timestamptz not null default now()
);
alter table private.operator_reports enable row level security;

create function private.create_audit_anchor()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seq    bigint;
  v_hash   text;
  v_action text;
begin
  select a.chain_seq, a.row_hash, a.action into v_seq, v_hash, v_action
  from public.audit_logs a order by a.chain_seq desc limit 1;
  -- Nothing new since the last anchor (apart from recording that anchor).
  if v_seq is null
     or exists (select 1 from private.audit_anchors x
                where x.chain_seq = v_seq or (v_action = 'audit.anchored' and x.chain_seq = v_seq - 1)) then
    return;
  end if;
  insert into private.audit_anchors (chain_seq, row_hash) values (v_seq, v_hash);
  insert into private.operator_reports (kind, body)
  values ('audit_anchor', jsonb_build_object('chain_seq', v_seq, 'row_hash', v_hash,
                                             'anchored_at', now()));
  perform private.write_audit('audit.anchored', 'audit_logs', null, null, null,
                              jsonb_build_object('chain_seq', v_seq));
end;
$$;

create function private.create_weekly_report()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := now() - interval '7 days';
  v_body  jsonb;
begin
  select jsonb_build_object(
    'period_start', v_since,
    'period_end', now(),
    'emergency_accesses', (select count(*) from public.record_access_sessions s
                           where s.basis = 'emergency' and s.opened_at >= v_since),
    'emergency_unjustified', (select count(*) from public.emergency_access_reviews r
                              where r.outcome = 'unjustified' and r.reviewed_at >= v_since),
    'emergency_unreviewed', (select count(*) from public.record_access_sessions s
                             where s.basis = 'emergency'
                               and not exists (select 1 from public.emergency_access_reviews r where r.session_id = s.id)),
    'data_requests_open', (select count(*) from public.data_subject_requests d where d.status = 'open'),
    'data_requests_overdue', (select count(*) from public.data_subject_requests d
                              where d.status = 'open' and d.due_at < now()),
    'security_alerts', coalesce((select jsonb_object_agg(k, n) from (
                                   select a.kind::text as k, count(*) as n from public.security_alerts a
                                   where a.created_at >= v_since group by a.kind) x), '{}'::jsonb),
    'security_alerts_unacknowledged', (select count(*) from public.security_alerts a where a.acknowledged_at is null),
    'fhir_clients_active', (select count(*) from public.fhir_clients c where c.status = 'active'),
    'fhir_requests', (select coalesce(sum(a.requests), 0) from public.fhir_access_days a where a.day >= v_since::date),
    'fhir_patients', (select count(distinct a.patient_id) from public.fhir_access_days a where a.day >= v_since::date),
    'deliveries_failed', (select count(*) from public.notification_deliveries d
                          where d.status = 'failed' and d.created_at >= v_since),
    'last_anchor_seq', (select max(x.chain_seq) from private.audit_anchors x)
  ) into v_body;
  insert into private.operator_reports (kind, body) values ('weekly', v_body);
  perform private.write_audit('report.weekly_created', 'audit_logs', null, null, null, '{}'::jsonb);
end;
$$;

-- Worker: claim and complete reports (service role). Recipients are the
-- platform administrators; the server sends to DPO_EMAIL instead when set.
create function public.claim_operator_reports(p_limit integer default 10)
returns table (id uuid, kind text, body jsonb, admin_emails text[])
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with c as (
    update private.operator_reports r
    set status = 'sending', attempts = r.attempts + 1, claimed_at = now()
    where r.id in (select r2.id from private.operator_reports r2
                   where r2.status = 'pending'
                      or (r2.status = 'sending' and r2.claimed_at < now() - interval '5 minutes')
                   order by r2.created_at limit least(greatest(coalesce(p_limit, 10), 1), 50)
                   for update skip locked)
    returning r.id, r.kind, r.body)
  select c.id, c.kind, c.body,
         (select coalesce(array_agg(u.email::text order by u.email), '{}')
          from public.profiles p join auth.users u on u.id = p.id
          where p.is_platform_admin and u.email is not null)
  from c;
end;
$$;

create function public.complete_operator_report(p_id uuid, p_sent boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r private.operator_reports%rowtype;
begin
  select * into v_r from private.operator_reports where id = p_id for update;
  if not found or v_r.status <> 'sending' then
    raise exception 'delivery_not_claimed' using errcode = '55000';
  end if;
  update private.operator_reports
  set status = case when p_sent then 'sent' when v_r.attempts >= 5 then 'failed' else 'pending' end,
      sent_at = case when p_sent then now() end
  where id = p_id;
  perform private.write_audit(case when p_sent then 'report.sent' else 'report.failed' end,
                              'audit_logs', null, null, null,
                              jsonb_build_object('kind', v_r.kind, 'attempt', v_r.attempts));
end;
$$;

-- Platform admin: anchor the log and send the weekly report now (also how an
-- operator checks the mailbox works). Ten times an hour per admin.
create function public.send_operator_reports_now()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;
  perform private.take_rate_limit('operator_reports_now', auth.uid()::text, 10, interval '1 hour');
  perform private.create_audit_anchor();
  perform private.create_weekly_report();
  perform private.write_audit('report.requested', 'audit_logs', null, null, null, '{}'::jsonb);
end;
$$;

-- The chain check now also compares every anchor that was sent out.
drop function public.verify_audit_chain();
create function public.verify_audit_chain()
returns table (rows_checked bigint, first_broken_seq bigint, last_seq bigint,
               anchors_checked bigint, first_anchor_mismatch bigint)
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
  v_anchors bigint;
  v_mismatch bigint;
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
  select count(*), min(x.chain_seq) filter (
           where not exists (select 1 from public.audit_logs a
                             where a.chain_seq = x.chain_seq and a.row_hash = x.row_hash))
  into v_anchors, v_mismatch
  from private.audit_anchors x;
  return query select v_seq, v_broken, v_seq, v_anchors, v_mismatch;
end;
$$;

-- The every-minute kick also runs when a report is waiting.
create or replace function private.kick_delivery_worker()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  if not exists (select 1 from public.notification_deliveries d
                 where (d.status = 'pending' and d.not_before <= now())
                    or (d.status = 'sending' and d.claimed_at < now() - interval '5 minutes'))
     and not exists (select 1 from private.operator_reports r
                     where r.status = 'pending'
                        or (r.status = 'sending' and r.claimed_at < now() - interval '5 minutes')) then
    return;
  end if;
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'delivery_worker_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'delivery_worker_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000);
end;
$$;

select cron.schedule('healthassist-audit-anchor', '5 2 * * *', 'select private.create_audit_anchor()');
select cron.schedule('healthassist-weekly-report', '0 6 * * 1', 'select private.create_weekly_report()');

-- -----------------------------------------------------------------------------
-- D70: per-address limits for public endpoints (service role; keyed hashes)
-- -----------------------------------------------------------------------------
create function public.take_public_rate_limit(p_bucket text, p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max integer;
begin
  v_max := case p_bucket
             when 'fhir_token_ip' then 120
             when 'unsubscribe_ip' then 30
             when 'worker_refused_ip' then 20
           end;
  if v_max is null or p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform private.take_rate_limit(p_bucket, p_ip_hash, v_max, interval '1 minute');
  return true;
exception when sqlstate '54000' then
  return false;
end;
$$;

-- -----------------------------------------------------------------------------
-- D69: readiness (service role): the schema version and whether the
-- fictional development accounts from supabase/seed.sql are present.
-- -----------------------------------------------------------------------------
create function public.deployment_status()
returns table (schema_version text, seed_accounts_present boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select (select max(m.version) from supabase_migrations.schema_migrations m),
         exists (select 1 from auth.users u
                 where u.id::text like '00000000-0000-4000-a000-%'
                    or u.email like '%@example.test');
$$;

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke execute on function public.set_my_locale(text) from public, anon;
revoke execute on function public.accept_policies(uuid[]) from public, anon;
revoke execute on function public.create_my_patient_profile(date, public.sex_at_birth, text, text, text) from public, anon;
revoke execute on function public.save_my_doctor_profile(text) from public, anon;
revoke execute on function public.attach_licence_document(uuid, text) from public, anon;
revoke execute on function public.create_hospital(text, text) from public, anon;
revoke execute on function public.create_department(uuid, text) from public, anon;
revoke execute on function public.update_department(uuid, text, boolean) from public, anon;
revoke execute on function public.update_doctor_membership(uuid, uuid, public.membership_status, boolean, uuid) from public, anon;
revoke execute on function public.update_unlinked_patient(uuid, text, date, public.sex_at_birth, text, text, text, text) from public, anon;
revoke execute on function public.assign_doctor(uuid, uuid, uuid) from public, anon;
revoke execute on function public.end_care_assignment(uuid) from public, anon;
revoke execute on function public.claim_operator_reports(integer) from public, anon, authenticated;
revoke execute on function public.complete_operator_report(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.take_public_rate_limit(text, text) from public, anon, authenticated;
revoke execute on function public.deployment_status() from public, anon, authenticated;
revoke execute on function public.verify_audit_chain() from public, anon;
revoke execute on function public.send_operator_reports_now() from public, anon;

grant execute on function public.set_my_locale(text) to authenticated;
grant execute on function public.accept_policies(uuid[]) to authenticated;
grant execute on function public.create_my_patient_profile(date, public.sex_at_birth, text, text, text) to authenticated;
grant execute on function public.save_my_doctor_profile(text) to authenticated;
grant execute on function public.attach_licence_document(uuid, text) to authenticated;
grant execute on function public.create_hospital(text, text) to authenticated;
grant execute on function public.create_department(uuid, text) to authenticated;
grant execute on function public.update_department(uuid, text, boolean) to authenticated;
grant execute on function public.update_doctor_membership(uuid, uuid, public.membership_status, boolean, uuid) to authenticated;
grant execute on function public.update_unlinked_patient(uuid, text, date, public.sex_at_birth, text, text, text, text) to authenticated;
grant execute on function public.assign_doctor(uuid, uuid, uuid) to authenticated;
grant execute on function public.end_care_assignment(uuid) to authenticated;
grant execute on function public.verify_audit_chain() to authenticated;
grant execute on function public.send_operator_reports_now() to authenticated;
grant execute on function public.claim_operator_reports(integer) to service_role;
grant execute on function public.complete_operator_report(uuid, boolean) to service_role;
grant execute on function public.take_public_rate_limit(text, text) to service_role;
grant execute on function public.deployment_status() to service_role;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.security_posture_problems() from authenticated;
