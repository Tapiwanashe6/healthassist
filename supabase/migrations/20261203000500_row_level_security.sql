-- =============================================================================
-- Phase 1 · Migration 5: privileges and Row Level Security. ARCHITECTURE §6.6.
--
-- Two layers, both required:
-- 1. Privileges decide WHICH operations and columns a role may touch at all.
--    Writes that must be audited (consents, access sessions, audit log) have
--    no privileges and go through the SECURITY DEFINER functions instead.
-- 2. RLS policies decide WHICH ROWS.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Start from nothing. Supabase grants broad defaults on public tables; revoke
-- them and stop future tables from inheriting them, so every later migration
-- must grant explicitly.
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;

-- -----------------------------------------------------------------------------
-- Enable RLS on every table
-- -----------------------------------------------------------------------------
alter table public.jurisdictions            enable row level security;
alter table public.emergency_resources      enable row level security;
alter table public.profiles                 enable row level security;
alter table public.patient_profiles         enable row level security;
alter table public.hospitals                enable row level security;
alter table public.departments              enable row level security;
alter table public.hospital_memberships     enable row level security;
alter table public.doctor_profiles          enable row level security;
alter table public.care_assignments         enable row level security;
alter table public.consent_policies         enable row level security;
alter table public.policy_acceptances       enable row level security;
alter table public.sharing_consents         enable row level security;
alter table public.sharing_consent_items    enable row level security;
alter table public.record_access_sessions   enable row level security;
alter table public.emergency_access_reviews enable row level security;
alter table public.audit_logs               enable row level security;
alter table public.notifications            enable row level security;

-- =============================================================================
-- Reference data
-- =============================================================================

-- Jurisdictions and published legal texts are public (needed before sign-up).
grant select on public.jurisdictions to anon, authenticated;
create policy jurisdictions_read on public.jurisdictions
  for select to anon, authenticated
  using (active or (select private.is_platform_admin()));

grant select on public.consent_policies to anon, authenticated;
create policy consent_policies_read on public.consent_policies
  for select to anon, authenticated
  using (true);

grant select on public.emergency_resources to authenticated;
create policy emergency_resources_read on public.emergency_resources
  for select to authenticated
  using (active or (select private.is_platform_admin()));

-- =============================================================================
-- Profiles
-- =============================================================================
grant select on public.profiles to authenticated;
grant update (full_name, phone, preferred_locale) on public.profiles to authenticated;

create policy profiles_read_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

create policy profiles_read_platform_admin on public.profiles
  for select to authenticated
  using ((select private.is_platform_admin()));

-- Hospital admins see the account profiles of their own hospital's members.
create policy profiles_read_hospital_admin on public.profiles
  for select to authenticated
  using (exists (
    select 1 from public.hospital_memberships m
    where m.user_id = profiles.id
      and m.hospital_id in (select private.admin_hospital_ids())
  ));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- =============================================================================
-- Patient profiles
-- =============================================================================
grant select on public.patient_profiles to authenticated;
grant insert (user_id, full_name, date_of_birth, sex_at_birth,
              emergency_contact_name, emergency_contact_phone, emergency_contact_relationship,
              jurisdiction_code, created_by)
  on public.patient_profiles to authenticated;
grant update (full_name, date_of_birth, sex_at_birth,
              emergency_contact_name, emergency_contact_phone, emergency_contact_relationship)
  on public.patient_profiles to authenticated;

create policy patient_profiles_read_own on public.patient_profiles
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Doctors: patients they currently have a care relationship with at a hospital
-- where they hold clinical access.
create policy patient_profiles_read_treating_doctor on public.patient_profiles
  for select to authenticated
  using (exists (
    select 1 from public.care_assignments c
    where c.patient_id = patient_profiles.id
      and c.doctor_id = (select auth.uid())
      and c.starts_at <= now()
      and (c.ends_at is null or c.ends_at > now())
      and private.is_active_doctor_at(c.hospital_id)
  ));

-- Hospital admins: identity of patients registered in care at their hospital.
-- (No clinical data: that lives in other tables they cannot read, D4.)
create policy patient_profiles_read_hospital_admin on public.patient_profiles
  for select to authenticated
  using (exists (
    select 1 from public.care_assignments c
    where c.patient_id = patient_profiles.id
      and c.hospital_id in (select private.admin_hospital_ids())
  ));

-- Self-registration: one patient profile per account, created for oneself.
create policy patient_profiles_insert_self on public.patient_profiles
  for insert to authenticated
  with check (user_id = (select auth.uid()) and created_by = (select auth.uid()));

