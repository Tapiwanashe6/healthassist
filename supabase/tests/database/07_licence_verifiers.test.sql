-- Platform licence verification officers (D23): only platform admins appoint
-- or revoke them, nobody appoints themself, assignments are permanent records,
-- and a revoked officer loses access immediately.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(15);

\set padmin  '\'00000000-0000-4000-a000-000000000001\''
\set hadmin  '\'00000000-0000-4000-a000-000000000002\''
\set officer '\'00000000-0000-4000-a000-000000000003\''
\set keza    '\'00000000-0000-4000-a000-000000000011\''
\set lic_mug '\'00000000-0000-4000-e000-000000000012\''

set local role authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :officer, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.get_my_roles() -> 'licence_verifier_jurisdictions', '["RW"]'::jsonb,
  'an officer''s roles list their jurisdictions');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$select public.grant_licence_verifier('dr.keza@inzira.example.test', 'RW')$$,
  '42501', 'not_platform_admin', 'hospital admins cannot appoint officers');
select is_empty('select 1 from public.licence_verifiers', 'hospital admins cannot list officers');
select throws_ok(format($$update public.licence_verifiers set revoked_at = now() where user_id = %L$$, :officer),
  '42501', null, 'officers cannot be changed directly');

select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$select public.grant_licence_verifier('platform.admin@example.test', 'RW')$$,
  '42501', 'cannot_grant_self', 'nobody appoints themself');
select throws_ok($$select public.grant_licence_verifier('nobody@example.test', 'RW')$$,
  '22023', 'user_not_found', 'an officer needs an existing account');
select throws_ok($$select public.grant_licence_verifier('licence.officer@example.test', 'RW')$$,
  '22023', 'already_verifier', 'an officer is appointed once per jurisdiction');
select lives_ok($$select public.grant_licence_verifier('Hospital.Admin@inzira.example.test', 'rw')$$,
  'the platform admin appoints an officer (email and code are normalised)');
select throws_ok(format($$select public.revoke_licence_verifier((select id from public.licence_verifiers where user_id = %L), 'no')$$, :officer),
  '22023', 'revocation_reason_required', 'revocation needs a reason');
select lives_ok(format($$select public.revoke_licence_verifier((select id from public.licence_verifiers where user_id = %L), 'Left the council')$$, :officer),
  'the platform admin revokes an officer');

select set_config('request.jwt.claims', json_build_object('sub', :officer, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.review_doctor_licence(%L, 'verified', 'registry_lookup', 'Entry 0002')$$, :lic_mug),
  '42501', 'not_licence_verifier', 'a revoked officer can no longer review');
select is_empty('select 1 from public.doctor_licences', 'a revoked officer can no longer read licences');

reset role;
select throws_ok(format($$update public.licence_verifiers set revoked_at = null, revoked_by = null, revoked_reason = null where user_id = %L$$, :officer),
  'P0001', null, 'a revocation cannot be undone by editing');
select throws_ok('delete from public.licence_verifiers', 'P0001', null, 'assignments cannot be deleted');
select results_eq($$select action from public.audit_logs where entity = 'licence_verifiers' order by id$$,
  array['licence_verifier.granted', 'licence_verifier.revoked'], 'appointments and revocations are audited');

select * from finish();
rollback;
