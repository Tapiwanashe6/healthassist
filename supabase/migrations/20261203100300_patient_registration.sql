-- =============================================================================
-- Phase 2 · Migration 3: hospital patient registration, record numbers and
-- account linking. D17, D20, D21.
--
-- * Every patient record gets a human-readable HealthAssist record number
--   (e.g. HA-7K3M9QP2) the patient can present at any hospital.
-- * A hospital registers either a NEW record (patient may have no account) or
--   an EXISTING one, identified by record number + date of birth.
-- * A record without an account is linked to one only with a single-use link
--   code, issued by staff after an in-person identity check and stored hashed.
-- =============================================================================

-- Unambiguous alphabet: no 0/O, 1/I/L.
create function private.random_code(p_length integer)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_bytes bytea := extensions.gen_random_bytes(p_length);
  v_out   text := '';
begin
  for i in 0 .. p_length - 1 loop
    v_out := v_out || substr(v_alphabet, (get_byte(v_bytes, i) % length(v_alphabet)) + 1, 1);
  end loop;
  return v_out;
end;
$$;

-- SECURITY DEFINER so the uniqueness check sees every record, not only the
-- rows the inserting user can read.
create function private.new_record_number()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_candidate text;
begin
  loop
    v_candidate := 'HA-' || private.random_code(8);
    exit when not exists (select 1 from public.patient_profiles where record_number = v_candidate);
  end loop;
  return v_candidate;
end;
$$;

alter table public.patient_profiles
  add column record_number text,
  add column phone text check (char_length(phone) <= 32);

update public.patient_profiles set record_number = private.new_record_number() where record_number is null;

alter table public.patient_profiles
  alter column record_number set not null,
  alter column record_number set default private.new_record_number(),
  add constraint patient_profiles_record_number_format check (record_number ~ '^HA-[2-9A-HJKMNP-Z]{8}$'),
  add constraint patient_profiles_record_number_key unique (record_number);

-- The record number is an identifier and never changes.
create function private.guard_patient_identifiers()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.record_number is distinct from old.record_number or new.id is distinct from old.id then
    raise exception 'Patient identifiers cannot change' using errcode = 'P0001';
  end if;
  if old.user_id is not null and new.user_id is distinct from old.user_id then
    raise exception 'A linked account cannot be changed' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger patient_profiles_guard_identifiers
  before update on public.patient_profiles
  for each row execute function private.guard_patient_identifiers();

grant insert (phone) on public.patient_profiles to authenticated;
grant update (phone) on public.patient_profiles to authenticated;

-- -----------------------------------------------------------------------------
-- Hospital registrations: which hospitals hold a record for a patient.
-- -----------------------------------------------------------------------------
create table public.hospital_patient_registrations (
  id            uuid primary key default gen_random_uuid(),
  hospital_id   uuid not null references public.hospitals (id) on delete restrict,
  patient_id    uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_mrn  text check (char_length(hospital_mrn) between 1 and 64),
  registered_by uuid not null references public.profiles (id),
  registered_at timestamptz not null default now(),
  unique (hospital_id, patient_id),
  unique (hospital_id, hospital_mrn)
);

create index hospital_patient_registrations_patient_idx on public.hospital_patient_registrations (patient_id);
create index hospital_patient_registrations_registered_by_idx on public.hospital_patient_registrations (registered_by);

create trigger hospital_patient_registrations_append_only
  before update or delete on public.hospital_patient_registrations
  for each row execute function private.forbid_modification();

create function private.is_registered_at(p_patient_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.hospital_patient_registrations r
    where r.patient_id = p_patient_id and r.hospital_id = p_hospital_id
  );
$$;

create function private.admin_can_see_patient(p_patient_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.hospital_patient_registrations r
    where r.patient_id = p_patient_id and r.hospital_id in (select private.admin_hospital_ids())
  );
$$;

alter table public.hospital_patient_registrations enable row level security;
grant select on public.hospital_patient_registrations to authenticated;

create policy registrations_read_patient on public.hospital_patient_registrations
  for select to authenticated
  using (patient_id = (select private.current_patient_id()));

create policy registrations_read_hospital_admin on public.hospital_patient_registrations
  for select to authenticated
  using (hospital_id in (select private.admin_hospital_ids()));

create policy registrations_read_doctor on public.hospital_patient_registrations
  for select to authenticated
  using (hospital_id in (select private.doctor_hospital_ids()));

