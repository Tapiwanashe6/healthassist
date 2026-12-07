-- Messaging, body marks and operational metrics (Phase 7b, D46–D50).
--   Alice is in Dr. Keza's care at Inzira (seed). She writes to the Inzira care
--   team; Keza replies and closes. Nobody outside the care team reads it.
--   Body marks on a pre-consultation (patient) and a draft visit (doctor).
--   Metrics: totals only, counts from 1 to 4 withheld, by role.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(74);

\set alice_user  '\'00000000-0000-4000-a000-000000000021\''
\set diane_user  '\'00000000-0000-4000-a000-000000000023\''
\set alice       '\'00000000-0000-4000-d000-000000000021\''
\set keza        '\'00000000-0000-4000-a000-000000000011\''
\set mugisha     '\'00000000-0000-4000-a000-000000000012\''
\set nshuti      '\'00000000-0000-4000-a000-000000000013\''
\set hadmin      '\'00000000-0000-4000-a000-000000000002\''
\set padmin      '\'00000000-0000-4000-a000-000000000001\''
\set inzira      '\'00000000-0000-4000-b000-000000000001\''
\set bwiza       '\'00000000-0000-4000-b000-000000000003\''
\set future_appt '\'00000000-0000-4000-8000-000000000002\''

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select is_empty('select * from private.security_posture_problems()',
  'D45 posture still holds with the Phase 7b tables');
select ok(not (has_table_privilege('authenticated', 'public.conversations', 'INSERT')
               or has_table_privilege('authenticated', 'public.conversations', 'UPDATE')
               or has_table_privilege('authenticated', 'public.messages', 'INSERT')
               or has_table_privilege('authenticated', 'public.body_marks', 'INSERT')
               or has_table_privilege('authenticated', 'public.body_marks', 'DELETE')),
  'clients cannot write conversations, messages or body marks directly');

-- ---------------------------------------------------------------------------
-- D46: who can start and read a conversation
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.start_conversation(%L, 'Question', 'Hello')$$, :bwiza),
  '42501', 'no_care_team_here', 'a patient writes only to a hospital caring for them');
select throws_ok(format($$select public.start_conversation(%L, 'Hi', 'Hello')$$, :inzira),
  '22023', 'message_subject_required', 'a subject is required');
select throws_ok(format($$select public.start_conversation(%L, 'Blood pressure', '   ')$$, :inzira),
  '22023', 'message_length', 'an empty message is refused');
select public.start_conversation(:inzira::uuid, 'Blood pressure readings',
  'My home readings are around 150/95 this week. Should I change anything?') as conv \gset
select results_eq(format($$select sender::text, red_flag_code from public.messages where conversation_id = %L$$, :'conv'),
  $$values ('patient', null::text)$$, 'the first message is stored as the patient''s');
select is((select last_sender::text from public.conversations where id = :'conv'), 'patient',
  'the conversation is waiting for the care team');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty(format('select 1 from public.messages where conversation_id = %L', :'conv'),
  'her doctor at Inzira reads it');
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'message.received' and payload ->> 'conversation_id' = %L$$, :'conv'),
  array[1], 'and is notified');
select ok((select not (payload ? 'body') and not (payload::text like '%150/95%') from public.notifications
           where type = 'message.received' and payload ->> 'conversation_id' = :'conv'),
  'the notification carries no message text (D42)');
select lives_ok(format('select public.record_conversation_view(%L)', :'conv'), 'the doctor''s opening is recorded');

select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.conversations where id = %L', :'conv'),
  'an unverified doctor at the same hospital cannot read it');
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.messages where conversation_id = %L', :'conv'),
  'a doctor at another hospital cannot read it');
select throws_ok(format($$select public.send_message(%L, 'Hello')$$, :'conv'),
  '42501', 'conversation_not_found', 'or write to it');
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.messages where conversation_id = %L', :'conv'),
  'the hospital administrator cannot read it (D4)');
select is_empty(format('select 1 from public.conversations where id = %L', :'conv'), 'nor see the conversation');
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.messages where conversation_id = %L', :'conv'),
  'nor can the platform administrator');
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.messages where conversation_id = %L', :'conv'), 'nor another patient');
select throws_ok(format($$select public.send_message(%L, 'Hello')$$, :'conv'),
  '42501', 'conversation_not_found', 'who cannot write to it either');

-- ---------------------------------------------------------------------------
-- D47: replies, red flags, limits, closing
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.send_message(%L, 'Please keep a diary for a week and bring it in.', 'chest_pain_breathing')$$, :'conv'),
  'the doctor replies');
select results_eq(format($$select sender::text, red_flag_code from public.messages
                           where conversation_id = %L order by created_at desc limit 1$$, :'conv'),
  $$values ('clinician', null::text)$$, 'as a clinician; a red flag on a clinician message is ignored');
select is((select last_sender::text from public.conversations where id = :'conv'), 'clinician',
  'the conversation is no longer waiting');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'message.received' and payload ->> 'conversation_id' = %L$$, :'conv'),
  array[1], 'the patient is notified of the reply');
