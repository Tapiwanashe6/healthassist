-- AI pre-consultation (Phase 4, D27–D30): AI processing consent, ownership,
-- server-only AI writes, limits, urgent flags, report versions, sharing via a
-- report_share consent, doctor access only with chart session + consent, and
-- revocation.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(54);

\set alice_user '\'00000000-0000-4000-a000-000000000021\''
\set diane_user '\'00000000-0000-4000-a000-000000000023\''
\set alice      '\'00000000-0000-4000-d000-000000000021\''
\set diane      '\'00000000-0000-4000-d000-000000000023\''
\set keza       '\'00000000-0000-4000-a000-000000000011\''
\set mugisha    '\'00000000-0000-4000-a000-000000000012\''
\set hadmin     '\'00000000-0000-4000-a000-000000000002\''
\set hospital   '\'00000000-0000-4000-b000-000000000001\''
\set alice_next '\'00000000-0000-4000-8000-000000000002\''
\set diane_appt '\'00000000-0000-4000-8000-0000000000d1\''
\set diane_appt2 '\'00000000-0000-4000-8000-0000000000d2\''

-- Fixtures: Diane is registered and has two upcoming appointments with Dr. Keza.
insert into public.hospital_patient_registrations (hospital_id, patient_id, registered_by) values (:hospital, :diane, :hadmin);
insert into public.appointments (id, patient_id, hospital_id, doctor_id, starts_at, ends_at, status, created_by, created_via) values
  (:diane_appt, :diane, :hospital, :keza, now() + interval '3 days', now() + interval '3 days 30 minutes', 'scheduled', :hadmin, 'staff'),
  (:diane_appt2, :diane, :hospital, :keza, now() + interval '9 days', now() + interval '9 days 30 minutes', 'scheduled', :hadmin, 'staff');
select id as sharing_policy from public.consent_policies where kind = 'record_sharing' and jurisdiction_code = 'RW' and locale = 'en' \gset

-- ---------------------------------------------------------------------------
-- Structure: RLS everywhere, no client writes, AI writes are server-only
-- ---------------------------------------------------------------------------
select is((select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity
            and relname in ('pre_consultations', 'pre_consultation_messages', 'pre_consultation_reports', 'urgent_flags',
                            'reported_symptoms', 'reported_medications', 'reported_allergies', 'reported_conditions',
                            'ai_usage_events')), 9, 'every Phase 4 table has RLS');
select ok(not (has_table_privilege('authenticated', 'public.pre_consultations', 'INSERT')
               or has_table_privilege('authenticated', 'public.pre_consultation_messages', 'INSERT')
               or has_table_privilege('authenticated', 'public.pre_consultation_reports', 'INSERT')
               or has_table_privilege('authenticated', 'public.urgent_flags', 'INSERT')
               or has_table_privilege('authenticated', 'public.reported_symptoms', 'INSERT')
               or has_table_privilege('authenticated', 'public.ai_usage_events', 'SELECT')),
  'clients cannot write Phase 4 tables or read AI usage');
select ok(not (has_function_privilege('authenticated', 'public.ai_record_turn(uuid, bigint, text, text, text, text, jsonb, text, text, integer, integer, bigint)', 'EXECUTE')
               or has_function_privilege('authenticated', 'public.ai_save_report(uuid, jsonb, text, integer, integer, bigint)', 'EXECUTE')
               or has_function_privilege('authenticated', 'public.ai_record_urgent(uuid, public.urgent_flag_source, text, text, text, text, integer, integer, bigint)', 'EXECUTE')
               or has_function_privilege('authenticated', 'public.ai_usage_today_micro_usd()', 'EXECUTE')),
  'signed-in users cannot write AI-authored content');
select ok(has_function_privilege('service_role', 'public.ai_record_turn(uuid, bigint, text, text, text, text, jsonb, text, text, integer, integer, bigint)', 'EXECUTE'),
  'the server role can record AI turns');

-- ---------------------------------------------------------------------------
-- AI processing consent and starting
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.start_pre_consultation(%L)', :diane_appt),
  '42501', 'ai_consent_required', 'the AI processing policy must be accepted first');
select lives_ok('select public.accept_ai_processing()', 'the patient accepts AI processing');
select public.start_pre_consultation(:diane_appt::uuid) as pc \gset
select isnt(:'pc'::uuid, null::uuid, 'a pre-consultation starts for the patient''s own upcoming appointment');
select is(public.start_pre_consultation(:diane_appt::uuid), :'pc'::uuid, 'starting again returns the same pre-consultation');
select throws_ok(format('select public.start_pre_consultation(%L)', :alice_next),
  '22023', 'appointment_not_eligible', 'nobody prepares for someone else''s appointment');

-- ---------------------------------------------------------------------------
-- Messages: ownership, validation, no forging AI content
-- ---------------------------------------------------------------------------
select public.append_patient_message(:'pc'::uuid, 'I have had a sore throat for three days (fictional)') as msg1 \gset
select isnt(:'msg1'::bigint, null::bigint, 'the patient sends a message');
select throws_ok(format($$select public.append_patient_message(%L, '   ')$$, :'pc'),
  '22023', 'invalid_message', 'an empty message is refused');
