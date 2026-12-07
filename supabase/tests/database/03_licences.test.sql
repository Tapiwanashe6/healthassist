-- Licence verification (D18, D23): status lifecycle, who may submit and who
-- may review (platform licence verification officers only), evidence,
-- visibility, immutability, and the expiry audit job.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(35);

\set alice_user '\'00000000-0000-4000-a000-000000000021\''
\set keza       '\'00000000-0000-4000-a000-000000000011\''
\set mugisha    '\'00000000-0000-4000-a000-000000000012\''
\set hadmin     '\'00000000-0000-4000-a000-000000000002\''
\set officer    '\'00000000-0000-4000-a000-000000000003\''
\set padmin     '\'00000000-0000-4000-a000-000000000001\''
\set hospital   '\'00000000-0000-4000-b000-000000000001\''
\set hospital2  '\'00000000-0000-4000-b000-000000000002\''
\set rmdc       '\'00000000-0000-4000-f000-000000000001\''
\set lic_keza   '\'00000000-0000-4000-e000-000000000011\''
\set lic_mug    '\'00000000-0000-4000-e000-000000000012\''
\set lic_old    '\'00000000-0000-4000-e000-0000000000d3\''
\set admin2     '\'00000000-0000-4000-a000-0000000000a2\''
\set doc3       '\'00000000-0000-4000-a000-0000000000d3\''
\set officer_ke '\'00000000-0000-4000-a000-0000000000e1\''

-- Fixtures: an admin of the second hospital; a third doctor whose only
-- licence was verified but has since expired; an officer for another country.
insert into public.jurisdictions (code, name, default_locale, supported_locales, timezone)
values ('KE', 'Kenya (test)', 'en', array['en'], 'Africa/Nairobi') on conflict do nothing;
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', :admin2, 'authenticated', 'authenticated', 'admin2@example.test', now(), '{"full_name":"Second Admin"}'),
       ('00000000-0000-0000-0000-000000000000', :doc3, 'authenticated', 'authenticated', 'doc3@example.test', now(), '{"full_name":"Expired Doctor"}'),
       ('00000000-0000-0000-0000-000000000000', :officer_ke, 'authenticated', 'authenticated', 'officer.ke@example.test', now(), '{"full_name":"KE Officer"}');
insert into public.hospital_memberships (user_id, hospital_id, role, status) values
  (:admin2, :hospital2, 'admin', 'active'),
  (:doc3, :hospital, 'doctor', 'active');
insert into public.licence_verifiers (user_id, jurisdiction_code, granted_by) values (:officer_ke, 'KE', :padmin);
insert into public.doctor_profiles (user_id) values (:doc3);
insert into public.doctor_licences (id, doctor_id, licence_number, licensing_body, authority_id, jurisdiction_code, expires_on, submitted_by)
values (:lic_old, :doc3, 'DEMO-OLD-1', 'Rwanda Medical and Dental Council', :rmdc, 'RW', current_date - 1, :doc3);
insert into public.licence_reviews (licence_id, reviewer_id, decision, method, evidence_reference, reviewed_at)
values (:lic_old, :officer, 'verified', 'registry_lookup', 'Register entry OLD-1', now() - interval '1 year');

-- ---------------------------------------------------------------------------
-- Derived statuses
-- ---------------------------------------------------------------------------
select is(private.licence_status(:lic_mug::uuid), 'pending'::licence_status, 'an unreviewed licence is pending');
select is(private.licence_status(:lic_keza::uuid), 'verified'::licence_status, 'a reviewed, unexpired licence is verified');
select is(private.licence_status(:lic_old::uuid), 'expired'::licence_status,
  'a verified licence past its expiry date is expired');
select ok(not private.is_active_doctor_at(:hospital::uuid, :doc3::uuid), 'an expired licence gives no clinical access');
select ok(not private.is_active_doctor_at(:hospital::uuid, :mugisha::uuid), 'a pending licence gives no clinical access');

-- ---------------------------------------------------------------------------
-- Expiry is recorded in the audit log exactly once, and people are told.
-- ---------------------------------------------------------------------------
select is(private.record_licence_expiries(), 1, 'the expiry job records the expired licence');
select is(private.record_licence_expiries(), 0, 'each expiry is recorded only once');
select isnt_empty(format($$select 1 from public.audit_logs where action = 'licence.expired' and entity_id = %L$$, :lic_old),
  'the expiry is in the audit log');
select isnt_empty(format($$select 1 from public.notifications where type = 'licence.expired' and user_id = %L$$, :hadmin),
  'the hospital administrator is notified of the expiry');
select isnt_empty($$select 1 from cron.job where jobname = 'record-licence-expiries'$$, 'the expiry job is scheduled daily');

-- ---------------------------------------------------------------------------
-- Submitting: the doctor, or an admin of the doctor's hospital. Never verifies.
-- ---------------------------------------------------------------------------
set local role authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :admin2, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.submit_doctor_licence(%L, %L, 'X-1', current_date + 100)$$, :mugisha, :rmdc),
  '42501', 'not_allowed_to_submit_licence', 'an admin of another hospital cannot submit a licence for the doctor');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.submit_doctor_licence(%L, %L, 'X-1', current_date - 1)$$, :mugisha, :rmdc),
  '22023', 'licence_already_expired', 'an already expired licence cannot be submitted');
