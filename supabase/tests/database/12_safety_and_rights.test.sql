-- Safety and patient rights (Phase 7a, D41–D45).
--   Emergency access: Dr. Nshuti (Bwiza) has no care relationship with Samuel,
--   who is registered at Bwiza (seed). The session is read-only, short, capped
--   at three a day, notified to the patient and reviewed by an administrator.
--   Notifications: marked read only through a function; safe payloads only.
--   Data-protection requests: Esther's copy, correction, erasure and objection.
--   Posture: RLS on every table, no unreviewed client writes (D45).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(94);

\set samuel_user '\'00000000-0000-4000-a000-000000000022\''
\set esther_user '\'00000000-0000-4000-a000-000000000025\''
\set alice_user  '\'00000000-0000-4000-a000-000000000021\''
\set samuel      '\'00000000-0000-4000-d000-000000000022\''
\set esther      '\'00000000-0000-4000-d000-000000000025\''
\set keza        '\'00000000-0000-4000-a000-000000000011\''
\set nshuti      '\'00000000-0000-4000-a000-000000000013\''
\set uwase       '\'00000000-0000-4000-a000-000000000014\''
\set hadmin      '\'00000000-0000-4000-a000-000000000002\''
\set padmin      '\'00000000-0000-4000-a000-000000000001\''
\set inzira      '\'00000000-0000-4000-b000-000000000001\''
\set umucyo      '\'00000000-0000-4000-b000-000000000002\''
\set bwiza       '\'00000000-0000-4000-b000-000000000003\''
\set why         '\'Unconscious on arrival; need allergies and current medicines\''

-- ---------------------------------------------------------------------------
-- D45 posture: every table has RLS; client writes are only the reviewed ones
-- ---------------------------------------------------------------------------
select is_empty('select * from private.security_posture_problems()',
  'D45: every table has RLS, and clients hold no unreviewed write privilege');

create table public.posture_probe (id int);
grant insert on public.posture_probe to authenticated;
select set_eq($$select problem from private.security_posture_problems() where object like '%posture_probe%'$$,
  array['rls_disabled', 'table_write_grant', 'column_write_not_allowed'],
  'the posture check catches a table without RLS and a client write grant');
drop table public.posture_probe;

select ok(not has_function_privilege('authenticated', 'private.security_posture_problems()', 'execute'),
  'clients cannot run the posture check');
select ok(not (has_table_privilege('authenticated', 'public.notifications', 'UPDATE')
               or has_column_privilege('authenticated', 'public.notifications', 'read_at', 'UPDATE')),
  'D42: clients can no longer update notifications directly');
select ok(not (has_table_privilege('authenticated', 'public.data_subject_requests', 'INSERT')
               or has_table_privilege('authenticated', 'public.data_subject_requests', 'UPDATE')
               or has_table_privilege('authenticated', 'public.retention_rules', 'INSERT')
               or has_table_privilege('authenticated', 'public.emergency_access_reviews', 'INSERT')),
  'clients cannot write requests, retention rules or reviews directly');
select is_empty('select 1 from public.retention_rules', 'D44: retention rules are empty until counsel fills them');
select is((select data_request_days from public.jurisdictions where code = 'RW'), 30,
  'D44: Rwanda answers within 30 days by default');
select throws_ok(format($$insert into public.notifications (user_id, type, payload)
                         values (%L, 'encounter.signed', '{"diagnosis": "Asthma"}')$$, :samuel_user),
  '23514', null, 'D42: a notification cannot carry clinical details');
select throws_ok(format($$insert into public.notifications (user_id, type, payload)
                         values (%L, 'encounter.signed', '{"encounter_id": {"note": "x"}}')$$, :samuel_user),
  '23514', null, 'nor nested values under an allowed key');

-- ---------------------------------------------------------------------------
-- D41: emergency access
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);