select throws_ok(format($$insert into public.pre_consultation_messages (pre_consultation_id, role, content) values (%L, 'assistant', 'forged')$$, :'pc'),
  '42501', null, 'a patient cannot write assistant messages');
select throws_ok(format($$select public.ai_record_turn(%L, %s, null, 'forged', null, 'passed', '{}', 'x', 'x', 0, 0, 0)$$, :'pc', :'msg1'),
  '42501', null, 'a patient cannot call the server-only AI functions');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.pre_consultation_messages where pre_consultation_id = %L', :'pc'),
  'another patient cannot read the conversation');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.pre_consultation_messages where pre_consultation_id = %L', :'pc'),
  'the assigned doctor cannot read the conversation');
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.pre_consultations where id = %L', :'pc'),
  'hospital admins cannot see pre-consultations (D4)');

-- The server records the AI's reply.
reset role;
set local role service_role;
select lives_ok(format($$select public.ai_record_turn(%L, %s, null, 'How bad is the pain, from mild to severe?', null, 'passed',
                         '{"chief_concern":"sore throat"}', 'test-model', 'intake-test', 120, 30, 250)$$, :'pc', :'msg1'),
  'the server records the AI reply');
select ok(public.ai_usage_today_micro_usd() >= 250, 'usage is recorded for the daily cap');
reset role;
select is((select guard_result from public.pre_consultation_messages where pre_consultation_id = :'pc'::uuid and role = 'assistant'),
  'passed', 'the output-guard result is stored with the reply');

-- Session limit (40 patient messages).
update public.pre_consultations set patient_turns = 40 where id = :'pc'::uuid;
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.append_patient_message(%L, 'one more')$$, :'pc'),
  '22023', 'session_limit_reached', 'at most 40 patient messages per pre-consultation');
reset role;
update public.pre_consultations set patient_turns = 1 where id = :'pc'::uuid;

-- ---------------------------------------------------------------------------
-- Reports: AI versions (server only), patient edits as new versions
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.save_report_edit(%L, '{"chief_concern":{}}')$$, :'pc'),
  '22023', 'report_not_ready', 'there is nothing to edit before the report exists');

reset role;
set local role service_role;
select is(public.ai_save_report(:'pc'::uuid,
  '{"chief_concern":{"summary":"Sore throat","patient_quote":"I have had a sore throat for three days (fictional)"},
    "symptoms":[{"name":"Sore throat","body_region":"throat","onset":"three days ago","severity":"moderate","patient_quote":"sore throat for three days"}],
    "medications":[],"allergies":[],"conditions":[],"patient_questions":[],"missing_or_unclear":["Fever not asked"]}',
  'test-model', 500, 300, 900), 1, 'the server saves the AI report as version 1');
reset role;
select is((select status from public.pre_consultations where id = :'pc'::uuid), 'report_ready'::public.pre_consultation_status,
  'the report is ready for the patient to review');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.save_report_edit(:'pc'::uuid,
  '{"chief_concern":{"summary":"Sore throat and earache","patient_quote":"I have had a sore throat for three days (fictional)"},
    "symptoms":[{"name":"Sore throat","body_region":"throat","onset":"three days ago","severity":"moderate","patient_quote":"sore throat for three days"},
                {"name":"Earache","body_region":"ear","onset":"yesterday","severity":"mild","patient_quote":"my ear hurts too"}],
    "medications":[{"name":"Paracetamol","how_taken":"once yesterday","patient_quote":"I took paracetamol"}],
    "allergies":[],"conditions":[],"patient_questions":[],"missing_or_unclear":[]}'), 2,
  'the patient''s edit is a new version');
select results_eq(format('select author::text from public.pre_consultation_reports where pre_consultation_id = %L order by version', :'pc'),
  array['ai', 'patient'], 'every version keeps its author');

reset role;
select throws_ok(format($$update public.pre_consultation_reports set content = '{}' where pre_consultation_id = %L$$, :'pc'),
  'P0001', null, 'report versions are append-only');
update public.pre_consultations set report_generations = 3 where id = :'pc'::uuid;
set local role service_role;
select throws_ok(format($$select public.ai_save_report(%L, '{}', 'x', 0, 0, 0)$$, :'pc'),
  '22023', 'report_limit_reached', 'at most three AI report generations');
reset role;

-- ---------------------------------------------------------------------------
-- Before sharing, the doctor sees nothing
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.get_pre_consultation_report(%L)', :'pc'),
  '42501', 'no_access', 'the doctor cannot read a report that has not been shared');
select public.open_patient_chart(:diane::uuid, :hospital::uuid) as own_session \gset
select throws_ok(format('select public.get_pre_consultation_report(%L)', :'pc'),
  '42501', 'no_access', 'an own-hospital chart session (D31) does not show an unshared report');
select public.close_patient_chart(:'own_session'::uuid);