select throws_ok(format($$select public.send_message(%L, 'x', 'Bad Code!')$$, :'conv'),
  '22023', 'invalid_input', 'a malformed red-flag code is refused');
select lives_ok(format($$select public.send_message(%L, 'Now I have chest pain and cannot breathe', 'chest_pain_breathing')$$, :'conv'),
  'a message the red-flag screen caught is still delivered');
select ok((select urgent from public.conversations where id = :'conv'), 'and marks the conversation urgent');
select throws_ok(format($$select public.close_conversation(%L)$$, :'conv'),
  '42501', 'conversation_not_found', 'a patient cannot close a conversation');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'message.urgent' and payload ->> 'conversation_id' = %L$$, :'conv'),
  array[1], 'the care team gets an urgent notification');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.send_message(:'conv'::uuid, 'Message ' || n) from generate_series(1, 18) n;
select throws_ok(format($$select public.send_message(%L, 'One too many')$$, :'conv'),
  '42501', 'message_limit_reached', 'a patient can send 20 messages in 24 hours');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.close_conversation(%L, 'Seen in clinic.')$$, :'conv'), 'the doctor closes it');
select throws_ok(format($$select public.send_message(%L, 'One more thing')$$, :'conv'),
  '22023', 'conversation_closed', 'nobody writes to a closed conversation');
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.send_message(%L, 'One more thing')$$, :'conv'),
  '22023', 'conversation_closed', 'including the patient');
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'message.closed' and payload ->> 'conversation_id' = %L$$, :'conv'),
  array[1], 'who is told it was closed');
select lives_ok(format($$select public.record_conversation_view(%L)$$, :'conv'), 'the patient reads her own');

reset role;
select throws_ok(format($$update public.messages set body = 'changed' where conversation_id = %L$$, :'conv'),
  'P0001', null, 'messages cannot be edited');
select throws_ok(format($$delete from public.messages where conversation_id = %L$$, :'conv'),
  'P0001', null, 'or deleted');
select throws_ok(format($$update public.conversations set status = 'open', closed_at = null, closed_by = null where id = %L$$, :'conv'),
  'P0001', 'conversation_closed', 'a closed conversation cannot be reopened');
select throws_ok(format($$delete from public.conversations where id = %L$$, :'conv'),
  'P0001', 'conversation_closed', 'or deleted');
select is((select count(*)::int from public.audit_logs where action = 'conversation.viewed' and entity_id = :'conv'::uuid),
  1, 'D47: only the doctor''s opening is audited');
select is_empty($$select 1 from public.audit_logs where metadata::text like '%150/95%'$$,
  'message text never reaches the audit log');

-- ---------------------------------------------------------------------------
-- D48: body marks
-- ---------------------------------------------------------------------------
insert into public.pre_consultations (patient_id, appointment_id, hospital_id, created_by)
values (:alice, :future_appt, :inzira, :alice_user) returning id as pc \gset
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.set_pre_consultation_body_marks(:'pc'::uuid,
  '[{"region": "chest", "kind": "pain"}, {"region": "knee", "side": "left", "kind": "swelling", "note": "Since Monday"}]'),
  2, 'the patient marks two places');
select throws_ok(format($$select public.set_pre_consultation_body_marks(%L, '[{"region": "knee", "kind": "pain"}]')$$, :'pc'),
  '22023', 'invalid_body_marks', 'a knee needs a side');
select throws_ok(format($$select public.set_pre_consultation_body_marks(%L, '[{"region": "chest", "side": "left", "kind": "pain"}]')$$, :'pc'),
  '22023', 'invalid_body_marks', 'the chest has none');
select throws_ok(format($$select public.set_pre_consultation_body_marks(%L, '[{"region": "spleen", "kind": "pain"}]')$$, :'pc'),
  '22023', 'invalid_body_marks', 'only regions from the list');
select throws_ok(format($$select public.set_pre_consultation_body_marks(%L, '[{"region": "chest", "kind": "itchy"}]')$$, :'pc'),
  '22023', 'invalid_body_marks', 'and only known kinds');
select is(public.set_pre_consultation_body_marks(:'pc'::uuid, '[{"region": "lower_back", "kind": "pain"}]'), 1,
  'setting again replaces the marks');
select results_eq('select region from public.body_marks', array['lower_back'], 'she sees her own marks');

select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.set_pre_consultation_body_marks(%L, '[]')$$, :'pc'),
  '42501', 'pre_consultation_not_found', 'nobody else can change them');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.body_marks where pre_consultation_id = %L', :'pc'),
  'doctors see pre-consultation marks only with the shared summary');

reset role;
update public.pre_consultations set status = 'abandoned' where id = :'pc';
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.set_pre_consultation_body_marks(%L, '[]')$$, :'pc'),
  '22023', 'pre_consultation_closed', 'marks are fixed once the pre-consultation ends');
reset role;
select throws_ok(format($$delete from public.body_marks where pre_consultation_id = %L$$, :'pc'),
  'P0001', 'body_marks_locked', 'even for the database owner');