-- -----------------------------------------------------------------------------
-- Hospital admin visibility of patient identity now follows registration
-- (replaces the Phase 1 care-assignment rule).
-- -----------------------------------------------------------------------------
drop policy patient_profiles_read_hospital_admin on public.patient_profiles;

create policy patient_profiles_read_hospital_admin on public.patient_profiles
  for select to authenticated
  using (private.admin_can_see_patient(id));

-- Admins maintain demographics only while no account is linked; once linked,
-- the patient owns their own details.
create policy patient_profiles_update_hospital_admin on public.patient_profiles
  for update to authenticated
  using (user_id is null and private.admin_can_see_patient(id))
  with check (user_id is null and private.admin_can_see_patient(id));

create trigger audit_hospital_patient_registrations after insert on public.hospital_patient_registrations
  for each row execute function private.audit_row_change();

-- Care assignments require the patient to be registered at that hospital.
drop policy care_assignments_insert_hospital_admin on public.care_assignments;

create policy care_assignments_insert_hospital_admin on public.care_assignments
  for insert to authenticated
  with check (
    (select private.is_hospital_admin(hospital_id))
    and assigned_by = (select auth.uid())
    and private.is_registered_at(patient_id, hospital_id)
    and exists (
      select 1 from public.hospital_memberships m
      where m.user_id = care_assignments.doctor_id
        and m.hospital_id = care_assignments.hospital_id
        and m.role = 'doctor'
        and m.status = 'active'
    )
  );

