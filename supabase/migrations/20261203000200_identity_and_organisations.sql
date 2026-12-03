-- =============================================================================
-- Phase 1 · Migration 2: jurisdictions, identity, hospitals, memberships,
-- doctor profiles and care assignments. ARCHITECTURE.md §3, §4, §6.1.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Jurisdictions (country configuration, Rwanda first)
-- -----------------------------------------------------------------------------
create table public.jurisdictions (
  code                      char(2) primary key check (code ~ '^[A-Z]{2}$'),
  name                      text not null,
  default_locale            text not null,
  supported_locales         text[] not null,
  timezone                  text not null,
  licensing_body            text,
  data_protection_authority text,
  active                    boolean not null default true,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint jurisdictions_default_locale_supported
    check (default_locale = any (supported_locales))
);

create trigger jurisdictions_set_updated_at
  before update on public.jurisdictions
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Profiles: one per auth user (account-level identity, not clinical identity)
-- -----------------------------------------------------------------------------
create table public.profiles (
  id                uuid primary key references auth.users (id) on delete restrict,
  full_name         text not null default '' check (char_length(full_name) <= 200),
  phone             text check (char_length(phone) <= 32),
  preferred_locale  text not null default 'en' check (preferred_locale in ('en', 'rw')),
  jurisdiction_code char(2) not null default 'RW' references public.jurisdictions (code),
  is_platform_admin boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index profiles_jurisdiction_code_idx on public.profiles (jurisdiction_code);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Hospitals and departments
-- -----------------------------------------------------------------------------
create table public.hospitals (
  id                        uuid primary key default gen_random_uuid(),
  name                      text not null check (char_length(name) between 2 and 200),
  slug                      text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  jurisdiction_code         char(2) not null references public.jurisdictions (code),
  status                    public.hospital_status not null default 'pending',
  -- How long a chart access session lasts (ARCHITECTURE §5.3).
  access_session_minutes    integer not null default 480 check (access_session_minutes between 15 and 1440),
  emergency_session_minutes integer not null default 60 check (emergency_session_minutes between 15 and 240),
  verified_at               timestamptz,
  verified_by               uuid references public.profiles (id),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint hospitals_active_requires_verification
    check (status <> 'active' or verified_at is not null)
);

create index hospitals_jurisdiction_code_idx on public.hospitals (jurisdiction_code);
create index hospitals_status_idx on public.hospitals (status);

create trigger hospitals_set_updated_at
  before update on public.hospitals
  for each row execute function private.set_updated_at();

create table public.departments (
  id          uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals (id) on delete restrict,
  name        text not null check (char_length(name) between 2 and 120),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (hospital_id, name)
);

create index departments_hospital_id_idx on public.departments (hospital_id);

create trigger departments_set_updated_at
  before update on public.departments
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Emergency resources: a phone number is shown only once verified (D10)
-- -----------------------------------------------------------------------------
create table public.emergency_resources (
  id                uuid primary key default gen_random_uuid(),
  jurisdiction_code char(2) not null references public.jurisdictions (code),
  hospital_id       uuid references public.hospitals (id),
  label             text not null,
  phone             text,
  -- Locale code → instruction text, e.g. {"en": "...", "rw": "..."}
  instructions      jsonb not null default '{}'::jsonb check (jsonb_typeof(instructions) = 'object'),
  verified_at       timestamptz,
  verified_by       uuid references public.profiles (id),
  source            text,
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint emergency_resources_verification_complete
    check (verified_at is null or (verified_by is not null and source is not null))
);

create index emergency_resources_jurisdiction_idx on public.emergency_resources (jurisdiction_code);
create index emergency_resources_hospital_idx on public.emergency_resources (hospital_id);

create trigger emergency_resources_set_updated_at
  before update on public.emergency_resources
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Patient profiles (clinical identity).
-- `id` is the patient identifier used by every clinical table. `user_id` is
-- nullable so a hospital can register a patient who has no account yet; the
-- account can be linked later.
-- -----------------------------------------------------------------------------
create table public.patient_profiles (
  id                             uuid primary key default gen_random_uuid(),
  user_id                        uuid unique references public.profiles (id) on delete restrict,
  full_name                      text not null check (char_length(full_name) between 1 and 200),
  date_of_birth                  date check (date_of_birth <= current_date and date_of_birth >= date '1900-01-01'),
  sex_at_birth                   public.sex_at_birth,
  national_id_hash               text,
  emergency_contact_name         text check (char_length(emergency_contact_name) <= 200),
  emergency_contact_phone        text check (char_length(emergency_contact_phone) <= 32),
  emergency_contact_relationship text check (char_length(emergency_contact_relationship) <= 60),
  jurisdiction_code              char(2) not null default 'RW' references public.jurisdictions (code),
  created_by                     uuid references public.profiles (id),
  created_at                     timestamptz not null default now(),
  updated_at                     timestamptz not null default now()
);

create index patient_profiles_jurisdiction_idx on public.patient_profiles (jurisdiction_code);
create index patient_profiles_created_by_idx on public.patient_profiles (created_by);

create trigger patient_profiles_set_updated_at
  before update on public.patient_profiles
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Hospital memberships: the authority for admin and doctor roles (§4)
-- -----------------------------------------------------------------------------
create table public.hospital_memberships (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete restrict,
  hospital_id   uuid not null references public.hospitals (id) on delete restrict,
  department_id uuid references public.departments (id),
  role          public.membership_role not null,
  status        public.membership_status not null default 'invited',
  invited_by    uuid references public.profiles (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, hospital_id, role)
);

create index hospital_memberships_user_idx on public.hospital_memberships (user_id);
create index hospital_memberships_hospital_idx on public.hospital_memberships (hospital_id, role, status);
create index hospital_memberships_department_idx on public.hospital_memberships (department_id);

create trigger hospital_memberships_set_updated_at
  before update on public.hospital_memberships
  for each row execute function private.set_updated_at();

-- A membership's department must belong to the same hospital.
create function private.check_membership_department()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.department_id is not null and not exists (
    select 1 from public.departments d
    where d.id = new.department_id and d.hospital_id = new.hospital_id
  ) then
    raise exception 'Department does not belong to this hospital' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger hospital_memberships_check_department
  before insert or update of department_id, hospital_id on public.hospital_memberships
  for each row execute function private.check_membership_department();

-- -----------------------------------------------------------------------------
-- Doctor profiles: clinical access requires license_verified_at (§4)
-- -----------------------------------------------------------------------------
create table public.doctor_profiles (
  user_id             uuid primary key references public.profiles (id) on delete restrict,
  license_number      text not null check (char_length(license_number) between 2 and 64),
  licensing_body      text not null check (char_length(licensing_body) between 2 and 200),
  specialty           text check (char_length(specialty) <= 120),
  license_verified_at timestamptz,
  license_verified_by uuid references public.profiles (id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint doctor_profiles_verification_complete
    check ((license_verified_at is null) = (license_verified_by is null))
);

create index doctor_profiles_verified_by_idx on public.doctor_profiles (license_verified_by);

create trigger doctor_profiles_set_updated_at
  before update on public.doctor_profiles
  for each row execute function private.set_updated_at();

-- Changing the license details clears verification: a new license must be
-- verified again before clinical access resumes.
create function private.reset_license_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.license_number, new.licensing_body) is distinct from (old.license_number, old.licensing_body)
     and (new.license_verified_at, new.license_verified_by) is not distinct from (old.license_verified_at, old.license_verified_by)
  then
    new.license_verified_at := null;
    new.license_verified_by := null;
  end if;
  return new;
end;
$$;

create trigger doctor_profiles_reset_verification
  before update on public.doctor_profiles
  for each row execute function private.reset_license_verification();

-- -----------------------------------------------------------------------------
-- Care assignments: an active care relationship between doctor and patient
-- at a hospital. Required before a doctor can open a chart (§5.3).
-- -----------------------------------------------------------------------------
create table public.care_assignments (
  id          uuid primary key default gen_random_uuid(),
  patient_id  uuid not null references public.patient_profiles (id) on delete restrict,
  doctor_id   uuid not null references public.doctor_profiles (user_id) on delete restrict,
  hospital_id uuid not null references public.hospitals (id) on delete restrict,
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz,
  assigned_by uuid references public.profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint care_assignments_valid_period check (ends_at is null or ends_at > starts_at)
);

create index care_assignments_patient_idx on public.care_assignments (patient_id);
create index care_assignments_doctor_idx on public.care_assignments (doctor_id, hospital_id);
create index care_assignments_hospital_idx on public.care_assignments (hospital_id);
create index care_assignments_assigned_by_idx on public.care_assignments (assigned_by);

create trigger care_assignments_set_updated_at
  before update on public.care_assignments
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- New auth user → profile row. Roles are never taken from user metadata.
-- -----------------------------------------------------------------------------
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_locale text := coalesce(new.raw_user_meta_data ->> 'preferred_locale', 'en');
begin
  if v_locale not in ('en', 'rw') then
    v_locale := 'en';
  end if;

  insert into public.profiles (id, full_name, preferred_locale)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 200),
    v_locale
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();
