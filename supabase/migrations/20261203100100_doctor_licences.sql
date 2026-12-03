-- =============================================================================
-- Phase 2 · Migration 1: doctor licences with an auditable verification history.
-- ARCHITECTURE §4, D18.
--
-- A licence is a submission; a verification is a separate, append-only review
-- by a hospital administrator. Status is derived, never stored:
--   pending  → no review yet
--   verified → latest review verified it and it has not expired
--   rejected → latest review rejected it
--   expired  → latest review verified it but expires_on has passed
-- Uploading a document never changes status.
-- =============================================================================

create type public.licence_review_decision as enum ('verified', 'rejected');
create type public.licence_status as enum ('pending', 'verified', 'rejected', 'expired');
create type public.licence_verification_method as enum (
  'registry_lookup',
  'licensing_body_confirmation',
  'original_document_inspected'
);

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.doctor_licences (
  id                uuid primary key default gen_random_uuid(),
  doctor_id         uuid not null references public.doctor_profiles (user_id) on delete restrict,
  licence_number    text not null check (char_length(licence_number) between 2 and 64),
  licensing_body    text not null check (char_length(licensing_body) between 2 and 200),
  jurisdiction_code char(2) not null references public.jurisdictions (code),
  issued_on         date,
  expires_on        date not null,
  -- Path in the private `licence-documents` bucket: {doctor_id}/{licence_id}/{file}
  document_path     text,
  submitted_at      timestamptz not null default clock_timestamp(),
  constraint doctor_licences_valid_period check (issued_on is null or expires_on > issued_on),
  constraint doctor_licences_document_path check (
    document_path is null or document_path like doctor_id::text || '/' || id::text || '/%'
  )
);

create index doctor_licences_doctor_idx on public.doctor_licences (doctor_id, submitted_at desc);

create table public.licence_reviews (
  id          uuid primary key default gen_random_uuid(),
  licence_id  uuid not null references public.doctor_licences (id) on delete restrict,
  reviewer_id uuid not null references public.profiles (id) on delete restrict,
  hospital_id uuid not null references public.hospitals (id) on delete restrict,
  decision    public.licence_review_decision not null,
  method      public.licence_verification_method,
  reason      text check (char_length(reason) <= 1000),
  reviewed_at timestamptz not null default clock_timestamp(),
  constraint licence_reviews_verified_has_method check (decision <> 'verified' or method is not null),
  constraint licence_reviews_rejected_has_reason
    check (decision <> 'rejected' or char_length(coalesce(reason, '')) >= 10)
);

create index licence_reviews_licence_idx on public.licence_reviews (licence_id, reviewed_at desc);
create index licence_reviews_reviewer_idx on public.licence_reviews (reviewer_id);
create index licence_reviews_hospital_idx on public.licence_reviews (hospital_id);

create trigger licence_reviews_append_only
  before update or delete on public.licence_reviews
  for each row execute function private.forbid_modification();

-- A submitted licence is evidence: only its document may be attached, once,
-- and only before any review.
create function private.guard_licence_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Licences cannot be deleted' using errcode = 'P0001';
  end if;
  if old.document_path is not null
     or exists (select 1 from public.licence_reviews r where r.licence_id = old.id)
     or (new.id, new.doctor_id, new.licence_number, new.licensing_body, new.jurisdiction_code,
         new.issued_on, new.expires_on, new.submitted_at)
        is distinct from
        (old.id, old.doctor_id, old.licence_number, old.licensing_body, old.jurisdiction_code,
         old.issued_on, old.expires_on, old.submitted_at)
  then
    raise exception 'A submitted licence cannot be changed; submit a new one instead' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger doctor_licences_guard
  before update or delete on public.doctor_licences
  for each row execute function private.guard_licence_update();

create trigger audit_doctor_licences after insert or update on public.doctor_licences
  for each row execute function private.audit_row_change();

-- -----------------------------------------------------------------------------
-- Derived status
-- -----------------------------------------------------------------------------
create function private.licence_status(p_licence_id uuid)
returns public.licence_status
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when r.decision is null then 'pending'
    when r.decision = 'rejected' then 'rejected'
    when l.expires_on < (now() at time zone coalesce(j.timezone, 'UTC'))::date then 'expired'
    else 'verified'
  end::public.licence_status
  from public.doctor_licences l
  left join public.jurisdictions j on j.code = l.jurisdiction_code
  left join lateral (
    select rv.decision from public.licence_reviews rv
    where rv.licence_id = l.id
    order by rv.reviewed_at desc, rv.id desc
    limit 1
  ) r on true
  where l.id = p_licence_id;
$$;

