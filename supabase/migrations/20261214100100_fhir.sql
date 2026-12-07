-- =============================================================================
-- Phase 10: FHIR R4 read API for hospital systems (D61–D65)
--
--  D61 Read-only R4. Only signed, released, available clinician records;
--      never drafts, patient-reported data, AI output, messages or marks.
--  D62 Hospital systems are clients registered by a hospital admin with a
--      public key set (JWKS), approved by a platform admin, revocable at once.
--      The server verifies SMART Backend Services assertions; replayed
--      assertions are refused here.
--  D63 A system sees only patients registered at its hospital: that
--      hospital's own records, and other hospitals' records only under the
--      patient's active consent to that hospital (scope as consented). Never
--      emergency access. One rule: private.system_can_view.
--  D64 Every request is audited (no contents); the patient sees, per day,
--      which hospital system read their record; admins see counts; unusual
--      volume raises a security alert.
--  The server calls these functions with the service key after checking the
--  access token; each function re-checks the client, its scopes and the rule.
-- =============================================================================

create type public.fhir_client_status as enum ('pending', 'active', 'revoked');

-- Public keys only: RSA (RS384) or EC P-384 (ES384), each with a kid.
create function private.jwks_is_public(p_jwks jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p_jwks) = 'object'
    and jsonb_typeof(p_jwks -> 'keys') = 'array'
    and jsonb_array_length(p_jwks -> 'keys') between 1 and 5
    and pg_column_size(p_jwks) < 20000
    and not exists (
      select 1 from jsonb_array_elements(p_jwks -> 'keys') k
      where jsonb_typeof(k) <> 'object'
         or coalesce(char_length(k ->> 'kid'), 0) not between 1 and 100
         or k ?| array['d', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'oth']
         or not (
              (k ->> 'kty' = 'RSA' and k ? 'n' and k ? 'e' and coalesce(k ->> 'alg', 'RS384') = 'RS384')
           or (k ->> 'kty' = 'EC' and k ->> 'crv' = 'P-384' and k ? 'x' and k ? 'y'
               and coalesce(k ->> 'alg', 'ES384') = 'ES384'))
    );
$$;

create function private.fhir_resource_types()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['Patient', 'Organization', 'Practitioner', 'Encounter', 'Condition', 'AllergyIntolerance',
               'MedicationRequest', 'MedicationStatement', 'ServiceRequest', 'Observation',
               'DiagnosticReport', 'DocumentReference'];
$$;

