-- =============================================================================
-- Phase 2 · Migration 5: platform-level licence verification, and hardening of
-- patient lookup and record linking. ARCHITECTURE D18, D20, D21, D23.
--
-- * Licences are verified by platform licence verification officers, scoped to
--   a jurisdiction, against the relevant licensing authority. Hospital
--   administrators can submit licence information but can no longer review it.
-- * Licensing authorities are reference data per jurisdiction, so new countries
--   and professions are configuration, not code.
-- * A daily job records licence expiries in the audit log (status itself stays
--   derived, so access ends at expiry whether or not the job has run).
-- * Existing-patient lookups are rate-limited and failures audited; failed
--   link-code claims are audited; link codes are generated without modulo bias.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Licensing authorities (reference data, per jurisdiction)
-- -----------------------------------------------------------------------------
create table public.licensing_authorities (
  id                uuid primary key default gen_random_uuid(),
  jurisdiction_code char(2) not null references public.jurisdictions (code),
  name              text not null check (char_length(name) between 2 and 200),
  abbreviation      text check (char_length(abbreviation) <= 20),
  profession        text not null default 'medicine' check (char_length(profession) between 2 and 60),
  -- Public register used for verification, where one exists.
  registry_url      text check (registry_url is null or registry_url ~ '^https://'),
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  constraint licensing_authorities_name_key unique (jurisdiction_code, name)
);

create index licensing_authorities_jurisdiction_idx on public.licensing_authorities (jurisdiction_code);

create trigger audit_licensing_authorities after insert or update or delete on public.licensing_authorities
  for each row execute function private.audit_row_change();

alter table public.licensing_authorities enable row level security;
grant select on public.licensing_authorities to authenticated;
grant insert (jurisdiction_code, name, abbreviation, profession, registry_url)
  on public.licensing_authorities to authenticated;
grant update (name, abbreviation, profession, registry_url, active)
  on public.licensing_authorities to authenticated;

create policy licensing_authorities_read on public.licensing_authorities
  for select to authenticated using (true);
create policy licensing_authorities_insert_platform_admin on public.licensing_authorities
  for insert to authenticated with check ((select private.is_platform_admin()));
create policy licensing_authorities_update_platform_admin on public.licensing_authorities
  for update to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));

-- -----------------------------------------------------------------------------
-- Licence verification officers (platform role, per jurisdiction)
-- -----------------------------------------------------------------------------
create table public.licence_verifiers (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete restrict,
  jurisdiction_code char(2) not null references public.jurisdictions (code),
  granted_by        uuid references public.profiles (id) on delete restrict,
  granted_at        timestamptz not null default now(),
  revoked_at        timestamptz,
  revoked_by        uuid references public.profiles (id) on delete restrict,
  revoked_reason    text check (char_length(revoked_reason) <= 500),
  constraint licence_verifiers_revocation_complete
    check ((revoked_at is null) = (revoked_by is null) and (revoked_at is null) = (revoked_reason is null))
);

create unique index licence_verifiers_active_key
  on public.licence_verifiers (user_id, jurisdiction_code) where revoked_at is null;
create index licence_verifiers_jurisdiction_idx on public.licence_verifiers (jurisdiction_code);

-- An assignment is a record: it can be revoked once, never edited or deleted.
create function private.guard_licence_verifier_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Verifier assignments cannot be deleted' using errcode = 'P0001';
  end if;
  if old.revoked_at is not null
     or (new.id, new.user_id, new.jurisdiction_code, new.granted_by, new.granted_at)
        is distinct from (old.id, old.user_id, old.jurisdiction_code, old.granted_by, old.granted_at)
  then
    raise exception 'A verifier assignment can only be revoked' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger licence_verifiers_guard
  before update or delete on public.licence_verifiers
  for each row execute function private.guard_licence_verifier_update();

alter table public.licence_verifiers enable row level security;
grant select on public.licence_verifiers to authenticated;

create policy licence_verifiers_read on public.licence_verifiers
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_platform_admin()));