select is_empty(format('select 1 from public.patient_profiles where id = %L', :samuel),
  'without care or emergency, Dr. Nshuti cannot see Samuel');
select throws_ok(format('select public.open_patient_chart(%L, %L)', :samuel, :bwiza),
  '42501', 'no_care_relationship', 'the ordinary route still needs a care relationship');
select throws_ok(format($$select public.open_emergency_chart(%L, 'HA-SMH4P8Q3', 'Too short')$$, :bwiza),
  '22023', 'emergency_justification_required', 'a justification of at least 20 characters is required');
select is(public.open_emergency_chart(:bwiza::uuid, 'HA-ZZZZZZZZ', :why), null,
  'an unknown record number finds no patient');
select is(public.open_emergency_chart(:bwiza::uuid, 'HA-AXR7K2M9', :why), null,
  'a patient not registered at this hospital gets the same answer');
select is((select count(*)::int from public.record_access_sessions where accessor_id = :nshuti::uuid), 0,
  'and no session is opened');
select throws_ok(format($$select public.open_emergency_chart(%L, 'HA-SMH4P8Q3', %L)$$, :inzira, :why),
  '42501', 'not_an_active_verified_doctor', 'only at a hospital where the doctor practises');

select is(public.open_emergency_chart(:bwiza::uuid, ' ha-smh4p8q3 ', :why), :samuel::uuid,
  'a verified doctor opens an emergency chart from the record number');
select id as em1 from public.record_access_sessions
where accessor_id = :nshuti::uuid and basis = 'emergency' and closed_at is null \gset
select is((select expires_at - opened_at from public.record_access_sessions where id = :'em1'),
  interval '60 minutes', 'it lasts the hospital''s emergency window (60 minutes)');
select is((select justification from public.record_access_sessions where id = :'em1'), :why,
  'the justification is stored with the session');
select isnt_empty(format('select 1 from public.patient_profiles where id = %L', :samuel),
  'during the emergency the doctor sees who the patient is');
select ok(public.can_view_patient_record(:samuel::uuid, :inzira::uuid, 'encounter', null),
  'and can read records from every hospital');
select throws_ok(format('select public.start_encounter(%L, %L)', :samuel, :bwiza),
  '42501', 'no_care_relationship', 'but cannot write without a care relationship');

-- Read-only even for a treating doctor (Keza cares for Samuel at Inzira).
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.open_patient_chart(:samuel::uuid, :inzira::uuid, null, true, :why) as em_keza \gset
select throws_ok(format('select public.start_encounter(%L, %L)', :samuel, :inzira),
  '42501', 'chart_session_required', 'D41: an emergency session is read-only');
select throws_ok(format($$select public.add_medication(%L, %L, 'Paracetamol')$$, :samuel, :inzira),
  '42501', 'chart_session_required', 'no medicine can be added during it');
select public.open_patient_chart(:samuel::uuid, :inzira::uuid) as keza_normal \gset
select lives_ok(format('select public.start_encounter(%L, %L)', :samuel, :inzira),
  'reopening the chart normally restores writing');
select is((select closed_reason from public.record_access_sessions where id = :'em_keza'), 'superseded',
  'and closes the emergency session');

-- Daily cap: three per doctor in 24 hours.
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.open_emergency_chart(%L, 'HA-SMH4P8Q3', %L)$$, :bwiza, :why),
  'a second emergency the same day');
select lives_ok(format($$select public.open_emergency_chart(%L, 'HA-EMK8V4N6', %L)$$, :bwiza, :why),
  'a third');
select throws_ok(format($$select public.open_emergency_chart(%L, 'HA-SMH4P8Q3', %L)$$, :bwiza, :why),
  '42501', 'emergency_limit_reached', 'a fourth within 24 hours is refused');
select is_empty('select * from public.get_emergency_access_reviews()', 'doctors cannot see the review queue');