create table public.fhir_clients (
  id             uuid primary key default gen_random_uuid(),
  hospital_id    uuid not null references public.hospitals (id) on delete restrict,
  name           text not null check (char_length(name) between 3 and 120),
  jwks           jsonb not null check (private.jwks_is_public(jwks)),
  -- '*' or a list of FHIR resource types this client may read.
  resource_types text[] not null default array['*']
    check (cardinality(resource_types) >= 1
           and resource_types <@ (array['*'] || private.fhir_resource_types())),
  status         public.fhir_client_status not null default 'pending',
  registered_by  uuid not null references public.profiles (id) on delete restrict,
  approved_by    uuid references public.profiles (id) on delete restrict,
  approved_at    timestamptz,
  revoked_by     uuid references public.profiles (id) on delete restrict,
  revoked_at     timestamptz,
  revoke_reason  text check (char_length(revoke_reason) between 10 and 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint fhir_clients_approved check (status <> 'active' or approved_at is not null),
  constraint fhir_clients_revoked check ((status = 'revoked') = (revoked_at is not null))
);
create index fhir_clients_hospital_idx on public.fhir_clients (hospital_id);

create trigger fhir_clients_set_updated_at before update on public.fhir_clients
  for each row execute function private.set_updated_at();
create trigger audit_fhir_clients after insert or update on public.fhir_clients
  for each row execute function private.audit_row_change();

alter table public.fhir_clients enable row level security;
create policy fhir_clients_read on public.fhir_clients
  for select to authenticated
  using ((select private.is_platform_admin()) or private.is_hospital_admin(hospital_id));
grant select on public.fhir_clients to authenticated;

-- Assertion ids already used (replay protection), kept until they expire.
create table private.fhir_assertion_jtis (
  client_id  uuid not null references public.fhir_clients (id) on delete restrict,
  jti        text not null check (char_length(jti) between 1 and 200),
  expires_at timestamptz not null,
  primary key (client_id, jti)
);
alter table private.fhir_assertion_jtis enable row level security;

-- D64: which system read which patient's record, per day.
create table public.fhir_access_days (
  client_id   uuid not null references public.fhir_clients (id) on delete restrict,
  patient_id  uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id uuid not null references public.hospitals (id) on delete restrict,
  day         date not null,
  requests    integer not null default 1 check (requests >= 1),
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  primary key (client_id, patient_id, day)
);
create index fhir_access_days_patient_idx on public.fhir_access_days (patient_id, day desc);
create index fhir_access_days_recent_idx on public.fhir_access_days (client_id, last_at desc);
alter table public.fhir_access_days enable row level security;
create policy fhir_access_days_read_patient on public.fhir_access_days
  for select to authenticated
  using (exists (select 1 from public.patient_profiles p
                 where p.id = patient_id and p.user_id = (select auth.uid())));
grant select on public.fhir_access_days to authenticated;

alter table public.jurisdictions
  add column alert_fhir_patients_1h integer not null default 200
    check (alert_fhir_patients_1h between 1 and 100000);

-- -----------------------------------------------------------------------------
-- D62: registration, approval, revocation
-- -----------------------------------------------------------------------------
create function public.register_fhir_client(
  p_hospital_id uuid, p_name text, p_jwks jsonb, p_resource_types text[] default array['*'])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
  v_hospital_name text;
begin
  if v_uid is null or not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  select h.name into v_hospital_name from public.hospitals h where h.id = p_hospital_id and h.status = 'active';
  if not found then
    raise exception 'hospital_not_active' using errcode = '55000';
  end if;
  if p_name is null or char_length(trim(p_name)) not between 3 and 120 then
    raise exception 'fhir_client_name_required' using errcode = '22023';
  end if;
  if p_jwks is null or not private.jwks_is_public(p_jwks) then
    raise exception 'invalid_jwks' using errcode = '22023';
  end if;
  if p_resource_types is null or cardinality(p_resource_types) = 0
     or not p_resource_types <@ (array['*'] || private.fhir_resource_types()) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.fhir_clients (hospital_id, name, jwks, resource_types, registered_by)
  values (p_hospital_id, trim(p_name), p_jwks, p_resource_types, v_uid)
  returning id into v_id;
  -- Platform administrators approve every new client.
  insert into public.notifications (user_id, type, payload)
  select p.id, 'fhir.client_pending', jsonb_build_object('hospital_name', v_hospital_name)
  from public.profiles p where p.is_platform_admin;
  return v_id;
end;
$$;

create function public.approve_fhir_client(p_client_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.fhir_clients%rowtype;
begin
  if not private.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;
  select * into v_c from public.fhir_clients where id = p_client_id for update;
  if not found then
    raise exception 'fhir_client_not_found' using errcode = 'P0002';
  end if;
  if v_c.status <> 'pending' then
    raise exception 'fhir_client_not_pending' using errcode = '55000';
  end if;
  update public.fhir_clients
  set status = 'active', approved_by = auth.uid(), approved_at = now()
  where id = p_client_id;
  insert into public.notifications (user_id, type, payload)
  values (v_c.registered_by, 'fhir.client_approved', '{}'::jsonb);
end;
$$;

create function public.revoke_fhir_client(p_client_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.fhir_clients%rowtype;
begin
  select * into v_c from public.fhir_clients where id = p_client_id for update;
  if not found then
    raise exception 'fhir_client_not_found' using errcode = 'P0002';
  end if;
  if not (private.is_platform_admin() or private.is_hospital_admin(v_c.hospital_id)) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  if v_c.status = 'revoked' then
    raise exception 'fhir_client_revoked' using errcode = '55000';
  end if;
  if p_reason is null or char_length(trim(p_reason)) not between 10 and 500 then
    raise exception 'revoke_reason_required' using errcode = '22023';
  end if;
  update public.fhir_clients
  set status = 'revoked', revoked_by = auth.uid(), revoked_at = now(), revoke_reason = trim(p_reason)
  where id = p_client_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- D62: token endpoint support (service role only)
-- -----------------------------------------------------------------------------
create function public.fhir_client_for_auth(p_client_id uuid)
returns table (status public.fhir_client_status, hospital_id uuid, jwks jsonb,
               resource_types text[], hospital_active boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.status, c.hospital_id, c.jwks, c.resource_types, h.status = 'active'
  from public.fhir_clients c join public.hospitals h on h.id = c.hospital_id
  where c.id = p_client_id;
$$;

create function public.record_fhir_assertion(p_client_id uuid, p_jti text, p_expires_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.fhir_clients%rowtype;
begin
  select * into v_c from public.fhir_clients where id = p_client_id;
  if not found or v_c.status <> 'active' then
    raise exception 'fhir_client_inactive' using errcode = '42501';
  end if;
  if p_jti is null or char_length(p_jti) not between 1 and 200
     or p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '6 minutes' then
    raise exception 'invalid_assertion' using errcode = '22023';
  end if;
  perform private.take_rate_limit('fhir_token', p_client_id::text, 30, interval '1 minute');
  delete from private.fhir_assertion_jtis j where j.client_id = p_client_id and j.expires_at < now();
  begin
    insert into private.fhir_assertion_jtis (client_id, jti, expires_at) values (p_client_id, p_jti, p_expires_at);
  exception when unique_violation then
    raise exception 'assertion_replayed' using errcode = '42501';
  end;
  perform private.write_audit('fhir.token_issued', 'fhir_clients', p_client_id, v_c.hospital_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- D63: the one rule for systems
-- -----------------------------------------------------------------------------
create function private.system_can_view(
  p_hospital_id uuid, p_patient_id uuid, p_record_hospital_id uuid,
  p_resource_type public.record_resource_type, p_resource_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_hospital_id is not null and p_patient_id is not null
    and exists (select 1 from public.hospital_patient_registrations r
                where r.hospital_id = p_hospital_id and r.patient_id = p_patient_id)
    and (
      p_record_hospital_id = p_hospital_id
      or exists (
        select 1 from public.sharing_consents c
        where c.patient_id = p_patient_id
          and c.grantee_hospital_id = p_hospital_id
          and c.status = 'active'
          and c.granted_at <= now()
          and (c.expires_at is null or c.expires_at > now())
          and (c.scope = 'full_history'
               or exists (select 1 from public.sharing_consent_items i
                          where i.consent_id = c.id and i.resource_type = p_resource_type
                            and (i.resource_id is null or i.resource_id = p_resource_id)))
      )
    );
$$;

-- Items of a signed visit: visible with the visit, or when selected themselves.
create function private.system_can_view_visit_item(
  p_hospital_id uuid, p_encounter_id uuid, p_type public.record_resource_type, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.encounters e
    where e.id = p_encounter_id and e.status = 'signed'
      and (private.system_can_view(p_hospital_id, e.patient_id, e.hospital_id, 'encounter', e.id)
           or private.system_can_view(p_hospital_id, e.patient_id, e.hospital_id, p_type, p_id)));
$$;

-- The client, active and allowed this resource type.
create function private.fhir_client_checked(p_client_id uuid, p_type text)
returns public.fhir_clients
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.fhir_clients%rowtype;
begin
  select c.* into v_c from public.fhir_clients c join public.hospitals h on h.id = c.hospital_id
  where c.id = p_client_id and c.status = 'active' and h.status = 'active';
  if not found then
    raise exception 'fhir_client_inactive' using errcode = '42501';
  end if;
  if p_type is not null and not (p_type = any (v_c.resource_types) or '*' = any (v_c.resource_types)) then
    raise exception 'fhir_scope_denied' using errcode = '42501';
  end if;
  return v_c;
end;
$$;

-- -----------------------------------------------------------------------------
-- D61: what each resource type returns for a hospital (raw fields; the server
-- maps them to FHIR). Rows: {id, patient_id, last_updated, data}.
-- -----------------------------------------------------------------------------
create function private.fhir_rows(
  p_hospital_id uuid, p_type text, p_id uuid, p_patient_id uuid, p_identifier text,
  p_since timestamptz, p_limit integer, p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if p_type = 'Patient' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select p.id, p.id as patient_id, p.updated_at as last_updated,
             jsonb_build_object('full_name', p.full_name, 'date_of_birth', p.date_of_birth,
                                'sex_at_birth', p.sex_at_birth, 'record_number', p.record_number,
                                'hospital_mrn', r.hospital_mrn) as data
      from public.patient_profiles p
      join public.hospital_patient_registrations r on r.patient_id = p.id and r.hospital_id = p_hospital_id
      where (p_id is null or p.id = p_id)
        and (p_patient_id is null or p.id = p_patient_id)
        and (p_identifier is null or p.record_number = upper(p_identifier) or r.hospital_mrn = p_identifier)
        and (p_since is null or p.updated_at >= p_since)
      order by p.updated_at, p.id limit p_limit offset p_offset) x;

  elsif p_type = 'Organization' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select h.id, null::uuid as patient_id, h.updated_at as last_updated,
             jsonb_build_object('name', h.name, 'slug', h.slug, 'jurisdiction_code', h.jurisdiction_code) as data
      from public.hospitals h
      where h.status = 'active' and (p_id is null or h.id = p_id) and (p_since is null or h.updated_at >= p_since)
      order by h.updated_at, h.id limit p_limit offset p_offset) x;

  elsif p_type = 'Practitioner' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select d.user_id as id, null::uuid as patient_id, d.updated_at as last_updated,
             jsonb_build_object('full_name', pr.full_name, 'licence_verified', private.doctor_has_valid_licence(d.user_id)) as data
      from public.doctor_profiles d join public.profiles pr on pr.id = d.user_id
      where (p_id is null or d.user_id = p_id) and (p_since is null or d.updated_at >= p_since)
        and exists (select 1 from public.hospital_memberships m
                    where m.user_id = d.user_id and m.role = 'doctor' and m.status = 'active')
      order by d.updated_at, d.user_id limit p_limit offset p_offset) x;

  elsif p_type = 'Encounter' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select e.id, e.patient_id, e.signed_at as last_updated,
             jsonb_build_object('hospital_id', e.hospital_id, 'doctor_id', e.doctor_id, 'started_at', e.started_at,
                                'signed_at', e.signed_at, 'reason_for_visit', e.reason_for_visit) as data
      from public.encounters e
      where e.status = 'signed'
        and (p_id is null or e.id = p_id) and (p_patient_id is null or e.patient_id = p_patient_id)
        and (p_since is null or e.signed_at >= p_since)
        and private.system_can_view(p_hospital_id, e.patient_id, e.hospital_id, 'encounter', e.id)
      order by e.signed_at, e.id limit p_limit offset p_offset) x;

  elsif p_type = 'Condition' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select d.id, d.patient_id, d.created_at as last_updated,
             jsonb_build_object('description', d.description, 'icd10_code', d.icd10_code, 'status', d.status,
                                'encounter_id', d.encounter_id, 'hospital_id', d.hospital_id,
                                'recorded_by', d.created_by, 'recorded_at', d.created_at) as data
      from public.diagnoses d
      where (p_id is null or d.id = p_id) and (p_patient_id is null or d.patient_id = p_patient_id)
        and (p_since is null or d.created_at >= p_since)
        and private.system_can_view_visit_item(p_hospital_id, d.encounter_id, 'diagnosis', d.id)
      order by d.created_at, d.id limit p_limit offset p_offset) x;

  elsif p_type = 'MedicationRequest' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select rx.id, rx.patient_id, greatest(rx.created_at, mc.created_at) as last_updated,
             jsonb_build_object('medicine', rx.medicine, 'strength', rx.strength, 'route', rx.route,
                                'frequency', rx.frequency, 'duration', rx.duration, 'quantity', rx.quantity,
                                'instructions', rx.instructions, 'encounter_id', rx.encounter_id,
                                'hospital_id', rx.hospital_id, 'recorded_by', rx.created_by,
                                'recorded_at', rx.created_at, 'change', mc.kind) as data
      from public.prescriptions rx
      left join public.medications m on m.prescription_id = rx.id
      left join public.medication_changes mc on mc.medication_id = m.id
      where (p_id is null or rx.id = p_id) and (p_patient_id is null or rx.patient_id = p_patient_id)
        and (p_since is null or greatest(rx.created_at, mc.created_at) >= p_since)
        and private.system_can_view_visit_item(p_hospital_id, rx.encounter_id, 'prescription', rx.id)
      order by 3, rx.id limit p_limit offset p_offset) x;

  elsif p_type = 'MedicationStatement' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select m.id, m.patient_id, greatest(m.created_at, mc.created_at) as last_updated,
             jsonb_build_object('medicine', m.medicine, 'strength', m.strength, 'route', m.route,
                                'frequency', m.frequency, 'instructions', m.instructions,
                                'started_on', m.started_on, 'source', m.source, 'prescription_id', m.prescription_id,
                                'hospital_id', m.hospital_id, 'recorded_at', m.created_at, 'change', mc.kind) as data
      from public.medications m
      left join public.medication_changes mc on mc.medication_id = m.id
      where m.source <> 'patient' and m.hospital_id is not null
        and (p_id is null or m.id = p_id) and (p_patient_id is null or m.patient_id = p_patient_id)
        and (p_since is null or greatest(m.created_at, mc.created_at) >= p_since)
        and private.system_can_view(p_hospital_id, m.patient_id, m.hospital_id, 'medication', m.id)
      order by 3, m.id limit p_limit offset p_offset) x;

  elsif p_type = 'AllergyIntolerance' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select a.id, a.patient_id, greatest(a.created_at, sc.created_at) as last_updated,
             jsonb_build_object('substance', a.substance, 'reaction', a.reaction, 'severity', a.severity,
                                'hospital_id', a.hospital_id, 'recorded_by', a.recorded_by,
                                'recorded_at', a.created_at, 'change', sc.kind) as data
      from public.allergies a
      left join public.allergy_status_changes sc on sc.allergy_id = a.id
      where (p_id is null or a.id = p_id) and (p_patient_id is null or a.patient_id = p_patient_id)
        and (p_since is null or greatest(a.created_at, sc.created_at) >= p_since)
        and private.system_can_view(p_hospital_id, a.patient_id, a.hospital_id, 'allergy', a.id)
      order by 3, a.id limit p_limit offset p_offset) x;

  elsif p_type = 'ServiceRequest' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select i.id, i.patient_id, i.created_at as last_updated,
             jsonb_build_object('kind', i.kind, 'name', i.name, 'encounter_id', i.encounter_id,
                                'hospital_id', i.hospital_id, 'ordered_by', i.ordered_by,
                                'ordered_at', i.created_at) as data
      from public.investigations i
      where (p_id is null or i.id = p_id) and (p_patient_id is null or i.patient_id = p_patient_id)
        and (p_since is null or i.created_at >= p_since)
        and private.system_can_view_visit_item(p_hospital_id, i.encounter_id, 'investigation', i.id)
      order by i.created_at, i.id limit p_limit offset p_offset) x;

  elsif p_type in ('Observation', 'DiagnosticReport') then
    -- D37: released (reviewed) results only, and only the latest version.
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select r.id, r.patient_id, rv.created_at as last_updated,
             jsonb_build_object('result_text', r.result_text, 'interpretation', r.interpretation,
                                'resulted_on', r.resulted_on, 'investigation_id', r.investigation_id,
                                'investigation_name', i.name, 'kind', i.kind, 'encounter_id', i.encounter_id,
                                'hospital_id', r.hospital_id, 'recorded_by', r.recorded_by,
                                'released_at', rv.created_at) as data
      from public.investigation_results r
      join public.result_reviews rv on rv.result_id = r.id
      join public.investigations i on i.id = r.investigation_id
      where not exists (select 1 from public.investigation_results n where n.supersedes_id = r.id)
        and (p_id is null or r.id = p_id) and (p_patient_id is null or r.patient_id = p_patient_id)
        and (p_since is null or rv.created_at >= p_since)
        and private.system_can_view_visit_item(p_hospital_id, i.encounter_id, 'investigation', i.id)
      order by rv.created_at, r.id limit p_limit offset p_offset) x;

  elsif p_type = 'DocumentReference' then
    select coalesce(jsonb_agg(x order by x.last_updated, x.id), '[]') into v_out from (
      select d.id, d.patient_id, d.available_at as last_updated,
             jsonb_build_object('title', d.title, 'category', d.category, 'mime_type', d.mime_type,
                                'size_bytes', d.size_bytes, 'encounter_id', d.encounter_id,
                                'hospital_id', d.hospital_id, 'available_at', d.available_at) as data
      from public.documents d
      where d.status = 'available' and d.uploader = 'clinician' and d.hospital_id is not null
        and (p_id is null or d.id = p_id) and (p_patient_id is null or d.patient_id = p_patient_id)
        and (p_since is null or d.available_at >= p_since)
        and private.system_can_view(p_hospital_id, d.patient_id, d.hospital_id, 'document', d.id)
      order by d.available_at, d.id limit p_limit offset p_offset) x;

  else
    raise exception 'fhir_unsupported_type' using errcode = '22023';
  end if;
  return v_out;
