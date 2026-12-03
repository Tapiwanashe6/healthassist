-- =============================================================================
-- Phase 1 · Migration 4: authorization helpers, consent and access-session
-- functions, audit triggers. ARCHITECTURE.md §5.3, §10. Decision D11.
--
-- Conventions
-- * Every function sets `search_path = ''` and schema-qualifies all names.
-- * `private.*` helpers are SECURITY DEFINER so RLS policies can call them
--   without recursing into the tables they protect.
-- * Access denials raise SQLSTATE 42501 with a stable snake_case message the
--   app maps to a translated error.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Identity helpers
-- -----------------------------------------------------------------------------
create function private.current_patient_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id from public.patient_profiles p where p.user_id = (select auth.uid());
$$;

create function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.is_platform_admin from public.profiles p where p.id = (select auth.uid())),
    false
  );
$$;

-- Active admin of a hospital (any hospital status, so admins of a pending
-- hospital can finish setting it up).
create function private.is_hospital_admin(p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.hospital_memberships m
    where m.user_id = (select auth.uid())
      and m.hospital_id = p_hospital_id
      and m.role = 'admin'
      and m.status = 'active'
  );
$$;

create function private.admin_hospital_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.hospital_id from public.hospital_memberships m
  where m.user_id = (select auth.uid()) and m.role = 'admin' and m.status = 'active';
$$;

-- Active doctor membership + verified license + active hospital.
-- This is the precondition for any clinical access (§4).
create function private.is_active_doctor_at(p_hospital_id uuid, p_user_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.hospital_memberships m
    join public.doctor_profiles d on d.user_id = m.user_id
    join public.hospitals h on h.id = m.hospital_id
    where m.user_id = coalesce(p_user_id, (select auth.uid()))
      and m.hospital_id = p_hospital_id
      and m.role = 'doctor'
      and m.status = 'active'
      and d.license_verified_at is not null
      and h.status = 'active'
  );
$$;

-- Hospitals where the caller is an active doctor (membership only; used for
-- non-clinical visibility such as reading consents that name the hospital).
create function private.doctor_hospital_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.hospital_id from public.hospital_memberships m
  where m.user_id = (select auth.uid()) and m.role = 'doctor' and m.status = 'active';
$$;