-- Guessing record numbers: each failure is audited; ten in 24 hours lock emergency access.
select set_config('request.jwt.claims', json_build_object('sub', :uwase, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.open_emergency_chart('00000000-0000-4000-b000-000000000004', 'HA-ZZZZZZZ' || n, :why)
from generate_series(1, 9) n;
select is(public.open_emergency_chart('00000000-0000-4000-b000-000000000004', 'HA-ZZZZZZZA', :why), null,
  'the tenth failed lookup still answers "no patient"');
select throws_ok(format($$select public.open_emergency_chart(%L, 'HA-EMK8V4N6', %L)$$, '00000000-0000-4000-b000-000000000004', :why),
  '42501', 'emergency_limit_reached', 'after ten failed lookups even a valid number is refused');
reset role;
select is((select count(*)::int from public.audit_logs where actor_id = :uwase::uuid and action = 'emergency.lookup_failed'), 10,
  'every failed lookup is in the audit log');
select is((select count(*)::int from public.audit_logs where actor_id = :nshuti::uuid and action = 'emergency.lookup_failed'), 2,
  'including Dr. Nshuti''s two');
set local role authenticated;

-- The patient is told at once and sees the justification.
select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'access.emergency_opened' and payload ->> 'session_id' = %L$$, :'em1'),
  array[1], 'Samuel is notified of the emergency opening');
select results_eq(format($$select basis::text, justification, review_outcome::text
                           from public.get_my_access_history() where id = %L$$, :'em1'),
  format($$values ('emergency', %L, null::text)$$, :why),
  'his access history shows the emergency, the justification and no review yet');

reset role;
select isnt_empty(format($$select 1 from public.audit_logs where action = 'chart.emergency_opened'
                           and entity_id = %L and actor_id = %L$$, :'em1', :nshuti),
  'the emergency opening is audited');
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'emergency.review_needed' and payload ->> 'session_id' = %L$$, :'em1'),
  array[2], 'both platform administrators are asked to review (Bwiza has no hospital admin)');
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'emergency.review_needed' and payload ->> 'session_id' = %L$$, :'em_keza'),
  array[3], 'an Inzira emergency asks the Inzira admin and the platform admins');
-- Keza is also an Inzira administrator, to test that nobody reviews their own.
insert into public.hospital_memberships (user_id, hospital_id, role, status, invited_by)
values (:keza, :inzira, 'admin', 'active', :hadmin);
set local role authenticated;

-- ---------------------------------------------------------------------------
-- D41 review
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.review_emergency_access(%L, 'justified')$$, :'em_keza'),
  '42501', 'cannot_review_own_emergency', 'nobody reviews their own emergency');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.get_emergency_access_reviews(true)', array[1],
  'the Inzira admin sees only Inzira''s pending emergency');
select throws_ok(format($$select public.review_emergency_access(%L, 'justified')$$, :'em1'),
  '42501', 'emergency_session_not_found', 'and cannot review another hospital''s');
select is((select emergencies_unreviewed from public.get_safety_counts(:inzira::uuid)), 1,
  'the Inzira dashboard counts one unreviewed emergency');
select lives_ok(format($$select public.review_emergency_access(%L, 'justified')$$, :'em_keza'),
  'the Inzira admin marks it justified');

select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.get_emergency_access_reviews(true)', array[3],
  'the platform admin sees the three pending Bwiza emergencies');
select results_eq(format('select record_number from public.get_emergency_access_reviews() where session_id = %L', :'em1'),
  array['HA-SMH4P8Q3'], 'the queue shows the record number and the justification, not the name');
select throws_ok(format($$select public.review_emergency_access(%L, 'unjustified')$$, :'em1'),
  '22023', 'emergency_review_notes_required', 'an unjustified outcome needs notes');
select lives_ok(format($$select public.review_emergency_access(%L, 'unjustified', 'Patient was stable and could consent.')$$, :'em1'),
  'the platform admin records the outcome');