end;
$$;

-- D64: the patient-visible daily record, the audit entry and the volume alert.
create function private.fhir_record_access(p_client public.fhir_clients, p_rows jsonb, p_action text, p_type text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patients  uuid[];
  v_recent    integer;
  v_threshold integer;
begin
  select coalesce(array_agg(distinct (e ->> 'patient_id')::uuid), '{}') into v_patients
  from jsonb_array_elements(p_rows) e where e ->> 'patient_id' is not null;

  insert into public.fhir_access_days (client_id, patient_id, hospital_id, day)
  select p_client.id, p, p_client.hospital_id, current_date from unnest(v_patients) p
  on conflict (client_id, patient_id, day) do update
    set requests = public.fhir_access_days.requests + 1, last_at = now();

  perform private.write_audit(p_action, 'fhir_clients', p_client.id, p_client.hospital_id,
    case when cardinality(v_patients) = 1 then v_patients[1] end,
    jsonb_build_object('resource', p_type, 'count', jsonb_array_length(p_rows),
                       'patients', cardinality(v_patients)));

  if cardinality(v_patients) > 0 then
    select count(distinct a.patient_id)::integer into v_recent from public.fhir_access_days a
    where a.client_id = p_client.id and a.last_at > now() - interval '1 hour';
    select coalesce(min(j.alert_fhir_patients_1h), 200) into v_threshold
    from public.hospitals h join public.jurisdictions j on j.code = h.jurisdiction_code
    where h.id = p_client.hospital_id;
    if v_recent >= v_threshold then
      perform private.raise_security_alert('fhir_volume', p_client.hospital_id, p_client.id::text,
                                            v_recent, v_threshold);
    end if;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- D61: the read API (service role only; the server verified the token)
-- -----------------------------------------------------------------------------
create function public.fhir_search(
  p_client_id uuid, p_type text, p_id uuid default null, p_patient_id uuid default null,
  p_identifier text default null, p_since timestamptz default null,
  p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client public.fhir_clients%rowtype;
  v_rows   jsonb;
begin
  if p_type is null or not p_type = any (private.fhir_resource_types())
     or p_limit is null or p_limit not between 1 and 200
     or p_offset is null or p_offset not between 0 and 100000
     or (p_identifier is not null and char_length(p_identifier) > 64) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_client := private.fhir_client_checked(p_client_id, p_type);
  perform private.take_rate_limit('fhir_client', p_client_id::text, 600, interval '1 minute');
  v_rows := private.fhir_rows(v_client.hospital_id, p_type, p_id, p_patient_id, p_identifier,
                              p_since, p_limit, p_offset);
  perform private.fhir_record_access(v_client, v_rows, 'fhir.read', p_type);
  return v_rows;
end;
$$;

-- Patient/{id}/$everything: every type the client may read, for one patient.
create function public.fhir_everything(p_client_id uuid, p_patient_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client public.fhir_clients%rowtype;
  v_type   text;
  v_rows   jsonb := '[]'::jsonb;
  v_part   jsonb;
begin
  if p_patient_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_client := private.fhir_client_checked(p_client_id, 'Patient');
  perform private.take_rate_limit('fhir_client', p_client_id::text, 600, interval '1 minute');
  perform private.take_rate_limit('fhir_everything', p_client_id::text, 2000, interval '1 day');
  foreach v_type in array private.fhir_resource_types() loop
    continue when v_type in ('Organization', 'Practitioner');
    continue when not (v_type = any (v_client.resource_types) or '*' = any (v_client.resource_types));
    v_part := private.fhir_rows(v_client.hospital_id, v_type, null, p_patient_id, null, null, 1000, 0);
    select coalesce(jsonb_agg(e || jsonb_build_object('type', v_type)), '[]') into v_part
    from jsonb_array_elements(v_part) e;
    v_rows := v_rows || v_part;
    -- Not registered at this hospital: nothing at all.
    exit when v_type = 'Patient' and jsonb_array_length(v_part) = 0;
  end loop;
  perform private.fhir_record_access(v_client, v_rows, 'fhir.everything', 'Patient');
  return v_rows;
end;
$$;

-- A document's file, under the same rule (the server streams it).
create function public.fhir_document_for_download(p_client_id uuid, p_document_id uuid)
returns table (storage_path text, mime_type text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client public.fhir_clients%rowtype;
  v_rows   jsonb;
begin
  v_client := private.fhir_client_checked(p_client_id, 'DocumentReference');
  perform private.take_rate_limit('fhir_client', p_client_id::text, 600, interval '1 minute');
  v_rows := private.fhir_rows(v_client.hospital_id, 'DocumentReference', p_document_id, null, null, null, 1, 0);
  if jsonb_array_length(v_rows) = 0 then
    return;
  end if;
  perform private.fhir_record_access(v_client, v_rows, 'fhir.document_opened', 'Binary');
  return query select d.storage_path, d.mime_type from public.documents d where d.id = p_document_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- D64: what people see
-- -----------------------------------------------------------------------------
create function public.get_my_system_access(p_days integer default 90)
returns table (hospital_name text, client_name text, day date, requests integer)
language sql
stable
security definer
set search_path = ''
as $$
  select h.name, c.name, a.day, a.requests
  from public.fhir_access_days a
  join public.patient_profiles p on p.id = a.patient_id and p.user_id = auth.uid()
  join public.fhir_clients c on c.id = a.client_id
  join public.hospitals h on h.id = a.hospital_id
  where a.day > current_date - least(greatest(coalesce(p_days, 90), 1), 365)
  order by a.day desc, h.name, c.name;
$$;

create function public.get_fhir_client_usage(p_days integer default 7)
returns table (client_id uuid, requests bigint, patients bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, coalesce(sum(a.requests), 0), count(distinct a.patient_id)
  from public.fhir_clients c
  left join public.fhir_access_days a
    on a.client_id = c.id and a.day > current_date - least(greatest(coalesce(p_days, 7), 1), 90)
  where private.is_platform_admin() or private.is_hospital_admin(c.hospital_id)
  group by c.id;
$$;

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke execute on function public.register_fhir_client(uuid, text, jsonb, text[]) from public, anon;
revoke execute on function public.approve_fhir_client(uuid) from public, anon;
revoke execute on function public.revoke_fhir_client(uuid, text) from public, anon;
revoke execute on function public.fhir_client_for_auth(uuid) from public, anon, authenticated;
revoke execute on function public.record_fhir_assertion(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.fhir_search(uuid, text, uuid, uuid, text, timestamptz, integer, integer) from public, anon, authenticated;
revoke execute on function public.fhir_everything(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.fhir_document_for_download(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.get_my_system_access(integer) from public, anon;
revoke execute on function public.get_fhir_client_usage(integer) from public, anon;

grant execute on function public.register_fhir_client(uuid, text, jsonb, text[]) to authenticated;
grant execute on function public.approve_fhir_client(uuid) to authenticated;
grant execute on function public.revoke_fhir_client(uuid, text) to authenticated;
grant execute on function public.fhir_client_for_auth(uuid) to service_role;
grant execute on function public.record_fhir_assertion(uuid, text, timestamptz) to service_role;
grant execute on function public.fhir_search(uuid, text, uuid, uuid, text, timestamptz, integer, integer) to service_role;
grant execute on function public.fhir_everything(uuid, uuid) to service_role;
grant execute on function public.fhir_document_for_download(uuid, uuid) to service_role;
grant execute on function public.get_my_system_access(integer) to authenticated;
grant execute on function public.get_fhir_client_usage(integer) to authenticated;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.security_posture_problems() from authenticated;
