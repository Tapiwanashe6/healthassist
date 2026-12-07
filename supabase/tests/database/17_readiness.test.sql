-- Production readiness (Phase 11, D66–D70).
--   D66: no client write policies or grants remain; every former client
--        write is a function that checks the role, validates and audits.
--   D68: daily audit anchors, the weekly report (counts only), sending them,
--        and the chain check comparing anchors.
--   D69: the deployment status for the health check.
--   D70: per-address limits for public endpoints.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(62);

\set padmin   '\'00000000-0000-4000-a000-000000000001\''
\set hadmin   '\'00000000-0000-4000-a000-000000000002\''
\set officer  '\'00000000-0000-4000-a000-000000000003\''
\set padmin2  '\'00000000-0000-4000-a000-000000000004\''
\set keza     '\'00000000-0000-4000-a000-000000000011\''
\set mugisha  '\'00000000-0000-4000-a000-000000000012\''
\set alice    '\'00000000-0000-4000-a000-000000000021\''
\set inzira   '\'00000000-0000-4000-b000-000000000001\''
\set bwiza    '\'00000000-0000-4000-b000-000000000003\''
\set jbosco   '\'00000000-0000-4000-d000-000000000024\''
\set diane    '\'00000000-0000-4000-d000-000000000023\''
\set keza_lic '\'00000000-0000-4000-e000-000000000011\''

select is_empty('select * from private.security_posture_problems()', 'D45 posture holds with Phase 11');

-- ---------------------------------------------------------------------------
-- D66: no client writes left
-- ---------------------------------------------------------------------------
select is((select count(*)::integer from pg_policies where schemaname = 'public' and cmd <> 'SELECT'), 0,
  'no write policy remains on any public table');
select is((select count(*)::integer from information_schema.column_privileges
           where table_schema = 'public' and grantee in ('anon', 'authenticated')
             and privilege_type in ('INSERT', 'UPDATE')), 0,
  'clients hold no column write grant');

create table public.posture_probe2 (id int);
alter table public.posture_probe2 enable row level security;
create policy probe_write on public.posture_probe2 for insert to authenticated with check (true);
select ok(exists (select 1 from private.security_posture_problems() where problem = 'write_policy'
                  and object like 'posture_probe2:%'), 'the posture check flags any new write policy');
drop table public.posture_probe2;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok($$update public.profiles set preferred_locale = 'rw'$$, '42501', null,
  'a direct profile update is refused');
select throws_ok(format($$insert into public.patient_profiles (user_id, full_name, created_by) values (%L, 'X', %L)$$, :alice, :alice),
  '42501', null, 'a direct patient profile insert is refused');
select lives_ok($$select public.set_my_locale('rw')$$, 'the language is changed through the function');
select throws_ok($$select public.set_my_locale('fr')$$, '22023', 'invalid_input', 'only supported languages');
select throws_ok(format($$select public.accept_policies(array[(select id from public.consent_policies where kind = 'record_sharing')])$$),
  '22023', 'invalid_or_outdated_policy', 'record sharing is a consent, not a policy acceptance');
select lives_ok($$select public.accept_policies(array[(select id from public.consent_policies where kind = 'terms')])$$,
  'terms are accepted through the function');
select throws_ok($$select public.save_my_doctor_profile('Cardiology')$$, '42501', 'not_allowed',
  'a patient has no doctor profile');
select throws_ok($$select public.create_hospital('Fictional Clinic', 'fictional-clinic')$$, '42501', 'not_platform_admin',
  'a patient cannot create a hospital');
reset role;
select is((select preferred_locale from public.profiles where id = :alice), 'rw', 'the language was saved');
select isnt_empty(format($$select 1 from public.audit_logs where action = 'profile.locale_changed' and entity_id = %L$$, :alice),
  'the change is audited');
select isnt_empty(format($$select 1 from public.audit_logs where action = 'policy.accepted' and entity_id = %L$$, :alice),
  'the acceptance is audited');

-- Self-registration as a patient.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :officer, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$select public.create_my_patient_profile(current_date + 1, 'female')$$, '22023', 'invalid_date_of_birth',
  'a date of birth in the future is refused');