select throws_ok(format($$select public.review_emergency_access(%L, 'justified')$$, :'em1'),
  '23505', 'emergency_already_reviewed', 'a case is reviewed once');
select is((select emergencies_unreviewed from public.get_safety_counts()), 2,
  'the platform dashboard counts the two still unreviewed');

select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select review_outcome::text from public.get_my_access_history() where id = :'em1'), 'unjustified',
  'Samuel sees the review outcome');
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'access.emergency_reviewed' and payload ->> 'session_id' = %L$$, :'em1'),
  array[1], 'and is notified of it');
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq($$select count(*)::int from public.notifications
                    where type = 'access.emergency_reviewed' and payload ->> 'outcome' = 'unjustified'$$,
  array[1], 'so is the doctor');

-- ---------------------------------------------------------------------------
-- D42: notifications inbox
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$update public.notifications set read_at = now()$$, '42501', null,
  'a client cannot update notifications directly');
select ok(public.mark_notifications_read(array[(select id from public.notifications
                                                 where type = 'access.emergency_reviewed' limit 1)]) = 1,
  'one notification is marked read');
select ok((select count(*) from public.notifications where read_at is null) > 0, 'the others stay unread');
select ok(public.mark_notifications_read() > 0, 'mark all as read');
select results_eq('select count(*)::int from public.notifications where read_at is null', array[0],
  'nothing is left unread');

select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select id as padmin_note from public.notifications where read_at is null limit 1 \gset
select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.mark_notifications_read(array[:'padmin_note'::uuid]), 0,
  'nobody can mark someone else''s notifications');
reset role;
select is((select read_at from public.notifications where id = :'padmin_note'), null,
  'the administrator''s notification is untouched');
select isnt_empty(format($$select 1 from public.audit_logs where action = 'notifications.marked_read' and actor_id = %L$$, :samuel_user),
  'marking read is audited');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- D43: data-protection requests (Esther)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.record_my_data_export() as export_id \gset
select results_eq(format($$select kind::text, status::text from public.data_subject_requests where id = %L$$, :'export_id'),
  $$values ('access', 'completed')$$, 'a download is recorded as a completed access request');
select throws_ok($$select public.submit_data_request('access', 'Please send me everything')$$,
  '22023', 'invalid_input', 'access is the immediate download, not a queued request');
select throws_ok(format($$select public.submit_data_request('correction', 'Wrong', %L)$$, :bwiza),
  '22023', 'data_request_details_required', 'a request needs at least 10 characters of detail');
select throws_ok(format($$select public.submit_data_request('correction', 'My asthma diagnosis date is wrong', %L)$$, :umucyo),
  '22023', 'hospital_not_holding_records', 'a correction goes to a hospital she is registered at');
select throws_ok($$select public.submit_data_request('correction', 'My asthma diagnosis date is wrong')$$,
  '22023', 'hospital_not_holding_records', 'a correction must name the hospital');
select throws_ok(format($$select public.submit_data_request('erasure', 'Please delete my whole record', %L)$$, :bwiza),
  '22023', 'invalid_input', 'erasure goes to the platform, not a hospital');

select public.submit_data_request('correction', 'My asthma diagnosis date is wrong', :bwiza::uuid,
  'encounter', '00000000-0000-4000-7000-0000000000e2'::uuid) as fix_id \gset
select ok((select due_at between now() + interval '29 days 23 hours' and now() + interval '30 days 1 hour'
           from public.data_subject_requests where id = :'fix_id'),
  'D44: the answer is due in 30 days');
select public.submit_data_request('erasure', 'Please delete my whole record') as erase_id \gset
select public.submit_data_request('objection', 'I object to my data being used for analytics') as object_id \gset
select results_eq('select count(*)::int from public.data_subject_requests', array[4],
  'Esther sees all her requests');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.data_subject_requests', 'another patient sees none of them');