create policy patient_profiles_update_own on public.patient_profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- =============================================================================
-- Hospitals & departments
-- =============================================================================
grant select on public.hospitals to authenticated;
grant insert (name, slug, jurisdiction_code) on public.hospitals to authenticated;
grant update (name) on public.hospitals to authenticated;

create policy hospitals_read on public.hospitals
  for select to authenticated
  using (
    status = 'active'
    or (select private.is_platform_admin())
    or (select private.is_hospital_admin(id))
  );

-- New hospitals start as 'pending'; verification happens through a Phase 2
-- platform-admin function.
create policy hospitals_insert_platform_admin on public.hospitals
  for insert to authenticated
  with check ((select private.is_platform_admin()) and status = 'pending');

create policy hospitals_update_admins on public.hospitals
  for update to authenticated
  using ((select private.is_platform_admin()) or (select private.is_hospital_admin(id)))
  with check ((select private.is_platform_admin()) or (select private.is_hospital_admin(id)));

grant select on public.departments to authenticated;
grant insert (hospital_id, name, active) on public.departments to authenticated;
grant update (name, active) on public.departments to authenticated;

create policy departments_read on public.departments
  for select to authenticated
  using (
    exists (select 1 from public.hospitals h where h.id = departments.hospital_id and h.status = 'active')
    or (select private.is_hospital_admin(hospital_id))
    or (select private.is_platform_admin())
  );

create policy departments_write_hospital_admin on public.departments
  for insert to authenticated
  with check ((select private.is_hospital_admin(hospital_id)));

create policy departments_update_hospital_admin on public.departments
  for update to authenticated
  using ((select private.is_hospital_admin(hospital_id)))
  with check ((select private.is_hospital_admin(hospital_id)));

-- =============================================================================
-- Memberships
-- =============================================================================
grant select on public.hospital_memberships to authenticated;
grant insert (user_id, hospital_id, department_id, role, status, invited_by)
  on public.hospital_memberships to authenticated;
grant update (department_id, status) on public.hospital_memberships to authenticated;

create policy memberships_read_own on public.hospital_memberships
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy memberships_read_hospital_admin on public.hospital_memberships
  for select to authenticated
  using ((select private.is_hospital_admin(hospital_id)) or (select private.is_platform_admin()));

-- Hospital admins invite people into their own hospital only, always starting
-- as 'invited'. Platform admins may create the first admin of a hospital.
create policy memberships_insert_admins on public.hospital_memberships
  for insert to authenticated
  with check (
    status = 'invited'
    and invited_by = (select auth.uid())
    and ((select private.is_hospital_admin(hospital_id)) or (select private.is_platform_admin()))
  );

-- Admins manage status/department, but never their own membership (prevents
-- an admin from locking out a hospital by accident, and self-reactivation).
create policy memberships_update_admins on public.hospital_memberships
  for update to authenticated
  using (
    user_id <> (select auth.uid())
    and ((select private.is_hospital_admin(hospital_id)) or (select private.is_platform_admin()))
  )
  with check (
    user_id <> (select auth.uid())
    and ((select private.is_hospital_admin(hospital_id)) or (select private.is_platform_admin()))
  );

-- =============================================================================
-- Doctor profiles
-- =============================================================================
grant select on public.doctor_profiles to authenticated;
grant insert (user_id, license_number, licensing_body, specialty) on public.doctor_profiles to authenticated;
grant update (license_number, licensing_body, specialty) on public.doctor_profiles to authenticated;

create policy doctor_profiles_read_own on public.doctor_profiles
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy doctor_profiles_read_hospital_admin on public.doctor_profiles
  for select to authenticated
  using (
    (select private.is_platform_admin())
    or exists (
      select 1 from public.hospital_memberships m
      where m.user_id = doctor_profiles.user_id
        and m.hospital_id in (select private.admin_hospital_ids())
    )
  );

-- A doctor completes their own profile after accepting an invitation.
-- Verification columns are not grantable, so a doctor can never verify
-- themselves.
create policy doctor_profiles_insert_self on public.doctor_profiles
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.hospital_memberships m
      where m.user_id = (select auth.uid()) and m.role = 'doctor' and m.status in ('invited', 'active')
    )
  );

create policy doctor_profiles_update_self on public.doctor_profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- =============================================================================
-- Care assignments
-- =============================================================================
grant select on public.care_assignments to authenticated;
grant insert (patient_id, doctor_id, hospital_id, starts_at, ends_at, assigned_by)
  on public.care_assignments to authenticated;