select isnt(public.create_my_patient_profile('1985-03-02', 'female', 'Fictional Contact', '+250788000000', 'Sister'), null,
  'anyone signed in can create their own patient profile');
select throws_ok($$select public.create_my_patient_profile('1985-03-02', 'female')$$, '23505', 'already_has_record',
  'only once');
reset role;
select is((select full_name from public.patient_profiles where user_id = :officer),
  (select full_name from public.profiles where id = :officer), 'the name comes from the account');

-- Doctor profile.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok($$select public.save_my_doctor_profile('  Internal medicine  ')$$, 'a doctor saves their specialty');
select throws_ok(format($$select public.attach_licence_document(%L, 'not/the/right/path.pdf')$$, :keza_lic),
  '22023', 'invalid_input', 'a licence document must be in the licence''s folder');
select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.attach_licence_document(%L, %L)$$, :keza_lic, :keza || '/' || :keza_lic || '/x.pdf'),
  'P0002', 'licence_not_found', 'nor attach to someone else''s licence');
reset role;
select is((select specialty from public.doctor_profiles where user_id = :keza), 'Internal medicine', 'trimmed and saved');

-- Hospital administration.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.create_department(%L, 'Cardiology')$$, :bwiza), '42501', 'not_hospital_admin',
  'only for the admin''s own hospital');
select public.create_department(:inzira, 'Cardiology (fictional)') as dept \gset
select lives_ok(format($$select public.update_department(%L, 'Cardiology', false)$$, :'dept'), 'and renamed or closed');
select lives_ok(format($$select public.update_doctor_membership(%L, %L, null, true, %L)$$, :inzira, :keza, :'dept'),
  'a doctor is moved to a department');
select throws_ok(format($$select public.update_doctor_membership(%L, %L, 'suspended')$$, :inzira, :alice),
  'P0002', 'doctor_not_at_hospital', 'only doctors of this hospital');
select throws_ok(format($$select public.update_doctor_membership(%L, %L, 'invited')$$, :inzira, :keza),
  '22023', 'invalid_input', 'only active or suspended');
select throws_ok(format($$select public.assign_doctor(%L, %L, %L)$$, :inzira, :diane, :keza),
  'P0002', 'patient_not_registered_here', 'only patients registered here');
select public.assign_doctor(:inzira, :jbosco, :keza) as assignment \gset
select lives_ok(format($$select public.end_care_assignment(%L)$$, :'assignment'), 'an assignment is ended');
select throws_ok(format($$select public.end_care_assignment(%L)$$, :'assignment'), '22023', 'invalid_input', 'once');
select throws_ok(format($$select public.update_unlinked_patient(%L, 'J', '1962-11-20', 'male')$$, :jbosco),
  '22023', 'full_name_required', 'patient details are validated');
select throws_ok($$select public.create_hospital('Fictional Clinic', 'fictional-clinic')$$, '42501', 'not_platform_admin',
  'a hospital admin cannot create hospitals');
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$select public.create_hospital('Fictional Clinic', 'Not A Slug')$$, '22023', 'invalid_input', 'slugs are checked');
select public.create_hospital('Fictional Clinic (test)', 'fictional-clinic-test') as new_hospital \gset
reset role;
select is((select status::text from public.hospitals where id = :'new_hospital'), 'pending', 'a new hospital starts pending');
select is((select count(*)::integer from public.audit_logs where entity_id in (:'dept'::uuid, :'assignment'::uuid, :'new_hospital'::uuid)) >= 3,
  true, 'administration changes are audited');

-- ---------------------------------------------------------------------------
-- D68: anchors and the weekly report
-- ---------------------------------------------------------------------------
select private.create_audit_anchor();
select private.create_audit_anchor();
select is((select count(*)::integer from private.audit_anchors), 1, 'one anchor per chain position');
select is((select row_hash from private.audit_anchors),
  (select a.row_hash from public.audit_logs a join private.audit_anchors x on x.chain_seq = a.chain_seq),
  'the anchor is the hash of that entry');
select private.create_weekly_report();
select is((select count(*)::integer from private.operator_reports where status = 'pending'), 2,
  'an anchor email and a weekly report are waiting');