select set_config('request.jwt.claims', json_build_object('sub', :uwase, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.data_subject_requests', 'a doctor at another hospital sees none');
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.data_subject_requests', 'hospital admins never see request text (D4)');

select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select id from public.data_subject_requests', array[:'fix_id'::uuid],
  'her Bwiza doctor sees the correction only');
select results_eq(format($$select count(*)::int from public.notifications
                           where type = 'data_request.received' and payload ->> 'request_id' = %L$$, :'fix_id'),
  array[1], 'and is notified of it');
select throws_ok(format($$select public.answer_data_request(%L, 'completed', 'Done')$$, :'fix_id'),
  '22023', 'data_request_response_required', 'an answer needs a written response');
select throws_ok(format($$select public.answer_data_request(%L, 'completed', 'Not mine to answer here')$$, :'erase_id'),
  '42501', 'data_request_not_found', 'a doctor cannot answer an erasure request');
select lives_ok(format($$select public.answer_data_request(%L, 'completed', 'Diagnosis date amended in the visit record.')$$, :'fix_id'),
  'the doctor answers the correction');
select throws_ok(format($$select public.answer_data_request(%L, 'declined', 'Changed my mind on this')$$, :'fix_id'),
  '22023', 'data_request_closed', 'an answered request cannot be answered again');

select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select set_eq('select id from public.data_subject_requests', array[:'erase_id'::uuid, :'object_id'::uuid],
  'the platform admin sees erasure and objection, not the correction or the download');
select is((select rights_open from public.get_safety_counts()), 2, 'the platform dashboard counts two open');
select throws_ok(format($$select public.answer_data_request(%L, 'declined', 'Legal duty')$$, :'erase_id'),
  '22023', 'data_request_response_required', 'refusing erasure must state the legal reason in full');
select lives_ok(format($$select public.answer_data_request(%L, 'declined',
  'Medical records must be kept under the health records retention duty; your record stays, restricted to you and those you share with.')$$, :'erase_id'),
  'the platform admin proposes declining erasure with the legal reason');
select results_eq(format($$select status::text from public.data_subject_requests where id = %L$$, :'erase_id'),
  array['open'], 'D55: a refusal stays open until a second administrator confirms it');
select throws_ok(format($$select public.confirm_data_request_refusal(%L)$$, :'erase_id'),
  '42501', 'second_admin_required', 'the proposer cannot confirm their own refusal');
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000004', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select count(*)::int from public.notifications where type = 'data_request.refusal_proposed'), 1,
  'the other platform administrator is asked to confirm');
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000004', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(format($$select public.confirm_data_request_refusal(%L)$$, :'erase_id'),
  '42501', 'data_request_not_found', 'not with a password-only session (D51)');
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-a000-000000000004', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.confirm_data_request_refusal(%L)$$, :'erase_id'),
  'a second platform administrator confirms the refusal');

select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq($$select count(*)::int from public.notifications where type = 'data_request.answered'$$,
  array[2], 'Esther is notified of both answers');
select results_eq(format($$select status::text from public.data_subject_requests where id = %L$$, :'erase_id'),
  array['declined'], 'and sees the outcome');

reset role;
select isnt_empty(format($$select 1 from public.encounters where id = '00000000-0000-4000-7000-0000000000e2'$$),
  'nothing is deleted by an erasure request');
select throws_ok(format($$update public.data_subject_requests set details = 'x' where id = %L$$, :'fix_id'),
  'P0001', 'data_request_closed', 'an answered request is fixed');
select throws_ok(format($$delete from public.data_subject_requests where id = %L$$, :'object_id'),
  'P0001', 'data_request_closed', 'requests are never deleted');
select is((select count(*)::int from public.audit_logs where action in ('data_request.submitted', 'data_request.answered', 'data_request.exported')),
  6, 'every request step is audited');
select is((select count(*)::int from public.audit_logs where action = 'data_request.refusal_proposed'), 1,
  'the proposal is audited too');

select * from finish();
rollback;