-- Clinical access needs at least one currently verified, unexpired licence, so
-- submitting a renewal does not interrupt care while it is reviewed.
create function private.doctor_has_valid_licence(p_doctor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.doctor_licences l
    where l.doctor_id = p_doctor_id and private.licence_status(l.id) = 'verified'
  );
$$;

-- Status of the most recently submitted licence (what the UI shows).
create function private.doctor_current_licence_status(p_doctor_id uuid)
returns public.licence_status
language sql
stable
security definer
set search_path = ''
as $$
  select private.licence_status(l.id)
  from public.doctor_licences l
  where l.doctor_id = p_doctor_id
  order by l.submitted_at desc, l.id desc
  limit 1;
$$;

-- -----------------------------------------------------------------------------
-- Move Phase 1 licence columns into the new tables
-- -----------------------------------------------------------------------------
insert into public.doctor_licences (id, doctor_id, licence_number, licensing_body, jurisdiction_code, expires_on, submitted_at)
select gen_random_uuid(), d.user_id, d.license_number, d.licensing_body, p.jurisdiction_code,
       (now() + interval '1 year')::date, d.created_at
from public.doctor_profiles d
join public.profiles p on p.id = d.user_id;

-- Carry over verifications only where the verifier was an admin of one of the
-- doctor's hospitals; anything else falls back to pending (the safe default).
insert into public.licence_reviews (licence_id, reviewer_id, hospital_id, decision, method, reason, reviewed_at)
select l.id, d.license_verified_by, m_admin.hospital_id, 'verified', 'registry_lookup',
       'Migrated from Phase 1 verification', d.license_verified_at
from public.doctor_profiles d
join public.doctor_licences l on l.doctor_id = d.user_id
join lateral (
  select ma.hospital_id from public.hospital_memberships ma
  join public.hospital_memberships md on md.hospital_id = ma.hospital_id and md.user_id = d.user_id and md.role = 'doctor'
  where ma.user_id = d.license_verified_by and ma.role = 'admin'
  limit 1
) m_admin on true
where d.license_verified_at is not null;

drop view public.clinician_directory;
drop trigger doctor_profiles_reset_verification on public.doctor_profiles;
drop function private.reset_license_verification();
alter table public.doctor_profiles
  drop constraint doctor_profiles_verification_complete,
  drop column license_number,
  drop column licensing_body,
  drop column license_verified_at,
  drop column license_verified_by;

