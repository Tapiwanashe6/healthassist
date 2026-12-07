-- Staff invitations and hospital lifecycle.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(17);

\set alice_user '\'00000000-0000-4000-a000-000000000021\''
\set keza       '\'00000000-0000-4000-a000-000000000011\''
\set hadmin     '\'00000000-0000-4000-a000-000000000002\''
\set padmin     '\'00000000-0000-4000-a000-000000000001\''
\set hospital   '\'00000000-0000-4000-b000-000000000001\''
\set hospital2  '\'00000000-0000-4000-b000-000000000002\''
\set newdoc     '\'00000000-0000-4000-a000-0000000000f1\''
\set unconf     '\'00000000-0000-4000-a000-0000000000f2\''

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Creating invitations
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select set_config('test.inv', public.create_staff_invitation(:hospital::uuid, 'New.Doctor@Example.test', 'Dr. New Doctor', 'doctor',
  '00000000-0000-4000-c000-000000000001')::text, true);
select is((select email from public.staff_invitations where id = current_setting('test.inv')::uuid), 'new.doctor@example.test',
  'invitation emails are normalised to lower case');
select throws_ok($$insert into public.hospital_memberships (user_id, hospital_id, role, status)
                   values ('00000000-0000-4000-a000-000000000021', '00000000-0000-4000-b000-000000000001', 'doctor', 'active')$$,
  '42501', null, 'admins cannot create memberships directly');
select throws_ok(format($$select public.create_staff_invitation(%L, 'x@example.test', 'X Person', 'doctor')$$, :hospital2),
  '42501', 'not_allowed_to_invite', 'an admin cannot invite into another hospital');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.create_staff_invitation(%L, 'x@example.test', 'X Person', 'doctor')$$, :hospital),
  '42501', 'not_allowed_to_invite', 'doctors cannot invite staff');
select is_empty('select 1 from public.staff_invitations', 'doctors cannot read invitations');

select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.create_staff_invitation(%L, 'first.admin@example.test', 'First Admin', 'admin')$$, :hospital2),
  'a platform admin can invite the first admin of a pending hospital');
select throws_ok(format($$select public.create_staff_invitation(%L, 'y@example.test', 'Y Person', 'doctor')$$, :hospital),
  '42501', 'not_allowed_to_invite', 'a platform admin does not invite doctors');

-- ---------------------------------------------------------------------------
-- Accepting
-- ---------------------------------------------------------------------------
reset role;
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', :newdoc, 'authenticated', 'authenticated', 'new.doctor@example.test', now(), '{}'),
  ('00000000-0000-0000-0000-000000000000', :unconf, 'authenticated', 'authenticated', 'unconfirmed@example.test', null, '{}');
set local role authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.get_my_invitations()', 'other users do not see the invitation');
select throws_ok(format('select public.accept_staff_invitation(%L)', current_setting('test.inv')),
  '42501', 'invitation_not_available', 'other users cannot accept it');

select set_config('request.jwt.claims', json_build_object('sub', :newdoc, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select hospital_name from public.get_my_invitations()', array['Inzira Demo Hospital (fictional)'],
  'the invitee sees the invitation for their confirmed email');
select lives_ok(format('select public.accept_staff_invitation(%L)', current_setting('test.inv')), 'the invitee accepts');
select results_eq($$select role::text || ':' || status::text from public.hospital_memberships$$, array['doctor:active'],
  'accepting creates an active doctor membership');
select is((select full_name from public.profiles where id = :newdoc), 'Dr. New Doctor', 'the invited name fills an empty profile');
select throws_ok(format('select public.accept_staff_invitation(%L)', current_setting('test.inv')),
  '42501', 'invitation_not_available', 'an invitation is single-use');

-- ---------------------------------------------------------------------------
-- Hospital lifecycle
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.set_hospital_status(%L, 'active')$$, :hospital2),
  '42501', 'not_platform_admin', 'hospital admins cannot change hospital status');

select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.set_hospital_status(%L, 'suspended')$$, :hospital2),
  '22023', 'suspension_reason_required', 'suspending a hospital needs a reason');
select public.set_hospital_status(:hospital2::uuid, 'active');
select isnt((select verified_at from public.hospitals where id = :hospital2), null, 'activation records verification');

select * from finish();
rollback;