grant update (ends_at) on public.care_assignments to authenticated;

create policy care_assignments_read_patient on public.care_assignments
  for select to authenticated
  using (patient_id = (select private.current_patient_id()));

create policy care_assignments_read_doctor on public.care_assignments
  for select to authenticated
  using (doctor_id = (select auth.uid()));

create policy care_assignments_read_hospital_admin on public.care_assignments
  for select to authenticated
  using ((select private.is_hospital_admin(hospital_id)));

-- Admins assign doctors who are members of the same hospital.
create policy care_assignments_insert_hospital_admin on public.care_assignments
  for insert to authenticated
  with check (
    (select private.is_hospital_admin(hospital_id))
    and assigned_by = (select auth.uid())
    and exists (
      select 1 from public.hospital_memberships m
      where m.user_id = care_assignments.doctor_id
        and m.hospital_id = care_assignments.hospital_id
        and m.role = 'doctor'
        and m.status = 'active'
    )
  );

create policy care_assignments_update_hospital_admin on public.care_assignments
  for update to authenticated
  using ((select private.is_hospital_admin(hospital_id)))
  with check ((select private.is_hospital_admin(hospital_id)));

-- =============================================================================
-- Policy acceptances (append-only)
-- =============================================================================
grant select on public.policy_acceptances to authenticated;
grant insert (user_id, policy_id, action) on public.policy_acceptances to authenticated;

create policy policy_acceptances_read_own on public.policy_acceptances
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Record-sharing acceptances are created only by grant_sharing_consent().
create policy policy_acceptances_insert_own on public.policy_acceptances
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.consent_policies cp
      where cp.id = policy_acceptances.policy_id and cp.kind <> 'record_sharing'
    )
  );

-- =============================================================================
-- Consents: read-only to clients; written only via functions.
-- =============================================================================
grant select on public.sharing_consents to authenticated;
grant select on public.sharing_consent_items to authenticated;

create policy sharing_consents_read_patient on public.sharing_consents
  for select to authenticated
  using (patient_id = (select private.current_patient_id()));

create policy sharing_consents_read_grantee_doctor on public.sharing_consents
  for select to authenticated
  using (
    grantee_professional_id = (select auth.uid())
    or grantee_hospital_id in (select private.doctor_hospital_ids())
  );

create policy sharing_consents_read_hospital_admin on public.sharing_consents
  for select to authenticated
  using (grantee_hospital_id in (select private.admin_hospital_ids()));

-- Items are visible to whoever can see the parent consent (RLS on the parent
-- applies inside this subquery).
create policy sharing_consent_items_read on public.sharing_consent_items
  for select to authenticated
  using (exists (select 1 from public.sharing_consents c where c.id = sharing_consent_items.consent_id));

-- =============================================================================
-- Access sessions & emergency reviews: read-only to clients.
-- =============================================================================
grant select on public.record_access_sessions to authenticated;

create policy access_sessions_read_patient on public.record_access_sessions
  for select to authenticated
  using (patient_id = (select private.current_patient_id()));

create policy access_sessions_read_accessor on public.record_access_sessions
  for select to authenticated
  using (accessor_id = (select auth.uid()));

create policy access_sessions_read_hospital_admin on public.record_access_sessions
  for select to authenticated
  using (hospital_id in (select private.admin_hospital_ids()));

grant select on public.emergency_access_reviews to authenticated;

create policy emergency_reviews_read_admins on public.emergency_access_reviews
  for select to authenticated
  using (
    (select private.is_platform_admin())
    or exists (
      select 1 from public.record_access_sessions s
      where s.id = emergency_access_reviews.session_id
        and s.hospital_id in (select private.admin_hospital_ids())
    )
  );

-- =============================================================================
-- Audit log: hospital admins see their hospital's; platform admins see all.
-- Patients see access history (record_access_sessions) instead.
-- =============================================================================
grant select on public.audit_logs to authenticated;

create policy audit_logs_read_admins on public.audit_logs
  for select to authenticated
  using (
    (select private.is_platform_admin())
    or hospital_id in (select private.admin_hospital_ids())
  );

-- =============================================================================
-- Notifications: users read their own and mark them read.
-- =============================================================================
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy notifications_read_own on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy notifications_update_own on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- =============================================================================
-- Views
-- =============================================================================
revoke all on public.clinician_directory from anon, authenticated;
grant select on public.clinician_directory to authenticated;
