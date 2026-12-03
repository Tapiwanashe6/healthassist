-- Licence verification: status lifecycle, who may review, immutability.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(20);

\set alice_user '\'00000000-0000-4000-a000-000000000021\''
\set keza       '\'00000000-0000-4000-a000-000000000011\''
\set mugisha    '\'00000000-0000-4000-a000-000000000012\''
\set hadmin     '\'00000000-0000-4000-a000-000000000002\''
\set hospital   '\'00000000-0000-4000-b000-000000000001\''
\set hospital2  '\'00000000-0000-4000-b000-000000000002\''
\set lic_keza   '\'00000000-0000-4000-e000-000000000011\''
\set lic_mug    '\'00000000-0000-4000-e000-000000000012\''
\set admin2     '\'00000000-0000-4000-a000-0000000000a2\''
\set doc3       '\'00000000-0000-4000-a000-0000000000d3\''

-- Fixtures: an admin of the second hospital, and a third doctor whose only
-- licence was verified but has since expired.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', :admin2, 'authenticated', 'authenticated', 'admin2@example.test', now(), '{"full_name":"Second Admin"}'),
       ('00000000-0000-0000-0000-000000000000', :doc3, 'authenticated', 'authenticated', 'doc3@example.test', now(), '{"full_name":"Expired Doctor"}');
insert into public.hospital_memberships (user_id, hospital_id, role, status) values
  (:admin2, :hospital2, 'admin', 'active'),
  (:doc3, :hospital, 'doctor', 'active');
insert into public.doctor_profiles (user_id) values (:doc3);
insert into public.doctor_licences (id, doctor_id, licence_number, licensing_body, jurisdiction_code, expires_on)
values ('00000000-0000-4000-e000-0000000000d3', :doc3, 'DEMO-OLD-1', 'Rwanda Medical and Dental Council', 'RW', current_date - 1);
insert into public.licence_reviews (licence_id, reviewer_id, hospital_id, decision, method, reviewed_at)
values ('00000000-0000-4000-e000-0000000000d3', :hadmin, :hospital, 'verified', 'registry_lookup', now() - interval '1 year');

-- ---------------------------------------------------------------------------
-- Derived statuses
-- ---------------------------------------------------------------------------
select is(private.licence_status(:lic_mug::uuid), 'pending'::licence_status, 'an unreviewed licence is pending');
select is(private.licence_status(:lic_keza::uuid), 'verified'::licence_status, 'a reviewed, unexpired licence is verified');
select is(private.licence_status('00000000-0000-4000-e000-0000000000d3'), 'expired'::licence_status,
  'a verified licence past its expiry date is expired');
select ok(not private.is_active_doctor_at(:hospital::uuid, :doc3::uuid), 'an expired licence gives no clinical access');
select ok(not private.is_active_doctor_at(:hospital::uuid, :mugisha::uuid), 'a pending licence gives no clinical access');

-- ---------------------------------------------------------------------------
-- Reviewing
-- ---------------------------------------------------------------------------
set local role authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated')::text, true);
select throws_ok(format($$select public.review_doctor_licence(%L, %L, 'verified', 'registry_lookup')$$, :lic_mug, :hospital),
  '42501', 'not_hospital_admin', 'a doctor cannot verify a licence');

select set_config('request.jwt.claims', json_build_object('sub', :admin2, 'role', 'authenticated')::text, true);
select throws_ok(format($$select public.review_doctor_licence(%L, %L, 'verified', 'registry_lookup')$$, :lic_mug, :hospital2),
  '42501', 'doctor_not_at_hospital', 'an admin cannot review a doctor from another hospital');
select is_empty('select 1 from public.doctor_licences', 'another hospital''s admin cannot read the licences');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated')::text, true);
select throws_ok(format($$select public.review_doctor_licence(%L, %L, 'verified')$$, :lic_mug, :hospital),
  '22023', 'verification_method_required', 'verification records how it was verified');
select throws_ok(format($$select public.review_doctor_licence(%L, %L, 'rejected', null, 'no')$$, :lic_mug, :hospital),
  '22023', 'rejection_reason_required', 'a rejection needs a reason');
select is(public.review_doctor_licence(:lic_mug::uuid, :hospital::uuid, 'verified', 'registry_lookup'),
  'verified'::licence_status, 'the hospital admin verifies the licence');
select ok(private.is_active_doctor_at(:hospital::uuid, :mugisha::uuid), 'verification grants clinical access');
select is(public.review_doctor_licence(:lic_mug::uuid, :hospital::uuid, 'rejected', null, 'Registry shows a different name'),
  'rejected'::licence_status, 'a later rejection overrides the verification');
select ok(not private.is_active_doctor_at(:hospital::uuid, :mugisha::uuid), 'rejection removes clinical access');

-- Admins cannot review their own licence, even if they are also a doctor.
reset role;
insert into public.hospital_memberships (user_id, hospital_id, role, status) values (:hadmin, :hospital, 'doctor', 'active');
insert into public.doctor_profiles (user_id) values (:hadmin);
insert into public.doctor_licences (id, doctor_id, licence_number, licensing_body, jurisdiction_code, expires_on)
values ('00000000-0000-4000-e000-0000000000a1', :hadmin, 'DEMO-SELF', 'Rwanda Medical and Dental Council', 'RW', current_date + 100);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated')::text, true);
select throws_ok($$select public.review_doctor_licence('00000000-0000-4000-e000-0000000000a1', '00000000-0000-4000-b000-000000000001', 'verified', 'registry_lookup')$$,
  '42501', 'cannot_review_own_licence', 'nobody verifies their own licence');

-- ---------------------------------------------------------------------------
-- Visibility and immutability
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated')::text, true);
select results_eq('select count(*)::int from public.doctor_licences', array[1], 'a doctor sees only their own licences');
select isnt_empty($$select 1 from public.notifications where type = 'licence.rejected'$$, 'the doctor is notified of the decision');
select throws_ok(format($$update public.doctor_licences set licence_number = 'X' where id = %L$$, :lic_mug),
  '42501', null, 'licence details cannot be edited by the doctor');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated')::text, true);
select is_empty('select 1 from public.doctor_licences', 'patients cannot read licences');

reset role;
select throws_ok(format($$update public.doctor_licences set expires_on = current_date + 999 where id = %L$$, :lic_keza),
  'P0001', null, 'a reviewed licence cannot be changed, even by the owner role');

select * from finish();
rollback;