create function private.is_licence_verifier(p_jurisdiction_code text default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.licence_verifiers v
    where v.user_id = (select auth.uid())
      and v.revoked_at is null
      and (p_jurisdiction_code is null or v.jurisdiction_code = p_jurisdiction_code)
  );
$$;

-- -----------------------------------------------------------------------------
-- Licences: authority, submitter, evidence
-- -----------------------------------------------------------------------------
alter table public.doctor_licences
  add column authority_id uuid references public.licensing_authorities (id) on delete restrict,
  add column submitted_by uuid references public.profiles (id) on delete restrict;

update public.doctor_licences set submitted_by = doctor_id where submitted_by is null;

alter table public.doctor_licences
  alter column submitted_by set not null,
  -- New licences must name a known authority; rows from before this migration keep their text.
  add constraint doctor_licences_authority_required check (authority_id is not null) not valid;

create index doctor_licences_authority_idx on public.doctor_licences (authority_id);
create index doctor_licences_submitted_by_idx on public.doctor_licences (submitted_by);
create index doctor_licences_jurisdiction_idx on public.doctor_licences (jurisdiction_code);

alter table public.licence_reviews
  alter column hospital_id drop not null,
  add column evidence_reference text check (char_length(evidence_reference) <= 500),
  -- New verifications must cite their evidence (e.g. a register entry or confirmation reference).
  add constraint licence_reviews_verified_has_evidence
    check (decision <> 'verified' or char_length(coalesce(trim(evidence_reference), '')) >= 3) not valid;

-- Submitted details stay immutable, including the new columns.
create or replace function private.guard_licence_update()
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
         new.issued_on, new.expires_on, new.submitted_at, new.authority_id, new.submitted_by)
        is distinct from
        (old.id, old.doctor_id, old.licence_number, old.licensing_body, old.jurisdiction_code,
         old.issued_on, old.expires_on, old.submitted_at, old.authority_id, old.submitted_by)
  then
    raise exception 'A submitted licence cannot be changed; submit a new one instead' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Submissions go through submit_doctor_licence() only.
drop policy doctor_licences_insert_self on public.doctor_licences;
revoke insert on public.doctor_licences from authenticated;

-- The doctor or whoever submitted the licence may attach its document, once, before review.
drop policy doctor_licences_attach_document on public.doctor_licences;
create policy doctor_licences_attach_document on public.doctor_licences
  for update to authenticated
  using (doctor_id = (select auth.uid()) or submitted_by = (select auth.uid()))
  with check (doctor_id = (select auth.uid()) or submitted_by = (select auth.uid()));

-- Read access: the doctor, admins of the doctor's hospitals, platform admins,
-- and verification officers for the licence's jurisdiction.
drop policy doctor_licences_read on public.doctor_licences;
create policy doctor_licences_read on public.doctor_licences
  for select to authenticated
  using (
    doctor_id = (select auth.uid())
    or private.can_review_doctor(doctor_id)
    or private.is_licence_verifier(jurisdiction_code)
  );

drop policy licence_reviews_read on public.licence_reviews;
create policy licence_reviews_read on public.licence_reviews
  for select to authenticated
  using (exists (
    select 1 from public.doctor_licences l
    where l.id = licence_reviews.licence_id
      and (l.doctor_id = (select auth.uid())
           or private.can_review_doctor(l.doctor_id)
           or private.is_licence_verifier(l.jurisdiction_code))
  ));

-- Storage: the submitter may upload; verifiers may read.
create or replace function private.can_upload_licence_document(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.doctor_licences l
    where (l.doctor_id = (select auth.uid()) or l.submitted_by = (select auth.uid()))
      and (storage.foldername(p_name))[1] = l.doctor_id::text
      and (storage.foldername(p_name))[2] = l.id::text
      and l.document_path is null
      and not exists (select 1 from public.licence_reviews r where r.licence_id = l.id)
  );
$$;

create or replace function private.can_read_licence_document(p_name text)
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
      and (l.doctor_id = (select auth.uid())
           or private.can_review_doctor(l.doctor_id)
           or private.is_licence_verifier(l.jurisdiction_code))
  );
$$;