select ok((select (body - array['period_start', 'period_end', 'emergency_accesses', 'emergency_unjustified',
                                'emergency_unreviewed', 'data_requests_open', 'data_requests_overdue',
                                'security_alerts', 'security_alerts_unacknowledged', 'fhir_clients_active',
                                'fhir_requests', 'fhir_patients', 'deliveries_failed', 'last_anchor_seq']) = '{}'::jsonb
           from private.operator_reports where kind = 'weekly'),
  'the weekly report holds only the listed counts');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok('select * from public.claim_operator_reports(10)', '42501', null, 'a signed-in user cannot claim reports');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
create temporary table claimed_reports on commit drop as select * from public.claim_operator_reports(10);
reset role;
select is((select count(*)::integer from claimed_reports), 2, 'the worker claims both');
select ok((select 'platform.admin@example.test' = any (admin_emails) from claimed_reports limit 1),
  'with the platform administrators as fallback recipients');
select id as report_id from claimed_reports where kind = 'weekly' \gset
set local role service_role;
select lives_ok(format($$select public.complete_operator_report(%L, true)$$, :'report_id'), 'a report is marked sent');
select throws_ok(format($$select public.complete_operator_report(%L, true)$$, :'report_id'), '55000', 'delivery_not_claimed',
  'only once');
reset role;
select isnt_empty('select 1 from public.audit_logs where action = ''report.sent''', 'sending is audited');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select anchors_checked, first_anchor_mismatch from public.verify_audit_chain()',
  $$values (1::bigint, null::bigint)$$, 'the chain matches its anchor');
reset role;
-- A rebuilt chain no longer matches what was emailed out (simulated by
-- changing the anchor, which a superuser rebuilding the log amounts to).
update private.audit_anchors set row_hash = repeat('a', 64);
select chain_seq as anchor_seq from private.audit_anchors \gset
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select first_anchor_mismatch from public.verify_audit_chain()), :'anchor_seq'::bigint,
  'a mismatch with an anchor is reported');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok('select public.send_operator_reports_now()', '42501', 'not_platform_admin',
  'only a platform admin can send a report now');
select set_config('request.jwt.claims', json_build_object('sub', :padmin2, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok('select public.send_operator_reports_now()', 'a platform admin can');
select lives_ok('select public.send_operator_reports_now() from generate_series(1, 9)', 'up to ten times');
select throws_ok('select public.send_operator_reports_now()', '54000', 'rate_limited', 'but not more than ten an hour');
reset role;
select is((select count(*)::integer from private.operator_reports where kind = 'weekly'), 11, 'each queues a weekly report');

-- ---------------------------------------------------------------------------
-- D70: per-address limits
-- ---------------------------------------------------------------------------
select max(version) as latest_migration from supabase_migrations.schema_migrations \gset
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$select public.take_public_rate_limit('anything', repeat('a', 64))$$, '22023', 'invalid_input',
  'only known buckets');
select throws_ok($$select public.take_public_rate_limit('unsubscribe_ip', '127.0.0.1')$$, '22023', 'invalid_input',
  'only keyed hashes, never an address');
select ok((select bool_and(public.take_public_rate_limit('unsubscribe_ip', repeat('b', 64))) from generate_series(1, 30)),
  'thirty a minute from one address');
select is(public.take_public_rate_limit('unsubscribe_ip', repeat('b', 64)), false, 'then refused');
select is(public.take_public_rate_limit('unsubscribe_ip', repeat('c', 64)), true, 'other addresses are not affected');

-- D69: deployment status.
select results_eq('select schema_version, seed_accounts_present from public.deployment_status()',
  format($$values (%L::text, true)$$, :'latest_migration'),
  'the schema version, and that this database holds the fictional seed accounts');
reset role;
set local role authenticated;
select throws_ok('select * from public.deployment_status()', '42501', null, 'signed-in users cannot read it');
reset role;

select is((select count(*)::integer from cron.job where jobname in ('healthassist-audit-anchor', 'healthassist-weekly-report')), 2,
  'the anchor and weekly report are scheduled');

select is_empty('select * from private.security_posture_problems()', 'the posture check passes at the end');

select * from finish();
rollback;
