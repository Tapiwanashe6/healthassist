-- RLS isolation tests. Run with: pnpm db:test
-- Uses the fictional users from supabase/seed.sql.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(24);

-- Fixed seed identifiers
\set alice_user   '\'00000000-0000-4000-a000-000000000021\''
\set samuel_user  '\'00000000-0000-4000-a000-000000000022\''
\set diane_user   '\'00000000-0000-4000-a000-000000000023\''
\set alice        '\'00000000-0000-4000-d000-000000000021\''
\set samuel       '\'00000000-0000-4000-d000-000000000022\''
\set keza         '\'00000000-0000-4000-a000-000000000011\''
\set mugisha      '\'00000000-0000-4000-a000-000000000012\''
\set hadmin       '\'00000000-0000-4000-a000-000000000002\''
\set hospital     '\'00000000-0000-4000-b000-000000000001\''

-- ---------------------------------------------------------------------------
-- Anonymous visitors
-- ---------------------------------------------------------------------------
set local role anon;
select throws_ok('select * from public.patient_profiles', '42501', null, 'anon cannot read patient profiles');
select throws_ok('select * from public.audit_logs', '42501', null, 'anon cannot read audit logs');
select isnt_empty('select 1 from public.consent_policies', 'anon can read published policy texts');
reset role;

-- ---------------------------------------------------------------------------
-- Patient: Alice
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);

select results_eq('select id from public.patient_profiles', array[:alice::uuid],
  'a patient sees only their own patient profile');
select is_empty(format('select 1 from public.patient_profiles where id = %L', :samuel),
  'a patient cannot see another patient');
select results_eq('select count(*)::int from public.sharing_consents', array[1],
  'a patient sees their own consent');
select results_eq('select grantee_name from public.get_my_sharing_consents()', array['Inzira Demo Hospital (fictional)'],
  'the patient sees who they share with, by name');
select throws_ok('update public.profiles set is_platform_admin = true', '42501', null,
  'a patient cannot make themselves platform admin');
select throws_ok($$insert into public.audit_logs (action, entity) values ('fake.entry', 'x')$$, '42501', null,
  'a patient cannot write audit logs');
select throws_ok(format($$insert into public.sharing_consents (patient_id, grantee_hospital_id, scope, policy_id, created_via, created_by)
                         select %L, %L, 'full_history', id, 'patient_portal', %L from public.consent_policies limit 1$$,
                         :alice, :hospital, :alice_user),
  '42501', null, 'a patient cannot insert consents directly (must use the function)');
select throws_ok(format($$insert into public.patient_profiles (user_id, full_name, created_by) values (%L, 'Second', %L)$$,
                         :alice_user, :alice_user),
  '23505', null, 'a patient cannot create a second patient profile');
select is_empty('select 1 from public.audit_logs', 'a patient cannot read the audit log');

-- ---------------------------------------------------------------------------
-- Patient: Samuel cannot see Alice's consent
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.sharing_consents', 'another patient cannot see Alice''s consent');
select is_empty('select 1 from public.get_my_sharing_consents()', 'get_my_sharing_consents returns only the caller''s consents');
select is_empty('select 1 from public.get_my_access_history()', 'get_my_access_history returns only the caller''s history');

-- ---------------------------------------------------------------------------
-- Patient without a care relationship
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.care_assignments', 'Diane has no care assignments');

-- ---------------------------------------------------------------------------
-- Hospital admin: operational access only (D4)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.patient_profiles', array[4],
  'hospital admin sees only patients registered at their hospital (not Diane)');
select ok(not public.can_view_patient_record(:alice::uuid, :hospital::uuid, 'encounter', null),
  'hospital admin has no clinical read access');
select is_empty(format($$update public.hospital_memberships set status = 'suspended' where user_id = %L returning 1$$, :hadmin),
  'hospital admin cannot change their own membership');
select isnt_empty('select 1 from public.audit_logs', 'hospital admin can read their hospital''s audit log');

-- ---------------------------------------------------------------------------
-- Doctors
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.patient_profiles', array[3],
  'a verified doctor sees the identity of patients in their care (Alice, Samuel, Esther)');
select throws_ok($$insert into public.licence_reviews (licence_id, reviewer_id, hospital_id, decision, method)
                   values ('00000000-0000-4000-e000-000000000012', '00000000-0000-4000-a000-000000000011',
                           '00000000-0000-4000-b000-000000000001', 'verified', 'registry_lookup')$$,
  '42501', null, 'a doctor cannot write licence reviews directly');

select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.patient_profiles', 'an unverified doctor sees no patients');

-- A rejected licence removes clinical access and directory listing.
reset role;
insert into public.licence_reviews (licence_id, reviewer_id, hospital_id, decision, reason)
values ('00000000-0000-4000-e000-000000000011', :hadmin, :hospital, 'rejected', 'Registry shows licence suspended');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.clinician_directory where user_id = %L', :keza),
  'the clinician directory lists only doctors with a valid licence');

select * from finish();
rollback;