-- Read model with authority and evidence.
drop view public.doctor_licence_overview;
create view public.doctor_licence_overview
with (security_invoker = true)
as
select
  l.id,
  l.doctor_id,
  l.licence_number,
  coalesce(a.name, l.licensing_body) as licensing_body,
  l.authority_id,
  a.registry_url as authority_registry_url,
  l.jurisdiction_code,
  l.issued_on,
  l.expires_on,
  l.document_path,
  l.submitted_at,
  l.submitted_by,
  private.licence_status(l.id) as status,
  r.decision as last_decision,
  r.method   as last_method,
  r.evidence_reference as last_evidence_reference,
  r.reason   as last_reason,
  r.reviewed_at as last_reviewed_at,
  r.reviewer_id as last_reviewer_id
from public.doctor_licences l
left join public.licensing_authorities a on a.id = l.authority_id
left join lateral (
  select rv.* from public.licence_reviews rv
  where rv.licence_id = l.id
  order by rv.reviewed_at desc, rv.id desc
  limit 1
) r on true;

grant select on public.doctor_licence_overview to authenticated;

-- -----------------------------------------------------------------------------
-- submit_doctor_licence: by the doctor, or an admin of one of the doctor's
-- hospitals. Submitting never verifies anything.
-- -----------------------------------------------------------------------------
create function public.submit_doctor_licence(
  p_doctor_id      uuid,
  p_authority_id   uuid,
  p_licence_number text,
  p_expires_on     date,
  p_issued_on      date default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_authority public.licensing_authorities%rowtype;
  v_id        uuid;
  v_tz        text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- The doctor themself (holding a doctor membership), or an admin of a
  -- hospital where they hold one.
  if not exists (
    select 1 from public.hospital_memberships m
    where m.user_id = p_doctor_id and m.role = 'doctor'
      and (p_doctor_id = v_uid or m.hospital_id in (select private.admin_hospital_ids()))
  ) then
    raise exception 'not_allowed_to_submit_licence' using errcode = '42501';
  end if;

  select * into v_authority from public.licensing_authorities where id = p_authority_id and active;
  if not found then
    raise exception 'authority_not_found' using errcode = '22023';
  end if;

  if char_length(coalesce(trim(p_licence_number), '')) not between 2 and 64
     or p_expires_on is null
     or (p_issued_on is not null and p_issued_on >= p_expires_on) then
    raise exception 'invalid_licence' using errcode = '22023';
  end if;

  select timezone into v_tz from public.jurisdictions where code = v_authority.jurisdiction_code;
  if p_expires_on < (now() at time zone coalesce(v_tz, 'UTC'))::date then
    raise exception 'licence_already_expired' using errcode = '22023';
  end if;

  insert into public.doctor_profiles (user_id) values (p_doctor_id) on conflict (user_id) do nothing;

  insert into public.doctor_licences (doctor_id, licence_number, licensing_body, authority_id, jurisdiction_code,
                                      issued_on, expires_on, submitted_by)
  values (p_doctor_id, trim(p_licence_number), v_authority.name, v_authority.id, v_authority.jurisdiction_code,
          p_issued_on, p_expires_on, v_uid)
  returning id into v_id;

  perform private.write_audit(
    'licence.submitted', 'doctor_licences', v_id, null, null,
    jsonb_build_object('doctor_id', p_doctor_id, 'authority_id', p_authority_id,
                       'on_behalf', p_doctor_id <> v_uid)
  );

  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- review_doctor_licence: the only way a licence becomes verified or rejected.
-- Only a verification officer for the licence's jurisdiction; never one's own.
-- -----------------------------------------------------------------------------
drop function public.review_doctor_licence(uuid, uuid, public.licence_review_decision,
                                           public.licence_verification_method, text);

create function public.review_doctor_licence(
  p_licence_id         uuid,
  p_decision           public.licence_review_decision,
  p_method             public.licence_verification_method default null,
  p_evidence_reference text default null,
  p_reason             text default null
)
returns public.licence_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_licence  public.doctor_licences%rowtype;
  v_previous public.licence_status;
  v_status   public.licence_status;
  v_tz       text;
begin
  -- Checked before the lookup so non-officers learn nothing about licence ids.
  if not private.is_licence_verifier() then
    raise exception 'not_licence_verifier' using errcode = '42501';
  end if;

  select * into v_licence from public.doctor_licences where id = p_licence_id for update;
  if not found or not private.is_licence_verifier(v_licence.jurisdiction_code) then
    raise exception 'licence_not_found' using errcode = '42501';
  end if;

  if v_licence.doctor_id = v_uid then
    raise exception 'cannot_review_own_licence' using errcode = '42501';
  end if;

  v_previous := private.licence_status(p_licence_id);

  if p_decision = 'verified' then
    if p_method is null then
      raise exception 'verification_method_required' using errcode = '22023';
    end if;
    if char_length(coalesce(trim(p_evidence_reference), '')) < 3 then
      raise exception 'verification_evidence_required' using errcode = '22023';
    end if;
    select timezone into v_tz from public.jurisdictions where code = v_licence.jurisdiction_code;
    if v_licence.expires_on < (now() at time zone coalesce(v_tz, 'UTC'))::date then
      raise exception 'licence_already_expired' using errcode = '22023';
    end if;
  elsif char_length(coalesce(trim(p_reason), '')) < 10 then
    raise exception 'rejection_reason_required' using errcode = '22023';
  end if;

  insert into public.licence_reviews (licence_id, reviewer_id, hospital_id, decision, method, evidence_reference, reason)
  values (p_licence_id, v_uid, null, p_decision,
          case when p_decision = 'verified' then p_method end,
          case when p_decision = 'verified' then trim(p_evidence_reference) end,
          nullif(trim(p_reason), ''));

  v_status := private.licence_status(p_licence_id);

  perform private.write_audit(
    'licence.' || p_decision::text, 'doctor_licences', p_licence_id, null, null,
    jsonb_build_object('doctor_id', v_licence.doctor_id, 'authority_id', v_licence.authority_id,
                       'method', p_method, 'evidence_reference', trim(p_evidence_reference),
                       'previous_status', v_previous, 'new_status', v_status)
  );

  -- The doctor and the administrators of every hospital they belong to.
  insert into public.notifications (user_id, type, payload)
  select distinct u.user_id, 'licence.' || p_decision::text,
         jsonb_build_object('licence_id', p_licence_id, 'doctor_id', v_licence.doctor_id)
  from (
    select v_licence.doctor_id as user_id
    union
    select ma.user_id
    from public.hospital_memberships md
    join public.hospital_memberships ma on ma.hospital_id = md.hospital_id and ma.role = 'admin' and ma.status = 'active'
    where md.user_id = v_licence.doctor_id and md.role = 'doctor'
  ) u;

  return v_status;
end;
$$;

-- -----------------------------------------------------------------------------
-- Verification officers' work queue (licences in their jurisdictions).
-- -----------------------------------------------------------------------------
create function public.get_licence_verification_queue(
  p_licence_id      uuid default null,
  p_include_reviewed boolean default false
)
returns table (
  licence_id             uuid,
  doctor_id              uuid,
  doctor_name            text,
  hospitals              text[],
  authority_name         text,
  authority_registry_url text,
  licence_number         text,
  jurisdiction_code      text,
  issued_on              date,
  expires_on             date,
  document_path          text,
  submitted_at           timestamptz,
  submitted_by_name      text,
  submitted_on_behalf    boolean,
  status                 public.licence_status
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not private.is_licence_verifier() then
    raise exception 'not_licence_verifier' using errcode = '42501';
  end if;

  return query
  select l.id, l.doctor_id, dp.full_name,
         coalesce((
           select array_agg(h.name order by h.name)
           from public.hospital_memberships m join public.hospitals h on h.id = m.hospital_id
           where m.user_id = l.doctor_id and m.role = 'doctor'
         ), '{}'::text[]),
         coalesce(a.name, l.licensing_body), a.registry_url, l.licence_number, l.jurisdiction_code::text,
         l.issued_on, l.expires_on, l.document_path, l.submitted_at, sp.full_name,
         l.submitted_by <> l.doctor_id, s.status
  from public.doctor_licences l
  join public.profiles dp on dp.id = l.doctor_id
  join public.profiles sp on sp.id = l.submitted_by
  left join public.licensing_authorities a on a.id = l.authority_id
  cross join lateral (select private.licence_status(l.id) as status) s
  where private.is_licence_verifier(l.jurisdiction_code)
    and (p_licence_id is null or l.id = p_licence_id)
    and (p_licence_id is not null or p_include_reviewed or s.status = 'pending')
  order by case when s.status = 'pending' then 0 else 1 end, l.submitted_at
  limit 500;
end;
$$;

-- -----------------------------------------------------------------------------
-- Managing verification officers (platform administrators only)
-- -----------------------------------------------------------------------------
create function public.grant_licence_verifier(p_email text, p_jurisdiction_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_user uuid;
  v_id   uuid;
begin
  if not private.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;
  if not exists (select 1 from public.jurisdictions where code = upper(p_jurisdiction_code)) then
    raise exception 'jurisdiction_not_found' using errcode = '22023';
  end if;

  select id into v_user from auth.users where lower(email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'user_not_found' using errcode = '22023';
  end if;
  -- Separation of duties: nobody appoints themself.
  if v_user = v_uid then
    raise exception 'cannot_grant_self' using errcode = '42501';
  end if;
  if exists (select 1 from public.licence_verifiers
             where user_id = v_user and jurisdiction_code = upper(p_jurisdiction_code) and revoked_at is null) then
    raise exception 'already_verifier' using errcode = '22023';
  end if;

  insert into public.licence_verifiers (user_id, jurisdiction_code, granted_by)
  values (v_user, upper(p_jurisdiction_code), v_uid)
  returning id into v_id;

  perform private.write_audit('licence_verifier.granted', 'licence_verifiers', v_id, null, null,
                              jsonb_build_object('user_id', v_user, 'jurisdiction_code', upper(p_jurisdiction_code)));

  insert into public.notifications (user_id, type, payload)
  values (v_user, 'licence_verifier.granted', jsonb_build_object('jurisdiction_code', upper(p_jurisdiction_code)));

  return v_id;
end;
$$;

create function public.revoke_licence_verifier(p_verifier_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.licence_verifiers%rowtype;
begin
  if not private.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;
  if char_length(coalesce(trim(p_reason), '')) < 5 then
    raise exception 'revocation_reason_required' using errcode = '22023';
  end if;

  update public.licence_verifiers
     set revoked_at = now(), revoked_by = (select auth.uid()), revoked_reason = trim(p_reason)
   where id = p_verifier_id and revoked_at is null
  returning * into v_row;
  if not found then
    raise exception 'verifier_not_found' using errcode = '22023';
  end if;

  perform private.write_audit('licence_verifier.revoked', 'licence_verifiers', v_row.id, null, null,
                              jsonb_build_object('user_id', v_row.user_id, 'jurisdiction_code', v_row.jurisdiction_code,
                                                 'reason', trim(p_reason)));
end;
$$;

-- -----------------------------------------------------------------------------
-- Expiry: status is derived (access ends exactly at expiry); this job records
-- each expiry once in the audit log and tells the doctor and their hospitals.
-- -----------------------------------------------------------------------------
create function private.record_licence_expiries()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_licence record;
  v_count   integer := 0;
begin
  for v_licence in
    select l.id, l.doctor_id, l.expires_on
    from public.doctor_licences l
    where l.expires_on < current_date + 1
      and private.licence_status(l.id) = 'expired'
      and not exists (
        select 1 from public.audit_logs a
        where a.entity = 'doctor_licences' and a.entity_id = l.id and a.action = 'licence.expired'
      )
  loop
    perform private.write_audit('licence.expired', 'doctor_licences', v_licence.id, null, null,
                                jsonb_build_object('doctor_id', v_licence.doctor_id,
                                                   'expires_on', v_licence.expires_on,
                                                   'previous_status', 'verified', 'new_status', 'expired'));
    insert into public.notifications (user_id, type, payload)
    select distinct u.user_id, 'licence.expired', jsonb_build_object('licence_id', v_licence.id, 'doctor_id', v_licence.doctor_id)
    from (
      select v_licence.doctor_id as user_id
      union
      select ma.user_id
      from public.hospital_memberships md
      join public.hospital_memberships ma on ma.hospital_id = md.hospital_id and ma.role = 'admin' and ma.status = 'active'
      where md.user_id = v_licence.doctor_id and md.role = 'doctor'
    ) u;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('record-licence-expiries', '10 0 * * *', $$select private.record_licence_expiries()$$);

-- -----------------------------------------------------------------------------
-- Roles for routing: add the verification workspace.
-- -----------------------------------------------------------------------------
create or replace function public.get_my_roles()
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
    ), '[]'::jsonb),
    'licence_verifier_jurisdictions', coalesce((
      select jsonb_agg(v.jurisdiction_code order by v.jurisdiction_code)
      from public.licence_verifiers v
      where v.user_id = (select auth.uid()) and v.revoked_at is null
    ), '[]'::jsonb)
  )
  where (select auth.uid()) is not null;
$$;

-- -----------------------------------------------------------------------------
-- D21: link codes without modulo bias (rejection sampling over random bytes).
-- -----------------------------------------------------------------------------
create or replace function private.random_code(p_length integer)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_size     constant integer := 31;
  v_limit    constant integer := 256 - (256 % 31); -- 248: bytes >= this are discarded
  v_bytes    bytea;
  v_byte     integer;
  v_out      text := '';
begin
  while char_length(v_out) < p_length loop
    v_bytes := extensions.gen_random_bytes(p_length * 2);
    for i in 0 .. length(v_bytes) - 1 loop
      v_byte := get_byte(v_bytes, i);
      if v_byte < v_limit then
        v_out := v_out || substr(v_alphabet, (v_byte % v_size) + 1, 1);
        exit when char_length(v_out) = p_length;
      end if;
    end loop;
  end loop;
  return v_out;
end;
$$;

-- -----------------------------------------------------------------------------
-- D21: failed and rate-limited claims are audited.
-- -----------------------------------------------------------------------------
create or replace function public.claim_patient_record(p_code text, p_date_of_birth date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_link     public.patient_link_codes%rowtype;
  v_failures integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if private.current_patient_id() is not null then
    return jsonb_build_object('ok', false, 'error', 'already_has_record');
  end if;

  select count(*) into v_failures from public.patient_link_attempts
  where user_id = v_uid and not succeeded and attempted_at > now() - interval '1 hour';
  if v_failures >= 5 then
    perform private.write_audit('patient.link_claim_rate_limited', 'patient_link_codes', null);
    return jsonb_build_object('ok', false, 'error', 'too_many_attempts');
  end if;

  select l.* into v_link
  from public.patient_link_codes l
  join public.patient_profiles p on p.id = l.patient_id
  where l.code_hash = private.hash_link_code(coalesce(p_code, ''))
    and l.used_at is null and l.revoked_at is null and l.expires_at > now()
    and p.user_id is null and p.date_of_birth = p_date_of_birth
  for update of l;

  if not found then
    insert into public.patient_link_attempts (user_id, succeeded) values (v_uid, false);
    perform private.write_audit('patient.link_claim_failed', 'patient_link_codes', null);
    return jsonb_build_object('ok', false, 'error', 'invalid_link_code');
  end if;

  update public.patient_profiles set user_id = v_uid where id = v_link.patient_id;
  update public.patient_link_codes set used_at = now(), used_by = v_uid where id = v_link.id;
  insert into public.patient_link_attempts (user_id, succeeded) values (v_uid, true);

  perform private.write_audit('patient.record_claimed', 'patient_profiles', v_link.patient_id,
                              v_link.hospital_id, v_link.patient_id);

  return jsonb_build_object('ok', true, 'patient_id', v_link.patient_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- D20: existing-patient lookup is rate-limited and failures are audited.
-- Returns a status instead of raising so failed attempts are kept.
-- -----------------------------------------------------------------------------
create table public.patient_lookup_attempts (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete restrict,
  hospital_id  uuid not null references public.hospitals (id) on delete restrict,
  succeeded    boolean not null,
  attempted_at timestamptz not null default now()
);

create index patient_lookup_attempts_user_idx on public.patient_lookup_attempts (user_id, attempted_at desc);
create index patient_lookup_attempts_hospital_idx on public.patient_lookup_attempts (hospital_id);

create trigger patient_lookup_attempts_append_only
  before update or delete on public.patient_lookup_attempts
  for each row execute function private.forbid_modification();

-- No client access at all; only register_existing_patient() writes it.
alter table public.patient_lookup_attempts enable row level security;

drop function public.register_existing_patient(uuid, text, date, text);

create function public.register_existing_patient(
  p_hospital_id   uuid,
  p_record_number text,
  p_date_of_birth date,
  p_hospital_mrn  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_patient  public.patient_profiles%rowtype;
  v_hname    text;
  v_failures integer;
  v_number   text := upper(trim(coalesce(p_record_number, '')));
begin
  if not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  select name into v_hname from public.hospitals where id = p_hospital_id and status = 'active';
  if v_hname is null then
    raise exception 'hospital_not_active' using errcode = '22023';
  end if;

  select count(*) into v_failures from public.patient_lookup_attempts
  where user_id = v_uid and not succeeded and attempted_at > now() - interval '1 hour';
  if v_failures >= 10 then
    perform private.write_audit('patient.lookup_rate_limited', 'patient_profiles', null, p_hospital_id);
    return jsonb_build_object('ok', false, 'error', 'too_many_attempts');
  end if;

  select * into v_patient from public.patient_profiles
  where record_number = v_number and date_of_birth = p_date_of_birth;
  if not found then
    insert into public.patient_lookup_attempts (user_id, hospital_id, succeeded) values (v_uid, p_hospital_id, false);
    -- The attempted number is kept for investigating enumeration; it is not health data.
    perform private.write_audit('patient.lookup_failed', 'patient_profiles', null, p_hospital_id, null,
                                jsonb_build_object('record_number_attempted', left(v_number, 20)));
    return jsonb_build_object('ok', false, 'error', 'patient_not_found');
  end if;

  insert into public.patient_lookup_attempts (user_id, hospital_id, succeeded) values (v_uid, p_hospital_id, true);

  if private.is_registered_at(v_patient.id, p_hospital_id) then
    return jsonb_build_object('ok', false, 'error', 'already_registered');
  end if;

  insert into public.hospital_patient_registrations (hospital_id, patient_id, hospital_mrn, registered_by)
  values (p_hospital_id, v_patient.id, nullif(trim(p_hospital_mrn), ''), v_uid);

  -- Patients are told whenever a hospital registers them.
  if v_patient.user_id is not null then
    insert into public.notifications (user_id, type, payload)
    values (v_patient.user_id, 'patient.registered_at_hospital',
            jsonb_build_object('hospital_id', p_hospital_id, 'hospital_name', v_hname));
  end if;

  return jsonb_build_object('ok', true, 'patient_id', v_patient.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Function privileges
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.submit_doctor_licence(uuid, uuid, text, date, date) from public, anon;
revoke execute on function public.review_doctor_licence(uuid, public.licence_review_decision, public.licence_verification_method, text, text) from public, anon;
revoke execute on function public.get_licence_verification_queue(uuid, boolean) from public, anon;
revoke execute on function public.grant_licence_verifier(text, text) from public, anon;
revoke execute on function public.revoke_licence_verifier(uuid, text) from public, anon;
revoke execute on function public.register_existing_patient(uuid, text, date, text) from public, anon;

grant execute on function public.submit_doctor_licence(uuid, uuid, text, date, date) to authenticated;
grant execute on function public.review_doctor_licence(uuid, public.licence_review_decision, public.licence_verification_method, text, text) to authenticated;
grant execute on function public.get_licence_verification_queue(uuid, boolean) to authenticated;
grant execute on function public.grant_licence_verifier(text, text) to authenticated;
grant execute on function public.revoke_licence_verifier(uuid, text) to authenticated;
grant execute on function public.register_existing_patient(uuid, text, date, text) to authenticated;

-- The expiry job runs as the database owner only.
revoke execute on function private.record_licence_expiries() from authenticated;