set local role authenticated;

-- A doctor marks the examination on a draft visit.
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.open_patient_chart(:alice::uuid, :inzira::uuid) \gset
select public.start_encounter(:alice::uuid, :inzira::uuid) as enc \gset
select is(public.set_encounter_body_marks(:'enc'::uuid,
  '[{"region": "upper_abdomen", "kind": "pain", "note": "Tender on palpation"}]'), 1,
  'the doctor marks the examination');
select results_eq(format($$select source::text from public.body_marks where encounter_id = %L$$, :'enc'),
  array['clinician'], 'labelled as clinician-recorded');
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.set_encounter_body_marks(%L, '[]')$$, :'enc'),
  '42501', 'encounter_not_found', 'only the author edits a draft''s marks');
select is_empty(format('select 1 from public.body_marks where encounter_id = %L', :'enc'),
  'the patient does not see marks on a draft visit');
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.body_marks where encounter_id = %L', :'enc'),
  'a doctor elsewhere sees nothing');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.save_encounter_draft(:'enc'::uuid, 'Stomach ache (fictional)', 'Two days', 'Tender upper abdomen',
  'Likely gastritis', 'Antacid and review', 'Return if worse', 'Your stomach pain should settle; come back if it gets worse.');
select public.sign_encounter(:'enc'::uuid);
select throws_ok(format($$select public.set_encounter_body_marks(%L, '[]')$$, :'enc'),
  '22023', 'encounter_not_editable', 'marks are fixed once the visit is signed');
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format($$select region from public.body_marks where encounter_id = %L$$, :'enc'),
  array['upper_abdomen'], 'the patient sees them once the visit is signed');
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.body_marks where encounter_id = %L', :'enc'),
  'administrators never see body marks (D4)');

-- ---------------------------------------------------------------------------
-- D49/D50: operational metrics
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select * from public.get_operational_metrics(%L)', :inzira),
  '42501', 'not_hospital_admin', 'doctors do not get hospital metrics');
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select * from public.get_operational_metrics(%L)', :inzira),
  '42501', 'not_hospital_admin', 'nor do patients');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok('select * from public.get_operational_metrics()', '42501', 'not_platform_admin',
  'only platform administrators see all hospitals together');
select throws_ok(format('select * from public.get_operational_metrics(%L)', :bwiza),
  '42501', 'not_hospital_admin', 'a hospital admin sees only their hospital');
select is((select count(*)::int from public.get_operational_metrics(:inzira::uuid, 12)), 3 * 12 + 6,
  'three weekly series over 12 weeks and six window totals');
select is((select count(*)::int from public.get_operational_metrics(:inzira::uuid, 500) where period_start is not null),
  3 * 52, 'at most a year of weeks');
select ok(not exists (select 1 from public.get_operational_metrics(:inzira::uuid)
                      where suppressed and value is not null),
  'a withheld figure never carries its value');
select ok(not exists (select 1 from public.get_operational_metrics(:inzira::uuid)
                      where not suppressed and metric in ('appointments', 'no_shows', 'emergency_accesses')
                        and value between 1 and 4),
  'D50: no weekly count from 1 to 4 is shown');

-- Two emergency openings this week: withheld. Five: shown.
reset role;
insert into public.record_access_sessions (patient_id, accessor_id, hospital_id, basis, justification, expires_at)
select :alice, :keza, :inzira, 'emergency', 'Fictional emergency for the metrics test', now() + interval '1 hour'
from generate_series(1, 2);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format($$select value, suppressed from public.get_operational_metrics(%L)
                           where metric = 'emergency_accesses' and period_start = date_trunc('week', now())::date$$, :inzira),
  $$values (null::numeric, true)$$, 'two emergency openings are shown as "fewer than 5"');
reset role;
insert into public.record_access_sessions (patient_id, accessor_id, hospital_id, basis, justification, expires_at)
select :alice, :keza, :inzira, 'emergency', 'Fictional emergency for the metrics test', now() + interval '1 hour'
from generate_series(1, 3);
set local role authenticated;
select results_eq(format($$select value, suppressed from public.get_operational_metrics(%L)
                           where metric = 'emergency_accesses' and period_start = date_trunc('week', now())::date$$, :inzira),
  $$values (5::numeric, false)$$, 'five are shown');

select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty('select 1 from public.get_operational_metrics() where metric = ''appointments''',
  'the platform administrator sees all hospitals together');
select isnt_empty(format('select 1 from public.get_operational_metrics(%L)', :bwiza), 'or any one hospital');

-- A doctor's own workload.
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select count(*)::int from public.get_my_workload()), 5, 'five workload figures');
select ok((select value >= 0 from public.get_my_workload() where metric = 'draft_visits'),
  'counted from the doctor''s own work');
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select value from public.get_my_workload() where metric = 'conversations_awaiting_reply'), 0,
  'another hospital''s doctor has no conversations to answer');

select * from finish();
rollback;