-- Existing Phase 1 data: register patients that already had care assignments.
insert into public.hospital_patient_registrations (hospital_id, patient_id, registered_by, registered_at)
select distinct on (c.hospital_id, c.patient_id) c.hospital_id, c.patient_id, coalesce(c.assigned_by, c.doctor_id), c.created_at
from public.care_assignments c
order by c.hospital_id, c.patient_id, c.created_at
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- register_new_patient: a record created by a hospital (no account needed).
-- -----------------------------------------------------------------------------
create function public.register_new_patient(
  p_hospital_id                    uuid,
  p_full_name                      text,
  p_date_of_birth                  date,
  p_sex_at_birth                   public.sex_at_birth,
  p_phone                          text default null,
  p_hospital_mrn                   text default null,
  p_emergency_contact_name         text default null,
  p_emergency_contact_phone        text default null,
  p_emergency_contact_relationship text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := (select auth.uid());
  v_hospital   public.hospitals%rowtype;
  v_patient_id uuid;
begin
  select * into v_hospital from public.hospitals where id = p_hospital_id;
  if not found or not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  if v_hospital.status <> 'active' then
    raise exception 'hospital_not_active' using errcode = '22023';
  end if;
  if char_length(coalesce(trim(p_full_name), '')) < 2 then
    raise exception 'full_name_required' using errcode = '22023';
  end if;
  if p_date_of_birth is null or p_date_of_birth > current_date then
    raise exception 'invalid_date_of_birth' using errcode = '22023';
  end if;

  insert into public.patient_profiles (
    user_id, full_name, date_of_birth, sex_at_birth, phone, jurisdiction_code, created_by,
    emergency_contact_name, emergency_contact_phone, emergency_contact_relationship
  ) values (
    null, trim(p_full_name), p_date_of_birth, p_sex_at_birth, nullif(trim(p_phone), ''),
    v_hospital.jurisdiction_code, v_uid,
    nullif(trim(p_emergency_contact_name), ''), nullif(trim(p_emergency_contact_phone), ''),
    nullif(trim(p_emergency_contact_relationship), '')
  )
  returning id into v_patient_id;

  insert into public.hospital_patient_registrations (hospital_id, patient_id, hospital_mrn, registered_by)
  values (p_hospital_id, v_patient_id, nullif(trim(p_hospital_mrn), ''), v_uid);

  return v_patient_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- register_existing_patient: an existing HealthAssist record joins a hospital.
-- Requires record number AND date of birth; one generic error otherwise.
-- -----------------------------------------------------------------------------
create function public.register_existing_patient(
  p_hospital_id   uuid,
  p_record_number text,
  p_date_of_birth date,
  p_hospital_mrn  text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_patient public.patient_profiles%rowtype;
  v_hname   text;
begin
  if not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  select name into v_hname from public.hospitals where id = p_hospital_id and status = 'active';
  if v_hname is null then
    raise exception 'hospital_not_active' using errcode = '22023';
  end if;

  select * into v_patient from public.patient_profiles
  where record_number = upper(trim(p_record_number)) and date_of_birth = p_date_of_birth;
  if not found then
    raise exception 'patient_not_found' using errcode = '22023';
  end if;

  if private.is_registered_at(v_patient.id, p_hospital_id) then
    raise exception 'already_registered' using errcode = '22023';
  end if;

  insert into public.hospital_patient_registrations (hospital_id, patient_id, hospital_mrn, registered_by)
  values (p_hospital_id, v_patient.id, nullif(trim(p_hospital_mrn), ''), v_uid);

  -- Patients are told whenever a hospital registers them.
  if v_patient.user_id is not null then
    insert into public.notifications (user_id, type, payload)
    values (v_patient.user_id, 'patient.registered_at_hospital',
            jsonb_build_object('hospital_id', p_hospital_id, 'hospital_name', v_hname));
  end if;

  return v_patient.id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Account linking with single-use, hashed link codes.
-- -----------------------------------------------------------------------------
create table public.patient_link_codes (
  id          uuid primary key default gen_random_uuid(),
  patient_id  uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id uuid not null references public.hospitals (id) on delete restrict,
  code_hash   text not null unique,
  issued_by   uuid not null references public.profiles (id),
  issued_at   timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '14 days',
  used_at     timestamptz,
  used_by     uuid references public.profiles (id),
  revoked_at  timestamptz
);

create index patient_link_codes_patient_idx on public.patient_link_codes (patient_id);
create index patient_link_codes_hospital_idx on public.patient_link_codes (hospital_id);

create table public.patient_link_attempts (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete restrict,
  succeeded    boolean not null,
  attempted_at timestamptz not null default now()
);

create index patient_link_attempts_user_idx on public.patient_link_attempts (user_id, attempted_at desc);

create trigger patient_link_attempts_append_only
  before update or delete on public.patient_link_attempts
  for each row execute function private.forbid_modification();

alter table public.patient_link_codes enable row level security;
alter table public.patient_link_attempts enable row level security;

-- Admins see issuance metadata (never the code, only its hash).
grant select (id, patient_id, hospital_id, issued_by, issued_at, expires_at, used_at, revoked_at)
  on public.patient_link_codes to authenticated;
create policy link_codes_read_hospital_admin on public.patient_link_codes
  for select to authenticated
  using (hospital_id in (select private.admin_hospital_ids()));

create function private.hash_link_code(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');
$$;

-- Returns the code once; it is never stored in plain text.
create function public.issue_patient_link_code(p_patient_id uuid, p_hospital_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if not private.is_hospital_admin(p_hospital_id) or not private.is_registered_at(p_patient_id, p_hospital_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.patient_profiles where id = p_patient_id and user_id is not null) then
    raise exception 'already_linked' using errcode = '22023';
  end if;

  update public.patient_link_codes
     set revoked_at = now()
   where patient_id = p_patient_id and used_at is null and revoked_at is null;

  v_code := private.random_code(10);
  insert into public.patient_link_codes (patient_id, hospital_id, code_hash, issued_by)
  values (p_patient_id, p_hospital_id, private.hash_link_code(v_code), (select auth.uid()));

  perform private.write_audit('patient.link_code_issued', 'patient_profiles', p_patient_id, p_hospital_id, p_patient_id);

  return substr(v_code, 1, 5) || '-' || substr(v_code, 6, 5);
end;
$$;

-- Returns a status instead of raising, so failed attempts are recorded and
-- rate-limited (5 failures per hour per account).
create function public.claim_patient_record(p_code text, p_date_of_birth date)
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
-- Function privileges
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.register_new_patient(uuid, text, date, public.sex_at_birth, text, text, text, text, text) from public, anon;
revoke execute on function public.register_existing_patient(uuid, text, date, text) from public, anon;
revoke execute on function public.issue_patient_link_code(uuid, uuid) from public, anon;
revoke execute on function public.claim_patient_record(text, date) from public, anon;

grant execute on function public.register_new_patient(uuid, text, date, public.sex_at_birth, text, text, text, text, text) to authenticated;
grant execute on function public.register_existing_patient(uuid, text, date, text) to authenticated;
grant execute on function public.issue_patient_link_code(uuid, uuid) to authenticated;
grant execute on function public.claim_patient_record(text, date) to authenticated;