-- -----------------------------------------------------------------------------
-- Redefine functions that depended on the old columns
-- -----------------------------------------------------------------------------
create or replace function private.is_active_doctor_at(p_hospital_id uuid, p_user_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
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
where private.doctor_has_valid_licence(d.user_id);

revoke all on public.clinician_directory from anon, authenticated;
grant select on public.clinician_directory to authenticated;

-- grant_sharing_consent: the professional-grantee check now uses licence status.
create or replace function private.is_verified_professional(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.hospital_memberships m
    where m.user_id = p_user_id and m.role = 'doctor' and m.status = 'active'
  ) and private.doctor_has_valid_licence(p_user_id);
$$;

create or replace function public.grant_sharing_consent(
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

  if p_grantee_professional_id is not null and not private.is_verified_professional(p_grantee_professional_id) then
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
-- review_doctor_licence: the only way a licence becomes verified or rejected.
-- -----------------------------------------------------------------------------
create function public.review_doctor_licence(
  p_licence_id  uuid,
  p_hospital_id uuid,
  p_decision    public.licence_review_decision,
  p_method      public.licence_verification_method default null,
  p_reason      text default null
)
returns public.licence_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_licence public.doctor_licences%rowtype;
  v_status  public.licence_status;
begin
  if not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;

  select * into v_licence from public.doctor_licences where id = p_licence_id for update;
  if not found then
    raise exception 'licence_not_found' using errcode = '42501';
  end if;

  if v_licence.doctor_id = v_uid then
    raise exception 'cannot_review_own_licence' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.hospital_memberships m
    where m.user_id = v_licence.doctor_id and m.hospital_id = p_hospital_id and m.role = 'doctor'
  ) then
    raise exception 'doctor_not_at_hospital' using errcode = '42501';
  end if;

  if p_decision = 'verified' then
    if p_method is null then
      raise exception 'verification_method_required' using errcode = '22023';
    end if;
    if v_licence.expires_on < current_date then
      raise exception 'licence_already_expired' using errcode = '22023';
    end if;
  elsif char_length(coalesce(trim(p_reason), '')) < 10 then
    raise exception 'rejection_reason_required' using errcode = '22023';
  end if;

  insert into public.licence_reviews (licence_id, reviewer_id, hospital_id, decision, method, reason)
  values (p_licence_id, v_uid, p_hospital_id, p_decision,
          case when p_decision = 'verified' then p_method end, nullif(trim(p_reason), ''));

  perform private.write_audit(
    'licence.' || p_decision::text, 'doctor_licences', p_licence_id, p_hospital_id, null,
    jsonb_build_object('doctor_id', v_licence.doctor_id, 'method', p_method)
  );

  insert into public.notifications (user_id, type, payload)
  values (v_licence.doctor_id, 'licence.' || p_decision::text,
          jsonb_build_object('licence_id', p_licence_id, 'hospital_id', p_hospital_id));

  v_status := private.licence_status(p_licence_id);
  return v_status;
end;
$$;

-- -----------------------------------------------------------------------------
-- Read model: each licence with its derived status and latest review.
-- security_invoker: the caller's RLS on the underlying tables applies.
-- -----------------------------------------------------------------------------
create view public.doctor_licence_overview
with (security_invoker = true)
as
select
  l.id,
  l.doctor_id,
  l.licence_number,
  l.licensing_body,
  l.jurisdiction_code,
  l.issued_on,
  l.expires_on,
  l.document_path,
  l.submitted_at,
  private.licence_status(l.id) as status,
  r.decision as last_decision,
  r.method   as last_method,
  r.reason   as last_reason,
  r.reviewed_at as last_reviewed_at,
  r.reviewer_id as last_reviewer_id
from public.doctor_licences l
left join lateral (
  select rv.* from public.licence_reviews rv
  where rv.licence_id = l.id
  order by rv.reviewed_at desc, rv.id desc
  limit 1
) r on true;

-- -----------------------------------------------------------------------------
-- Privileges and RLS
-- -----------------------------------------------------------------------------
alter table public.doctor_licences enable row level security;
alter table public.licence_reviews enable row level security;

grant select on public.doctor_licences to authenticated;
grant insert (doctor_id, licence_number, licensing_body, jurisdiction_code, issued_on, expires_on)
  on public.doctor_licences to authenticated;
grant update (document_path) on public.doctor_licences to authenticated;
grant select on public.licence_reviews to authenticated;
grant select on public.doctor_licence_overview to authenticated;

-- Admins of any hospital the doctor belongs to (any membership status), so a
-- suspended doctor's history stays reviewable.
create function private.can_review_doctor(p_doctor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_platform_admin() or exists (
    select 1 from public.hospital_memberships m
    where m.user_id = p_doctor_id and m.role = 'doctor'
      and m.hospital_id in (select private.admin_hospital_ids())
  );
$$;

create policy doctor_licences_read on public.doctor_licences
  for select to authenticated
  using (doctor_id = (select auth.uid()) or private.can_review_doctor(doctor_id));

create policy doctor_licences_insert_self on public.doctor_licences
  for insert to authenticated
  with check (doctor_id = (select auth.uid()));

create policy doctor_licences_attach_document on public.doctor_licences
  for update to authenticated
  using (doctor_id = (select auth.uid()))
  with check (doctor_id = (select auth.uid()));

create policy licence_reviews_read on public.licence_reviews
  for select to authenticated
  using (exists (
    select 1 from public.doctor_licences l
    where l.id = licence_reviews.licence_id
      and (l.doctor_id = (select auth.uid()) or private.can_review_doctor(l.doctor_id))
  ));

-- -----------------------------------------------------------------------------
-- Private storage bucket for licence documents. Immutable once uploaded.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('licence-documents', 'licence-documents', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create function private.can_upload_licence_document(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.doctor_licences l
    where l.doctor_id = (select auth.uid())
      and (storage.foldername(p_name))[1] = l.doctor_id::text
      and (storage.foldername(p_name))[2] = l.id::text
      and l.document_path is null
      and not exists (select 1 from public.licence_reviews r where r.licence_id = l.id)
  );
$$;

create function private.can_read_licence_document(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.doctor_licences l
    where (storage.foldername(p_name))[1] = l.doctor_id::text
      and (storage.foldername(p_name))[2] = l.id::text
      and (l.doctor_id = (select auth.uid()) or private.can_review_doctor(l.doctor_id))
  );
$$;

create policy licence_documents_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'licence-documents' and private.can_upload_licence_document(name));

create policy licence_documents_read on storage.objects
  for select to authenticated
  using (bucket_id = 'licence-documents' and private.can_read_licence_document(name));

-- -----------------------------------------------------------------------------
-- Function privileges
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function public.review_doctor_licence(uuid, uuid, public.licence_review_decision, public.licence_verification_method, text) from public, anon;
grant execute on function public.review_doctor_licence(uuid, uuid, public.licence_review_decision, public.licence_verification_method, text) to authenticated;
