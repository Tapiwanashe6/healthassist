-- =============================================================================
-- Phase 2 · Migration 4: "review before sharing" (§5.3) and consent read models.
-- =============================================================================

-- How many of the patient's records of a type exist today. No clinical record
-- tables exist yet, so every count is 0; later phases replace this function as
-- they add tables (Phase 4: reports, Phase 5: encounters/diagnoses/...).
create function private.count_patient_records(p_patient_id uuid, p_resource_type public.record_resource_type)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select 0;
$$;

-- What a proposed consent would expose, computed with the same rules as
-- can_view_patient_record(). `includes_future` is true because consents cover
-- records created later as well (until revoked or expired).
create function public.preview_consent_exposure(
  p_scope          public.consent_scope,
  p_resource_types public.record_resource_type[] default null
)
returns table (resource_type public.record_resource_type, record_count integer, includes_future boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  if p_scope = 'selected' and coalesce(array_length(p_resource_types, 1), 0) = 0 then
    raise exception 'selected_scope_requires_items' using errcode = '22023';
  end if;

  return query
  select t.rt, private.count_patient_records(v_patient, t.rt), true
  from unnest(enum_range(null::public.record_resource_type)) as t(rt)
  where p_scope = 'full_history' or t.rt = any (p_resource_types)
  order by t.rt;
end;
$$;

-- Consent detail for the patient, including which record types a 'selected'
-- consent covers and how often it has been used to open the chart.
create or replace function public.get_my_sharing_consents()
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
    coalesce(h.name, (
      select string_agg(distinct hh.name, ', ')
      from public.hospital_memberships m join public.hospitals hh on hh.id = m.hospital_id
      where m.user_id = c.grantee_professional_id and m.role = 'doctor' and m.status = 'active'
    )),
    (select count(*)::int from public.sharing_consent_items i where i.consent_id = c.id),
    c.created_via, c.granted_at, c.expires_at, c.revoked_at
  from public.sharing_consents c
  left join public.hospitals h on h.id = c.grantee_hospital_id
  left join public.profiles p on p.id = c.grantee_professional_id
  where c.patient_id = private.current_patient_id()
  order by c.granted_at desc;
$$;

create function public.get_my_consent_detail(p_consent_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id,
    'scope', c.scope,
    'status', c.status,
    'is_expired', (c.status = 'active' and c.expires_at is not null and c.expires_at <= now()),
    'grantee_kind', case when c.grantee_hospital_id is not null then 'hospital' else 'professional' end,
    'grantee_name', coalesce(h.name, pr.full_name),
    'granted_at', c.granted_at,
    'expires_at', c.expires_at,
    'revoked_at', c.revoked_at,
    'revoked_reason', c.revoked_reason,
    'policy_title', cp.title,
    'policy_version', cp.version,
    'resource_types', coalesce((
      select jsonb_agg(distinct i.resource_type) from public.sharing_consent_items i where i.consent_id = c.id
    ), '[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'opened_at', s.opened_at, 'closed_at', s.closed_at,
               'accessor_name', ap.full_name, 'hospital_name', sh.name, 'reason', s.reason)
             order by s.opened_at desc)
      from public.record_access_sessions s
      join public.profiles ap on ap.id = s.accessor_id
      join public.hospitals sh on sh.id = s.hospital_id
      where s.consent_id = c.id
    ), '[]'::jsonb)
  )
  from public.sharing_consents c
  join public.consent_policies cp on cp.id = c.policy_id
  left join public.hospitals h on h.id = c.grantee_hospital_id
  left join public.profiles pr on pr.id = c.grantee_professional_id
  where c.id = p_consent_id and c.patient_id = private.current_patient_id();
$$;

-- Hospitals and doctors a patient may share with (active hospitals and
-- verified clinicians), without exposing contact details.
create function public.get_sharing_recipients()
returns table (kind text, id uuid, name text, detail text)
language sql
stable
security definer
set search_path = ''
as $$
  select 'hospital', h.id, h.name, null::text
  from public.hospitals h where h.status = 'active' and private.current_patient_id() is not null
  union all
  select 'professional', d.user_id, d.full_name,
         concat_ws(' · ', d.specialty, string_agg(d.hospital_name, ', '))
  from public.clinician_directory d
  where private.current_patient_id() is not null
  group by d.user_id, d.full_name, d.specialty
  order by 1, 3;
$$;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.preview_consent_exposure(public.consent_scope, public.record_resource_type[]) from public, anon;
revoke execute on function public.get_my_consent_detail(uuid) from public, anon;
revoke execute on function public.get_sharing_recipients() from public, anon;
revoke execute on function public.get_my_sharing_consents() from public, anon;

grant execute on function public.preview_consent_exposure(public.consent_scope, public.record_resource_type[]) to authenticated;
grant execute on function public.get_my_consent_detail(uuid) to authenticated;
grant execute on function public.get_sharing_recipients() to authenticated;
grant execute on function public.get_my_sharing_consents() to authenticated;
