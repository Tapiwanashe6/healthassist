-- Pre-production hardening (Phase 8, D51–D55).
--   D51: staff need a two-step (aal2) session for every staff helper and
--        clinician policy; recovery codes, resets and factor changes.
--   D52: idle limits per country; chart sessions close on sign-out.
--   D53: documents become available only through the server's scan result.
--   D54: security alerts; the audit log's hash chain detects tampering.
--   D55: rate limits; dual control is covered in 12_safety_and_rights.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(73);

\set alice_user  '\'00000000-0000-4000-a000-000000000021\''
\set samuel_user '\'00000000-0000-4000-a000-000000000022\''
\set alice       '\'00000000-0000-4000-d000-000000000021\''
\set samuel      '\'00000000-0000-4000-d000-000000000022\''
\set keza        '\'00000000-0000-4000-a000-000000000011\''
\set mugisha     '\'00000000-0000-4000-a000-000000000012\''
\set nshuti      '\'00000000-0000-4000-a000-000000000013\''
\set hadmin      '\'00000000-0000-4000-a000-000000000002\''
\set padmin      '\'00000000-0000-4000-a000-000000000001\''
\set inzira      '\'00000000-0000-4000-b000-000000000001\''
\set bwiza       '\'00000000-0000-4000-b000-000000000003\''

select is_empty('select * from private.security_posture_problems()',
  'D45 posture still holds with the Phase 8 tables');

set local role authenticated;

-- ---------------------------------------------------------------------------
-- D51: a password-only (aal1) session reads nothing as staff
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(private.is_active_doctor_at(:inzira::uuid), false, 'a doctor is not active without a second factor');
select is_empty(format('select 1 from public.patient_profiles where id = %L', :alice),
  'nor sees the patients in their care');
select is_empty('select 1 from public.appointments', 'nor their appointments');
select throws_ok(format('select public.open_patient_chart(%L, %L)', :alice, :inzira),
  '42501', null, 'nor opens a chart');
select results_eq('select required, enrolled, strong from public.get_my_mfa_status()',
  $$values (true, true, false)$$, 'the app is told a second factor is needed');
select is(private.is_active_doctor_at(:inzira::uuid, :keza::uuid), true,
  'checks about another user are unchanged');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty(format('select 1 from public.patient_profiles where id = %L', :alice),
  'with a second factor the doctor sees their patient');
select public.open_patient_chart(:alice::uuid, :inzira::uuid) as keza_session \gset
select ok(:'keza_session' is not null, 'and opens the chart');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is_empty('select 1 from public.record_access_sessions', 'an open session is not visible at aal1 either');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(private.is_hospital_admin(:inzira::uuid), false, 'a hospital admin needs a second factor');
select is_empty('select 1 from public.care_assignments', 'and reads nothing of the hospital without one');
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(private.is_platform_admin(), false, 'so does the platform admin');
select throws_ok('select * from public.verify_audit_chain()', '42501', 'not_platform_admin',
  'who cannot verify the audit log without one');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select results_eq('select required, enrolled from public.get_my_mfa_status()',
  $$values (false, false)$$, 'patients may use two-step sign-in but need not');
select isnt_empty('select 1 from public.patient_profiles', 'and read their own record with a password');
select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select results_eq('select required, enrolled from public.get_my_mfa_status()',
  $$values (true, false)$$, 'a doctor without an authenticator must enrol');

-- ---------------------------------------------------------------------------
-- D51: recovery codes and resets
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok('select public.create_mfa_recovery_codes()', '42501', 'mfa_required',
  'recovery codes are created only after the second factor');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
create temporary table codes as select c from public.create_mfa_recovery_codes() c;
select is((select count(*)::int from codes), 10, 'ten recovery codes');
select ok((select bool_and(c ~ '^[0-9A-F]{5}-[0-9A-F]{5}$') from codes), 'each shown once as XXXXX-XXXXX');
select is((select recovery_codes_left from public.get_my_mfa_status()), 10, 'all ten unused');
reset role;
select ok((select bool_and(code_hash like '$2%') from private.mfa_recovery_codes where user_id = :keza),
  'stored only as bcrypt hashes');
set local role authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.redeem_mfa_recovery_code('00000-00000'), false, 'a wrong code is refused');
select is(public.redeem_mfa_recovery_code((select lower(c) from codes limit 1)), true,
  'a valid code works with a password-only session (case and dash do not matter)');
select is(public.redeem_mfa_recovery_code((select c from codes limit 1)), false, 'and only once');
select throws_ok(format('select public.consume_mfa_reset(%L)', :keza), '42501', null,
  'only the server can act on the reset');