-- ---------------------------------------------------------------------------
-- Sharing creates a report_share consent for this report only
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.share_pre_consultation_report(:'pc'::uuid, :'sharing_policy'::uuid) as consent \gset
select is((select scope::text || '/' || created_via::text || '/' || grantee_hospital_id::text from public.sharing_consents where id = :'consent'::uuid),
  'selected/report_share/' || :hospital, 'sharing creates a selected, report_share consent for the hospital');
select results_eq(format($$select resource_type::text || ':' || resource_id::text from public.sharing_consent_items where consent_id = %L$$, :'consent'),
  array['pre_consultation_report:' || :'pc'], 'the consent covers this report only');
select results_eq(format('select count(*)::int from public.reported_symptoms where pre_consultation_id = %L', :'pc'), array[2],
  'the shared version''s symptoms are recorded as patient-reported');
select throws_ok(format($$select public.save_report_edit(%L, '{}')$$, :'pc'),
  '22023', 'report_not_ready', 'a shared report cannot be edited');

reset role;
select isnt_empty(format($$select 1 from public.notifications where user_id = %L and type = 'pre_consultation.shared'
                           and payload ->> 'pre_consultation_id' = %L$$, :keza, :'pc'),
  'the assigned doctor is notified');

-- ---------------------------------------------------------------------------
-- The doctor: chart session + consent
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format('select shared_report_id from public.get_doctor_appointments() where id = %L', :diane_appt),
  format('select %L::uuid', :'pc'), 'the doctor''s schedule links the shared report');
select throws_ok(format('select public.get_pre_consultation_report(%L)', :'pc'),
  '42501', 'no_access', 'reading needs an open chart session');
select lives_ok(format($$select public.open_patient_chart(%L, %L, 'Pre-consultation review')$$, :diane, :hospital),
  'the assigned doctor opens the chart (appointment + consent)');
select is(public.get_pre_consultation_report(:'pc'::uuid) -> 'content' -> 'chief_concern' ->> 'summary', 'Sore throat and earache',
  'the doctor reads the shared version');
select ok((public.get_pre_consultation_report(:'pc'::uuid) ->> 'edited_by_patient')::boolean, 'the doctor sees that the patient edited it');
select isnt_empty(format('select 1 from public.reported_symptoms where pre_consultation_id = %L', :'pc'),
  'the doctor reads the reported symptoms under consent');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.get_pre_consultation_report(%L)', :'pc'),
  '42501', 'no_access', 'hospital admins never read the report (D4)');
select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.get_pre_consultation_report(%L)', :'pc'),
  '42501', 'no_access', 'another doctor cannot read it');

reset role;
select isnt_empty(format($$select 1 from public.audit_logs where action = 'pre_consultation.report_viewed' and entity_id = %L$$, :'pc'),
  'every read by the doctor is audited');
select is(private.count_patient_records(:diane::uuid, 'pre_consultation_report'), 1, 'the consent preview counts shared reports');

-- ---------------------------------------------------------------------------
-- Revoking removes access
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.revoke_sharing_consent(%L, 'Changed my mind')$$, :'consent'), 'the patient revokes the consent');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.get_pre_consultation_report(%L)', :'pc'),
  '42501', 'no_access', 'after revocation the doctor cannot read the report');
select is_empty(format('select 1 from public.reported_symptoms where pre_consultation_id = %L', :'pc'),
  'after revocation the reported items are hidden too');

-- ---------------------------------------------------------------------------
-- Urgent flags stop the chat; withdrawal stops new sessions
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.start_pre_consultation(:diane_appt2::uuid) as pc2 \gset
reset role;
set local role service_role;
select lives_ok(format($$select public.ai_record_urgent(%L, 'rule', 'chest_pain_breathing', 'Chest pain with breathlessness',
                         'Please go to the nearest health facility now.')$$, :'pc2'), 'the server records an urgent flag');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.append_patient_message(%L, 'hello')$$, :'pc2'),
  '22023', 'pre_consultation_closed', 'an urgent flag stops the chat');
reset role;
select ok((select payload = jsonb_build_object('appointment_id', :diane_appt2::uuid) from public.notifications
           where user_id = :keza::uuid and type = 'pre_consultation.urgent_advice'),
  'the doctor is told the patient was advised to seek care, without symptom detail');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok('select public.accept_ai_processing()', 'Alice accepts AI processing');
select public.start_pre_consultation(:alice_next::uuid) as pc3 \gset
reset role;
insert into public.pre_consultation_messages (pre_consultation_id, role, content)
select :'pc3'::uuid, 'patient', 'message ' || g from generate_series(1, 60) g;
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.append_patient_message(%L, 'one more')$$, :'pc3'),
  '22023', 'hourly_limit_reached', 'at most 60 patient messages per hour');
select lives_ok('select public.withdraw_ai_processing()', 'the patient withdraws AI processing consent');
select is((select status from public.pre_consultations where id = :'pc3'::uuid), 'abandoned'::public.pre_consultation_status,
  'withdrawal stops unfinished pre-consultations');

select * from finish();
rollback;