create function private.has_care_relationship(p_patient_id uuid, p_doctor_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Phase 3 extends this to include non-cancelled appointments.
  select exists (
    select 1 from public.care_assignments c
    where c.patient_id = p_patient_id
      and c.doctor_id = p_doctor_id
      and c.hospital_id = p_hospital_id
      and c.starts_at <= now()
      and (c.ends_at is null or c.ends_at > now())
  );
$$;

-- Does the hospital already hold clinical records for this patient?
-- No clinical tables exist in Phase 1, so this is false. Phase 5 replaces it
-- once encounters exist.
create function private.hospital_holds_records(p_patient_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select false;
$$;

-- -----------------------------------------------------------------------------
-- Audit helpers
-- -----------------------------------------------------------------------------
create function private.write_audit(
  p_action      text,
  p_entity      text,
  p_entity_id   uuid,
  p_hospital_id uuid default null,
  p_patient_id  uuid default null,
  p_metadata    jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (actor_id, hospital_id, patient_id, action, entity, entity_id, metadata)
  values ((select auth.uid()), p_hospital_id, p_patient_id, p_action, p_entity, p_entity_id,
          coalesce(p_metadata, '{}'::jsonb));
$$;

-- Generic row-change audit. Records WHICH columns changed, never their values,
-- so the audit log itself does not become a copy of patient data.
create function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new       jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old       jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_row       jsonb := coalesce(v_new, v_old);
  v_changed   text[];
  v_entity_id uuid;
  v_hospital  uuid;
  v_patient   uuid;
begin
  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into v_changed
    from jsonb_each(v_new) n
    where n.key not in ('updated_at')
      and n.value is distinct from v_old -> n.key;
    if v_changed is null then
      return new;
    end if;
  end if;

  v_entity_id := coalesce(v_row ->> 'id', v_row ->> 'user_id')::uuid;
  v_hospital := case tg_table_name
                  when 'hospitals' then (v_row ->> 'id')::uuid
                  else (v_row ->> 'hospital_id')::uuid
                end;
  v_patient := case tg_table_name
                 when 'patient_profiles' then (v_row ->> 'id')::uuid
                 else (v_row ->> 'patient_id')::uuid
               end;

  perform private.write_audit(
    tg_table_name || '.' || lower(tg_op),
    tg_table_name,
    v_entity_id,
    v_hospital,
    v_patient,
    case when v_changed is not null then jsonb_build_object('changed', to_jsonb(v_changed)) else '{}'::jsonb end
  );

  return coalesce(new, old);
end;
$$;

create trigger audit_hospitals after insert or update on public.hospitals
  for each row execute function private.audit_row_change();
create trigger audit_departments after insert or update on public.departments
  for each row execute function private.audit_row_change();
create trigger audit_hospital_memberships after insert or update on public.hospital_memberships
  for each row execute function private.audit_row_change();
create trigger audit_doctor_profiles after insert or update on public.doctor_profiles
  for each row execute function private.audit_row_change();
create trigger audit_care_assignments after insert or update on public.care_assignments
  for each row execute function private.audit_row_change();
create trigger audit_patient_profiles after insert or update on public.patient_profiles
  for each row execute function private.audit_row_change();
create trigger audit_emergency_resources after insert or update on public.emergency_resources
  for each row execute function private.audit_row_change();
create trigger audit_profiles_admin_flag after update of is_platform_admin on public.profiles
  for each row execute function private.audit_row_change();

-- Suspending or downgrading a doctor's membership ends their open sessions at
-- that hospital. (RLS already stops access immediately; this keeps the
-- patient-visible access history accurate.)
create function private.close_sessions_on_membership_end()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role = 'doctor' and old.status = 'active' and new.status <> 'active' then
    update public.record_access_sessions s
       set closed_at = now(), closed_reason = 'membership_ended'
     where s.accessor_id = new.user_id
       and s.hospital_id = new.hospital_id
       and s.closed_at is null;
  end if;
  return new;
end;
$$;

create trigger hospital_memberships_close_sessions
  after update of status on public.hospital_memberships
  for each row execute function private.close_sessions_on_membership_end();

-- -----------------------------------------------------------------------------
-- can_view_patient_record (§5.3): the single rule every clinical and
-- patient-reported table's RLS calls.
-- -----------------------------------------------------------------------------
create function public.can_view_patient_record(
  p_patient_id         uuid,
  p_record_hospital_id uuid,
  p_resource_type      public.record_resource_type,
  p_resource_id        uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or p_patient_id is null then
    return false;
  end if;

  -- The patient always sees their own record.
  if exists (select 1 from public.patient_profiles p where p.id = p_patient_id and p.user_id = v_uid) then
    return true;
  end if;

  return exists (
    select 1
    from public.record_access_sessions s
    where s.patient_id = p_patient_id
      and s.accessor_id = v_uid
      and s.closed_at is null
      and s.expires_at > now()
      and private.is_active_doctor_at(s.hospital_id)
      and (
        s.basis = 'emergency'
        or (p_record_hospital_id is not null and p_record_hospital_id = s.hospital_id)
        or exists (
          select 1
          from public.sharing_consents c
          where c.patient_id = p_patient_id
            and c.status = 'active'
            and c.granted_at <= now()
            and (c.expires_at is null or c.expires_at > now())
            and (c.grantee_hospital_id = s.hospital_id or c.grantee_professional_id = v_uid)
            and (
              c.scope = 'full_history'
              or exists (
                select 1 from public.sharing_consent_items i
                where i.consent_id = c.id
                  and i.resource_type = p_resource_type
                  and (i.resource_id is null or i.resource_id = p_resource_id)
              )
            )
        )
      )
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- grant_sharing_consent (§5.2)
-- -----------------------------------------------------------------------------
create function public.grant_sharing_consent(
  p_scope                   public.consent_scope,
  p_policy_id               uuid,
  p_grantee_hospital_id     uuid default null,
  p_grantee_professional_id uuid default null,
  p_items                   jsonb default '[]'::jsonb,
  p_expires_at              timestamptz default null,
  p_created_via             public.consent_created_via default 'patient_portal'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := (select auth.uid());
  v_patient    public.patient_profiles%rowtype;
  v_policy     public.consent_policies%rowtype;
  v_consent_id uuid;
  v_item_count integer;
begin
  select * into v_patient from public.patient_profiles where user_id = v_uid;
  if not found then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;

  if p_created_via = 'staff_recorded' then
    raise exception 'staff_recorded_not_allowed' using errcode = '42501';
  end if;

  if num_nonnulls(p_grantee_hospital_id, p_grantee_professional_id) <> 1 then
    raise exception 'exactly_one_grantee_required' using errcode = '22023';
  end if;

  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'expiry_must_be_in_future' using errcode = '22023';
  end if;

  -- The patient must agree to the current record-sharing text for their
  -- jurisdiction (latest effective version for that locale).
  select * into v_policy from public.consent_policies where id = p_policy_id;
  if not found
     or v_policy.kind <> 'record_sharing'
     or v_policy.jurisdiction_code <> v_patient.jurisdiction_code
     or v_policy.effective_from > now()
     or exists (
       select 1 from public.consent_policies newer
       where newer.kind = v_policy.kind
         and newer.jurisdiction_code = v_policy.jurisdiction_code
         and newer.locale = v_policy.locale
         and newer.version > v_policy.version
         and newer.effective_from <= now()
     )
  then
    raise exception 'invalid_or_outdated_policy' using errcode = '22023';
  end if;

  if p_grantee_hospital_id is not null and not exists (
    select 1 from public.hospitals h where h.id = p_grantee_hospital_id and h.status = 'active'
  ) then
    raise exception 'grantee_hospital_not_active' using errcode = '22023';
  end if;

  if p_grantee_professional_id is not null and not exists (
    select 1
    from public.doctor_profiles d
    join public.hospital_memberships m on m.user_id = d.user_id and m.role = 'doctor' and m.status = 'active'
    where d.user_id = p_grantee_professional_id and d.license_verified_at is not null
  ) then
    raise exception 'grantee_professional_not_verified' using errcode = '22023';
  end if;

  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'items_must_be_array' using errcode = '22023';
  end if;
  v_item_count := jsonb_array_length(coalesce(p_items, '[]'::jsonb));

  if p_scope = 'full_history' and v_item_count > 0 then
    raise exception 'full_history_takes_no_items' using errcode = '22023';
  end if;
  if p_scope = 'selected' and (v_item_count = 0 or v_item_count > 500) then
    raise exception 'selected_scope_requires_items' using errcode = '22023';
  end if;

  insert into public.sharing_consents (
    patient_id, grantee_hospital_id, grantee_professional_id, scope, policy_id,
    expires_at, created_via, created_by
  ) values (
    v_patient.id, p_grantee_hospital_id, p_grantee_professional_id, p_scope, p_policy_id,
    p_expires_at, p_created_via, v_uid
  )
  returning id into v_consent_id;

  if v_item_count > 0 then
    insert into public.sharing_consent_items (consent_id, resource_type, resource_id)
    select distinct v_consent_id,
           (item ->> 'resource_type')::public.record_resource_type,
           nullif(item ->> 'resource_id', '')::uuid
    from jsonb_array_elements(p_items) as item;
  end if;

  insert into public.policy_acceptances (user_id, policy_id, action)
  values (v_uid, p_policy_id, 'accepted');

  perform private.write_audit(
    'consent.granted', 'sharing_consents', v_consent_id,
    p_grantee_hospital_id, v_patient.id,
    jsonb_build_object('scope', p_scope, 'items', v_item_count, 'created_via', p_created_via,
                       'grantee_professional_id', p_grantee_professional_id)
  );

  return v_consent_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- revoke_sharing_consent (§5.2): stops future access, ends open sessions,
-- deletes nothing.
-- -----------------------------------------------------------------------------
create function public.revoke_sharing_consent(p_consent_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_consent public.sharing_consents%rowtype;
  v_closed  integer;
begin
  select c.* into v_consent
  from public.sharing_consents c
  join public.patient_profiles p on p.id = c.patient_id
  where c.id = p_consent_id and p.user_id = (select auth.uid())
  for update of c;

  if not found then
    raise exception 'consent_not_found' using errcode = '42501';
  end if;
  if v_consent.status <> 'active' then
    raise exception 'consent_already_revoked' using errcode = '22023';
  end if;

  update public.sharing_consents
     set status = 'revoked', revoked_at = now(), revoked_reason = left(p_reason, 500)
   where id = p_consent_id;

  update public.record_access_sessions
     set closed_at = now(), closed_reason = 'consent_revoked'
   where consent_id = p_consent_id and closed_at is null;
  get diagnostics v_closed = row_count;

  perform private.write_audit(
    'consent.revoked', 'sharing_consents', p_consent_id,
    v_consent.grantee_hospital_id, v_consent.patient_id,
    jsonb_build_object('sessions_closed', v_closed)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- open_patient_chart (§5.3): the only way a clinician gains read access.
-- -----------------------------------------------------------------------------
create function public.open_patient_chart(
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
  v_uid        uuid := (select auth.uid());
  v_basis      public.access_basis;
  v_consent_id uuid;
  v_minutes    integer;
  v_session_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- Emergency access needs patient notification and admin review (D12);
  -- that workflow ships in Phase 7.
  if p_emergency then
    raise exception 'emergency_access_not_enabled' using errcode = '42501';
  end if;

  if not private.is_active_doctor_at(p_hospital_id) then
    raise exception 'not_an_active_verified_doctor' using errcode = '42501';
  end if;

  if not private.has_care_relationship(p_patient_id, v_uid, p_hospital_id) then
    raise exception 'no_care_relationship' using errcode = '42501';
  end if;

  -- Prefer a consent (full history first), then the hospital's own records.
  select c.id into v_consent_id
  from public.sharing_consents c
  where c.patient_id = p_patient_id
    and c.status = 'active'
    and c.granted_at <= now()
    and (c.expires_at is null or c.expires_at > now())
    and (c.grantee_hospital_id = p_hospital_id or c.grantee_professional_id = v_uid)
  order by (c.scope = 'full_history') desc, c.granted_at desc
  limit 1;

  if v_consent_id is not null then
    v_basis := 'consent';
  elsif private.hospital_holds_records(p_patient_id, p_hospital_id) then
    v_basis := 'own_hospital';
  else
    raise exception 'no_access_basis' using errcode = '42501';
  end if;

  select h.access_session_minutes into v_minutes from public.hospitals h where h.id = p_hospital_id;

  -- One open session per doctor, patient and hospital.
  update public.record_access_sessions
     set closed_at = now(), closed_reason = 'superseded'
   where accessor_id = v_uid and patient_id = p_patient_id and hospital_id = p_hospital_id
     and closed_at is null;

  insert into public.record_access_sessions (
    patient_id, accessor_id, hospital_id, basis, consent_id, reason, expires_at
  ) values (
    p_patient_id, v_uid, p_hospital_id, v_basis, v_consent_id, left(p_reason, 500),
    now() + make_interval(mins => v_minutes)
  )
  returning id into v_session_id;

  perform private.write_audit(
    'chart.opened', 'record_access_sessions', v_session_id, p_hospital_id, p_patient_id,
    jsonb_build_object('basis', v_basis, 'consent_id', v_consent_id)
  );

  return v_session_id;
end;
$$;

create function public.close_patient_chart(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.record_access_sessions%rowtype;
begin
  update public.record_access_sessions
     set closed_at = now(), closed_reason = 'closed_by_user'
   where id = p_session_id and accessor_id = (select auth.uid()) and closed_at is null
  returning * into v_session;

  if not found then
    raise exception 'session_not_found' using errcode = '42501';
  end if;

  perform private.write_audit(
    'chart.closed', 'record_access_sessions', p_session_id, v_session.hospital_id, v_session.patient_id
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- get_my_roles: what the signed-in user can act as. Used for routing only;
-- RLS remains the authority (§2, "Roles").
-- -----------------------------------------------------------------------------
create function public.get_my_roles()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', (select auth.uid()),
    'is_platform_admin', private.is_platform_admin(),
    'patient_id', private.current_patient_id(),
    'admin_hospitals', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'status', h.status) order by h.name)
      from public.hospital_memberships m join public.hospitals h on h.id = m.hospital_id
      where m.user_id = (select auth.uid()) and m.role = 'admin' and m.status = 'active'
    ), '[]'::jsonb),
    'doctor_hospitals', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', h.id, 'name', h.name, 'status', h.status,
               'clinical_access', private.is_active_doctor_at(h.id)) order by h.name)
      from public.hospital_memberships m join public.hospitals h on h.id = m.hospital_id
      where m.user_id = (select auth.uid()) and m.role = 'doctor' and m.status = 'active'
    ), '[]'::jsonb)
  )
  where (select auth.uid()) is not null;
$$;

-- -----------------------------------------------------------------------------
-- Patient-facing read models for "Sharing & access" (§5.3, "What patients
-- see"). They return only the caller's own rows, with the names of doctors and
-- hospitals resolved even if that doctor has since left the hospital.
-- -----------------------------------------------------------------------------
create function public.get_my_sharing_consents()
returns table (
  id                uuid,
  scope             public.consent_scope,
  status            public.consent_status,
  is_expired        boolean,
  grantee_kind      text,
  grantee_name      text,
  grantee_hospital  text,
  item_count        integer,
  created_via       public.consent_created_via,
  granted_at        timestamptz,
  expires_at        timestamptz,
  revoked_at        timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.id, c.scope, c.status,
    (c.status = 'active' and c.expires_at is not null and c.expires_at <= now()),
    case when c.grantee_hospital_id is not null then 'hospital' else 'professional' end,
    coalesce(h.name, p.full_name),
    h.name,
    (select count(*)::int from public.sharing_consent_items i where i.consent_id = c.id),
    c.created_via, c.granted_at, c.expires_at, c.revoked_at
  from public.sharing_consents c
  left join public.hospitals h on h.id = c.grantee_hospital_id
  left join public.profiles p on p.id = c.grantee_professional_id
  where c.patient_id = private.current_patient_id()
  order by c.granted_at desc;
$$;

create function public.get_my_access_history(p_limit integer default 50)
returns table (
  id            uuid,
  accessor_name text,
  hospital_name text,
  basis         public.access_basis,
  reason        text,
  justification text,
  opened_at     timestamptz,
  expires_at    timestamptz,
  closed_at     timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, p.full_name, h.name, s.basis, s.reason, s.justification,
         s.opened_at, s.expires_at, s.closed_at
  from public.record_access_sessions s
  join public.profiles p on p.id = s.accessor_id
  join public.hospitals h on h.id = s.hospital_id
  where s.patient_id = private.current_patient_id()
  order by s.opened_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- -----------------------------------------------------------------------------
-- Clinician directory: the non-sensitive facts patients need to recognise a
-- doctor (e.g. in access history). Runs with owner rights on purpose and
-- exposes no contact details.
-- -----------------------------------------------------------------------------
create view public.clinician_directory
with (security_invoker = false)
as
select
  d.user_id,
  p.full_name,
  d.specialty,
  m.hospital_id,
  h.name as hospital_name,
  dep.name as department_name
from public.doctor_profiles d
join public.profiles p on p.id = d.user_id
join public.hospital_memberships m on m.user_id = d.user_id and m.role = 'doctor' and m.status = 'active'
join public.hospitals h on h.id = m.hospital_id and h.status = 'active'
left join public.departments dep on dep.id = m.department_id
where d.license_verified_at is not null;

-- -----------------------------------------------------------------------------
-- Function privileges: nothing executable by anon; RPCs only by signed-in users.
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.can_view_patient_record(uuid, uuid, public.record_resource_type, uuid) from public, anon;
revoke execute on function public.grant_sharing_consent(public.consent_scope, uuid, uuid, uuid, jsonb, timestamptz, public.consent_created_via) from public, anon;
revoke execute on function public.revoke_sharing_consent(uuid, text) from public, anon;
revoke execute on function public.open_patient_chart(uuid, uuid, text, boolean, text) from public, anon;
revoke execute on function public.close_patient_chart(uuid) from public, anon;
revoke execute on function public.get_my_roles() from public, anon;
revoke execute on function public.get_my_sharing_consents() from public, anon;
revoke execute on function public.get_my_access_history(integer) from public, anon;

grant execute on function public.can_view_patient_record(uuid, uuid, public.record_resource_type, uuid) to authenticated;
grant execute on function public.grant_sharing_consent(public.consent_scope, uuid, uuid, uuid, jsonb, timestamptz, public.consent_created_via) to authenticated;
grant execute on function public.revoke_sharing_consent(uuid, text) to authenticated;
grant execute on function public.open_patient_chart(uuid, uuid, text, boolean, text) to authenticated;
grant execute on function public.close_patient_chart(uuid) to authenticated;
grant execute on function public.get_my_roles() to authenticated;
grant execute on function public.get_my_sharing_consents() to authenticated;
grant execute on function public.get_my_access_history(integer) to authenticated;