select throws_ok(format($$select public.submit_doctor_licence(%L, gen_random_uuid(), 'X-1', current_date + 100)$$, :mugisha),
  '22023', 'authority_not_found', 'a licence must name a known licensing authority');
select lives_ok(format($$select public.submit_doctor_licence(%L, %L, 'DEMO-RMDC-0099', current_date + 300)$$, :mugisha, :rmdc),
  'the hospital admin submits licence information on the doctor''s behalf');
select is((select private.licence_status(id) from public.doctor_licences where licence_number = 'DEMO-RMDC-0099'),
  'pending'::licence_status, 'a submitted licence is pending, never verified');
select is((select submitted_by from public.doctor_licences where licence_number = 'DEMO-RMDC-0099'), :hadmin::uuid,
  'the submitter is recorded');

-- ---------------------------------------------------------------------------
-- Reviewing: only licence verification officers for the jurisdiction.
-- ---------------------------------------------------------------------------
select throws_ok(format($$select public.review_doctor_licence(%L, 'verified', 'registry_lookup', 'Register entry 0002')$$, :lic_mug),
  '42501', 'not_licence_verifier', 'a hospital admin cannot verify a licence');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.review_doctor_licence(%L, 'verified', 'registry_lookup', 'Register entry 0002')$$, :lic_mug),
  '42501', 'not_licence_verifier', 'a doctor cannot verify a licence');

select set_config('request.jwt.claims', json_build_object('sub', :officer_ke, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.review_doctor_licence(%L, 'verified', 'registry_lookup', 'Register entry 0002')$$, :lic_mug),
  '42501', 'licence_not_found', 'an officer cannot review a licence from another jurisdiction');
select is_empty('select 1 from public.doctor_licences', 'an officer sees no licences from other jurisdictions');

select set_config('request.jwt.claims', json_build_object('sub', :officer, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq($$select count(*)::int from public.get_licence_verification_queue()$$, array[2],
  'the officer''s queue holds the pending licences in their jurisdiction');
select throws_ok(format($$select public.review_doctor_licence(%L, 'verified')$$, :lic_mug),
  '22023', 'verification_method_required', 'verification records how it was verified');
select throws_ok(format($$select public.review_doctor_licence(%L, 'verified', 'registry_lookup', ' ')$$, :lic_mug),
  '22023', 'verification_evidence_required', 'verification records its evidence');
select throws_ok(format($$select public.review_doctor_licence(%L, 'rejected', null, null, 'no')$$, :lic_mug),
  '22023', 'rejection_reason_required', 'a rejection needs a reason');
select throws_ok(format($$select public.review_doctor_licence(%L, 'verified', 'registry_lookup', 'Register entry OLD-1')$$, :lic_old),
  '22023', 'licence_already_expired', 'an expired licence cannot be re-verified');
select is(public.review_doctor_licence(:lic_mug::uuid, 'verified', 'registry_lookup', 'Register entry DEMO-RMDC-0002'),
  'verified'::licence_status, 'the officer verifies the licence with evidence');
select ok(private.is_active_doctor_at(:hospital::uuid, :mugisha::uuid), 'verification grants clinical access');
select is(public.review_doctor_licence(:lic_mug::uuid, 'rejected', null, null, 'Register shows a different name'),
  'rejected'::licence_status, 'a later rejection overrides the verification');
select ok(not private.is_active_doctor_at(:hospital::uuid, :mugisha::uuid), 'rejection removes clinical access');

reset role;
select results_eq(
  format($$select metadata ->> 'previous_status' || '>' || (metadata ->> 'new_status') from public.audit_logs
           where entity_id = %L and action like 'licence.%%' and action <> 'licence.submitted' order by id$$, :lic_mug),
  array['pending>verified', 'verified>rejected'], 'every status change is in the audit log with before and after');

-- Officers cannot review their own licence.
insert into public.hospital_memberships (user_id, hospital_id, role, status) values (:officer, :hospital, 'doctor', 'active');
insert into public.doctor_profiles (user_id) values (:officer);
insert into public.doctor_licences (id, doctor_id, licence_number, licensing_body, authority_id, jurisdiction_code, expires_on, submitted_by)
values ('00000000-0000-4000-e000-0000000000a1', :officer, 'DEMO-SELF', 'Rwanda Medical and Dental Council', :rmdc, 'RW', current_date + 100, :officer);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :officer, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$select public.review_doctor_licence('00000000-0000-4000-e000-0000000000a1', 'verified', 'registry_lookup', 'Entry SELF')$$,
  '42501', 'cannot_review_own_licence', 'nobody verifies their own licence');

-- ---------------------------------------------------------------------------
-- Visibility and immutability
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.doctor_licences', array[2], 'a doctor sees only their own licences');
select throws_ok(format($$update public.doctor_licences set licence_number = 'X' where id = %L$$, :lic_mug),
  '42501', null, 'licence details cannot be edited by the doctor');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.doctor_licences', 'patients cannot read licences');

reset role;
select throws_ok(format($$update public.doctor_licences set expires_on = current_date + 999 where id = %L$$, :lic_keza),
  'P0001', null, 'a reviewed licence cannot be changed, even by the owner role');

select * from finish();
rollback;