set local role service_role;
select is(public.consume_mfa_reset(:keza::uuid), true, 'the server consumes the authorisation');
select is(public.consume_mfa_reset(:keza::uuid), false, 'once');
set local role authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.reset_staff_mfa(%L, %L)', :keza, 'lost'), '22023', 'mfa_reset_reason_required',
  'an admin reset needs a reason');
select lives_ok(format('select public.reset_staff_mfa(%L, %L)', :keza, 'Phone lost; identity checked in person'),
  'the hospital admin resets a doctor of their hospital');
select throws_ok(format('select public.reset_staff_mfa(%L, %L)', :nshuti, 'Phone lost; identity checked'),
  '42501', 'not_hospital_admin', 'but not a doctor elsewhere');
select throws_ok(format('select public.reset_staff_mfa(%L, %L)', :hadmin, 'Phone lost; identity checked'),
  '42501', 'cannot_reset_own_mfa', 'nor their own');
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.reset_staff_mfa(%L, %L)', :keza, 'Phone lost; identity checked'),
  '42501', 'not_hospital_admin', 'patients cannot reset anyone');

reset role;
delete from auth.mfa_factors where user_id = :keza;
select isnt_empty(format($$select 1 from public.audit_logs where action = 'mfa.factor_removed' and entity_id = %L$$, :keza),
  'removing a factor is audited');
select isnt_empty(format($$select 1 from public.notifications where type = 'security.mfa_removed' and user_id = %L$$, :keza),
  'and the user is told');
select is((select count(*)::int from public.audit_logs where action in ('mfa.recovery_codes_created',
  'mfa.recovery_code_used', 'mfa.recovery_code_rejected', 'mfa.reset_authorized')), 5,
  'codes, their use and resets are audited');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- D52: idle limits and sign-out
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.get_my_session_policy(), 15, 'staff are signed out after 15 idle minutes');
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.get_my_session_policy(), 30, 'patients after 30');
reset role;
update public.jurisdictions set patient_idle_minutes = 20 where code = 'RW';
set local role authenticated;
select is(public.get_my_session_policy(), 20, 'each country sets its own limits');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.close_my_chart_sessions(), 1, 'signing out closes the open chart');
select results_eq(format($$select closed_reason from public.record_access_sessions where id = %L$$, :'keza_session'),
  array['signed_out'], 'recorded as a sign-out');

-- ---------------------------------------------------------------------------
-- D53: scanning
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select document_id as bad, storage_path as bad_path
from public.register_document(:alice::uuid, 'Scan results (fictional)', 'lab_report', 'application/pdf', 1024) \gset
reset role;
insert into storage.objects (bucket_id, name, metadata)
values ('patient-documents', :'bad_path', '{"size": 1024, "mimetype": "application/pdf"}'::jsonb);
set local role service_role;
select is(public.record_document_scan(:'bad'::uuid, false, 'test-scanner', 'EICAR-Test-File')::text, 'quarantined',
  'an infected upload is quarantined');
select throws_ok(format('select public.record_document_scan(%L, true, %L)', :'bad', 'test'), '42501',
  'document_not_found', 'and cannot be made available afterwards');
set local role authenticated;
select results_eq(format($$select status::text from public.documents where id = %L$$, :'bad'), array['quarantined'],
  'the patient sees it was blocked');
select is_empty(format($$select 1 from storage.objects where name = %L$$, :'bad_path'),
  'but nobody can read the file, not even the uploader');
select throws_ok(format('select public.open_document(%L)', :'bad'), '42501', 'document_not_found',
  'nor open it');
select isnt_empty($$select 1 from public.notifications where type = 'document.quarantined'$$, 'the uploader is told');
reset role;
select throws_ok(format($$update public.documents set status = 'available', available_at = now() where id = %L$$, :'bad'),
  'P0001', null, 'even the database owner cannot release a quarantined file');
select isnt_empty(format($$select 1 from public.security_alerts where kind = 'malware_blocked' and subject_key = %L$$, :'bad'),
  'administrators are alerted');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- D54: alerts
-- ---------------------------------------------------------------------------
reset role;
insert into public.record_access_sessions (patient_id, accessor_id, hospital_id, basis, justification, expires_at)
select :samuel, :nshuti, :bwiza, 'emergency', 'Unconscious on arrival; need medicines (fictional)', now() + interval '1 hour'
from generate_series(1, 2);
select is((select count(*)::int from public.security_alerts where kind = 'emergency_burst_patient' and subject_key = :samuel),
  1, 'two emergency openings for one patient in a day raise one alert');
select isnt_empty($$select 1 from public.notifications where type = 'security.alert' and payload ->> 'kind' = 'emergency_burst_patient'$$,
  'administrators are notified, with the kind only');
select ok((select bool_and(private.notification_payload_is_safe(payload)) from public.notifications
           where type = 'security.alert'), 'alert notifications pass the payload check');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
do $$
begin
  for i in 1..5 loop
    perform private.write_audit('emergency.lookup_failed', 'record_access_sessions', null,
                                '00000000-0000-4000-b000-000000000003'::uuid, null, '{}'::jsonb);
  end loop;
end;
$$;
reset role;
select is((select count(*)::int from public.security_alerts where kind = 'failed_lookups' and subject_key = :nshuti),
  1, 'five failed record-number lookups by one doctor raise an alert');

insert into public.data_subject_requests (patient_id, kind, details, due_at, created_by)
values (:alice, 'erasure', 'Please delete my account (fictional)', now() - interval '1 day', :alice_user);
select private.raise_scheduled_alerts();
select is((select count(*)::int from public.security_alerts where kind = 'data_request_overdue'), 1,
  'the scheduled job alerts on an overdue request');
select private.raise_scheduled_alerts();
select is((select count(*)::int from public.security_alerts where kind = 'data_request_overdue'), 1,
  'once a day, not every run');
select isnt_empty($$select 1 from cron.job where jobname = 'healthassist-security-alerts'$$, 'the job is scheduled');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty($$select 1 from public.security_alerts where hospital_id = '00000000-0000-4000-b000-000000000003'$$,
  'a hospital admin does not see another hospital''s alerts');
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select id as alert from public.security_alerts where kind = 'failed_lookups' \gset
select lives_ok(format('select public.acknowledge_security_alert(%L, %L)', :'alert', 'Spoke to the doctor; typo'),
  'the platform admin acknowledges an alert');
select throws_ok(format('select public.acknowledge_security_alert(%L)', :'alert'), '22023', 'security_alert_acknowledged',
  'once');
select throws_ok(format($$update public.security_alerts set observed = 0 where id = %L$$, :'alert'),
  '42501', null, 'clients cannot write alerts');

-- ---------------------------------------------------------------------------
-- D54: audit hash chain
-- ---------------------------------------------------------------------------
select results_eq('select first_broken_seq from public.verify_audit_chain()', array[null::bigint],
  'the audit chain verifies');
reset role;
select chain_seq as tampered from public.audit_logs order by chain_seq desc offset 3 limit 1 \gset
alter table public.audit_logs disable trigger audit_logs_append_only;
update public.audit_logs set metadata = '{"edited": true}' where chain_seq = :tampered;
alter table public.audit_logs enable trigger audit_logs_append_only;
set local role authenticated;
select results_eq('select first_broken_seq from public.verify_audit_chain()', array[:tampered::bigint],
  'editing a row, even as the database owner, breaks the chain at that row');
reset role;
select ok((select count(distinct chain_seq) = count(*) from public.audit_logs), 'one row per chain position');

-- ---------------------------------------------------------------------------
-- D55: rate limits
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select count(*) from (select public.record_my_data_export() from generate_series(1, 5)) x \gset
select throws_ok('select public.record_my_data_export()', '54000', 'rate_limited', 'at most five downloads an hour');
select throws_ok($$select public.check_auth_rate_limit('sign_in', repeat('a', 64), repeat('b', 64))$$, '42501', null,
  'clients cannot use the sign-in limiter');

set local role service_role;
select is(public.check_auth_rate_limit('sign_in', repeat('a', 64), repeat('b', 64)), true, 'sign-in is allowed');
select public.record_sign_in_failure(repeat('a', 64), repeat('b', 64)) from generate_series(1, 10);
select is(public.check_auth_rate_limit('sign_in', repeat('a', 64), repeat('c', 64)), false,
  'ten failures for one account in 15 minutes stop further tries');
select is(public.check_auth_rate_limit('sign_in', repeat('d', 64), repeat('b', 64)), true,
  'other accounts from the same address still sign in');
select is((select count(*)::int from public.security_alerts where kind = 'sign_in_failures'), 1,
  'and administrators are alerted');
select is((select count(*)::int from (select public.check_auth_rate_limit('sign_up', repeat('e', 64), repeat('f', 64))
                                      from generate_series(1, 5)) x), 5, 'five sign-ups for one address');
select is(public.check_auth_rate_limit('sign_up', repeat('e', 64), repeat('f', 64)), false, 'then no more for an hour');
select throws_ok($$select public.check_auth_rate_limit('sign_in', 'not-a-hash', repeat('b', 64))$$, '22023',
  'invalid_input', 'identifiers arrive hashed');

reset role;
select is_empty('select * from private.security_posture_problems()', 'the posture check passes at the end');

select * from finish();
rollback;
