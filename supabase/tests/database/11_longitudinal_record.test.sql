-- Longitudinal record (Phase 6, D36–D40): medications, investigations and
-- results, documents (with storage), treatment outcomes, allergy status.
-- Esther (seed) has signed visits at three hospitals and has shared nothing,
-- so each treating doctor first sees only their own hospital's records (D31).
-- The record is then checked under each consent scope: selected types, one
-- specific visit, full history, and after revocation.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(110);

\set esther_user '\'00000000-0000-4000-a000-000000000025\''
\set alice_user  '\'00000000-0000-4000-a000-000000000021\''
\set esther      '\'00000000-0000-4000-d000-000000000025\''
\set alice       '\'00000000-0000-4000-d000-000000000021\''
\set keza        '\'00000000-0000-4000-a000-000000000011\''
\set nshuti      '\'00000000-0000-4000-a000-000000000013\''
\set uwase       '\'00000000-0000-4000-a000-000000000014\''
\set hadmin      '\'00000000-0000-4000-a000-000000000002\''
\set inzira      '\'00000000-0000-4000-b000-000000000001\''
\set bwiza       '\'00000000-0000-4000-b000-000000000003\''
\set amahoro     '\'00000000-0000-4000-b000-000000000004\''
\set e1          '\'00000000-0000-4000-7000-0000000000e1\''
\set e2          '\'00000000-0000-4000-7000-0000000000e2\''
\set e3          '\'00000000-0000-4000-7000-0000000000e3\''
\set alice_enc   '\'00000000-0000-4000-7000-000000000001\''
\set e3_result   '\'00000000-0000-4000-1000-0000000000e3\''
\set med_salb    '\'00000000-0000-4000-3000-0000000000e2\''
\set med_iron    '\'00000000-0000-4000-3000-0000000000e3\''
\set med_vitd    '\'00000000-0000-4000-3000-0000000000f1\''
\set allergy_ibu '\'00000000-0000-4000-4000-0000000000e2\''

select id as policy from public.consent_policies
where kind = 'record_sharing' and jurisdiction_code = 'RW' and locale = 'en'
order by version desc limit 1 \gset

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select is((select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity
            and relname in ('medications', 'medication_changes', 'investigations', 'investigation_results',
                            'result_reviews', 'documents', 'treatment_outcomes', 'allergy_status_changes')),
  8, 'every Phase 6 table has RLS');
select ok(not (has_table_privilege('authenticated', 'public.medications', 'INSERT')
               or has_table_privilege('authenticated', 'public.medication_changes', 'INSERT')
               or has_table_privilege('authenticated', 'public.investigations', 'INSERT')
               or has_table_privilege('authenticated', 'public.investigation_results', 'INSERT')
               or has_table_privilege('authenticated', 'public.result_reviews', 'INSERT')
               or has_table_privilege('authenticated', 'public.documents', 'INSERT')
               or has_table_privilege('authenticated', 'public.documents', 'UPDATE')
               or has_table_privilege('authenticated', 'public.treatment_outcomes', 'INSERT')
               or has_table_privilege('authenticated', 'public.allergy_status_changes', 'INSERT')),
  'clients cannot write the longitudinal record directly');
select is((select public from storage.buckets where id = 'patient-documents'), false,
  'the documents bucket is private (D38)');
select is((select file_size_limit::bigint from storage.buckets where id = 'patient-documents'), 10485760::bigint,
  'the bucket refuses files over 10 MB');

-- ---------------------------------------------------------------------------
-- The patient sees her whole record, but results only once reviewed (D37)
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.encounters', array[3], 'Esther sees her visits at all three hospitals');
select results_eq('select count(*)::int from public.medications', array[4],
  'she sees every medicine: three prescribed and one she added');
select results_eq('select count(*)::int from public.investigations', array[3], 'she sees the tests ordered for her');
select results_eq('select count(*)::int from public.investigation_results', array[2],
  'she sees only the two results a doctor has reviewed (D37)');
select is_empty(format('select 1 from public.investigation_results where id = %L', :e3_result),
  'the unreviewed blood count is not shown to her yet');
select results_eq('select count(*)::int from public.result_reviews', array[2], 'she sees the doctors'' comments on released results');
select results_eq('select (select count(*) from public.treatment_outcomes)::int + (select count(*) from public.allergies)::int',
  array[2], 'she sees her reported outcome and her verified allergy');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty($$select 1 from public.medications where patient_id = '00000000-0000-4000-d000-000000000025'
                  union all select 1 from public.investigations union all select 1 from public.investigation_results
                  union all select 1 from public.treatment_outcomes where patient_id = '00000000-0000-4000-d000-000000000025'$$,
  'another patient reads none of it');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty($$select 1 from public.medications union all select 1 from public.medication_changes
                  union all select 1 from public.investigations union all select 1 from public.investigation_results
                  union all select 1 from public.result_reviews union all select 1 from public.documents
                  union all select 1 from public.treatment_outcomes union all select 1 from public.allergy_status_changes$$,
  'hospital admins read nothing clinical (D4)');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.medications union all select 1 from public.investigations',
  'without an open chart a doctor reads nothing');

-- ---------------------------------------------------------------------------
-- Scope 1: no consent. Each hospital sees only its own records (D31, D40).
-- ---------------------------------------------------------------------------
select public.open_patient_chart(:esther::uuid, :inzira::uuid, 'Follow-up') as keza_session \gset
select is((select basis::text from public.record_access_sessions where id = :'keza_session'), 'own_hospital',
  'Dr. Keza opens Esther''s chart on the own-hospital basis');
select results_eq('select count(*)::int from public.encounters where patient_id = ''00000000-0000-4000-d000-000000000025''',
  array[1], 'own hospital only: one visit (Inzira)');
select results_eq('select count(*)::int from public.medications where patient_id = ''00000000-0000-4000-d000-000000000025''',
  array[1], 'own hospital only: Inzira''s medicine, not other hospitals'' or the patient''s own');
select results_eq('select count(*)::int from public.investigations where patient_id = ''00000000-0000-4000-d000-000000000025''',
  array[1], 'own hospital only: Inzira''s test');
select isnt_empty(format('select 1 from public.investigation_results where id = %L', :e3_result),
  'the clinician sees the unreviewed result at once (D37)');
select is_empty('select 1 from public.treatment_outcomes union all select 1 from public.allergies where patient_id = ''00000000-0000-4000-d000-000000000025''',
  'own hospital only: Bwiza''s outcome and allergy are hidden');

select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.open_patient_chart(:esther::uuid, :bwiza::uuid, 'Asthma review') as nshuti_session \gset
select results_eq('select count(*)::int from public.treatment_outcomes', array[1],
  'Bwiza sees the outcome Esther reported about her Bwiza visit (D39)');
select results_eq('select count(*)::int from public.allergies', array[1], 'Bwiza sees its own verified allergy');

select set_config('request.jwt.claims', json_build_object('sub', :uwase, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.open_patient_chart(:esther::uuid, :amahoro::uuid, null) as uwase_session \gset
select is_empty('select 1 from public.treatment_outcomes union all select 1 from public.allergies',
  'Amahoro sees neither (they belong to Bwiza)');
select results_eq('select count(*)::int from public.medication_changes', array[1],
  'Amahoro sees its own record that the malaria course was completed');

-- ---------------------------------------------------------------------------
-- Scope 2: selected record types (tests and results) for Inzira
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.grant_sharing_consent('selected', :'policy'::uuid, :inzira::uuid, null,
  '[{"resource_type": "investigation"}]'::jsonb) as consent_types \gset
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.investigations', array[3],
  'with tests shared, Dr. Keza sees all three hospitals'' tests');
select results_eq('select count(*)::int from public.investigation_results', array[3], '... and their results');
select results_eq('select count(*)::int from public.encounters where patient_id = ''00000000-0000-4000-d000-000000000025''',
  array[1], '... but still only Inzira''s visit notes');
select results_eq('select count(*)::int from public.medications', array[1], '... and only Inzira''s medicines');
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format('select public.revoke_sharing_consent(%L, %L)', :'consent_types', 'Done'), 'Esther stops sharing tests');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.investigations', array[1], 'after revocation only Inzira''s test remains');

-- ---------------------------------------------------------------------------
-- Scope 3: one specific visit (the Bwiza asthma visit)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.grant_sharing_consent('selected', :'policy'::uuid, :inzira::uuid, null,
  jsonb_build_array(jsonb_build_object('resource_type', 'encounter', 'resource_id', :e2::text))) as consent_one \gset
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select hospital_id::text from public.encounters where patient_id = ''00000000-0000-4000-d000-000000000025'' order by hospital_id',
  array['00000000-0000-4000-b000-000000000001', '00000000-0000-4000-b000-000000000003'],
  'one shared visit: Inzira''s and the Bwiza visit, not Amahoro''s');
select results_eq(format('select count(*)::int from public.investigations where encounter_id = %L', :e2), array[1],
  'the shared visit''s test comes with it');
select is_empty(format('select 1 from public.encounters where id = %L', :e1), 'the Amahoro visit stays hidden');
select is_empty('select 1 from public.treatment_outcomes', 'outcomes are a separate type and were not shared');
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format('select public.revoke_sharing_consent(%L, null)', :'consent_one'), 'Esther stops sharing the visit');

-- ---------------------------------------------------------------------------
-- Scope 4: full history
-- ---------------------------------------------------------------------------
select public.grant_sharing_consent('full_history', :'policy'::uuid, :inzira::uuid) as consent_full \gset
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.encounters where patient_id = ''00000000-0000-4000-d000-000000000025''',
  array[3], 'full history: all three visits');
select results_eq('select count(*)::int from public.medications', array[4],
  'full history: every medicine, including the one Esther added');
select results_eq('select (select count(*) from public.treatment_outcomes)::int + (select count(*) from public.allergies where patient_id = ''00000000-0000-4000-d000-000000000025'')::int',
  array[2], 'full history: Bwiza''s outcome and allergy');
select results_eq('select count(*)::int from public.medication_changes', array[1], 'full history: the completed malaria course');

-- ---------------------------------------------------------------------------
-- Medications (D36)
-- ---------------------------------------------------------------------------
select public.add_medication(:esther::uuid, :inzira::uuid, 'Folic acid', '5 mg', 'By mouth', 'Once daily', null,
  current_date - 3) as med_folic \gset
select is((select source::text from public.medications where id = :'med_folic'), 'clinician',
  'a doctor records a medicine (source: clinician)');
select throws_ok(format($$select public.add_medication(%L, %L, 'Folic acid')$$, :esther, :bwiza),
  '42501', 'not_an_active_verified_doctor', 'only at a hospital where the doctor practises');
select throws_ok(format($$select public.add_medication(%L, %L, 'X')$$, :esther, :inzira),
  '22023', 'invalid_medication', 'a medicine needs a name');

select public.stop_medication(:med_iron::uuid, 'stopped', 'Haemoglobin recovered', :inzira::uuid) as iron_stop \gset
select is((select kind::text from public.medication_changes where id = :'iron_stop'), 'stopped',
  'the doctor stops a medicine with a reason');
select throws_ok(format($$select public.stop_medication(%L, 'stopped', 'Again please', %L)$$, :med_iron, :inzira),
  '22023', 'medication_already_stopped', 'a medicine is stopped only once');
select throws_ok(format($$select public.stop_medication(%L, 'stopped', 'no', %L)$$, :med_salb, :inzira),
  '22023', 'change_reason_required', 'stopping needs a reason');

select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.add_my_medication('Paracetamol', '500 mg', 'When needed') as med_mine \gset
select is((select source::text || '/' || coalesce(hospital_id::text, 'none') from public.medications where id = :'med_mine'),
  'patient/none', 'the patient adds a medicine she takes (patient-reported, no hospital)');
select throws_ok(format($$select public.stop_medication(%L, 'stopped', 'I stopped it')$$, :med_salb),
  '42501', 'medication_not_yours', 'the patient cannot strike out a prescribed medicine');
select lives_ok(format($$select public.stop_medication(%L, 'entered_in_error', 'Added by mistake')$$, :'med_mine'),
  'the patient strikes out her own entry');
select is((select hospital_id from public.medication_changes where medication_id = :'med_mine'), null::uuid,
  'a patient''s change carries no hospital');

-- ---------------------------------------------------------------------------
-- Revocation: Inzira keeps its own records only (D31)
-- ---------------------------------------------------------------------------
select lives_ok(format('select public.revoke_sharing_consent(%L, null)', :'consent_full'), 'Esther revokes full history');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.medications', array[2],
  'after revocation: Inzira''s two medicines (iron and folic acid) remain, nothing else');
select throws_ok(format($$select public.stop_medication(%L, 'stopped', 'Not needed now', %L)$$, :med_vitd, :inzira),
  '42501', 'medication_not_found', 'a medicine the doctor can no longer see cannot be changed');

-- ---------------------------------------------------------------------------
-- Visits: signing adds prescriptions to the list; corrections follow (D36)
-- ---------------------------------------------------------------------------
select public.start_encounter(:esther::uuid, :inzira::uuid) as enc \gset
select public.save_encounter_draft(:'enc', 'Review (fictional)', null, null, 'Improving', 'Continue', null,
  'You are improving.') \gset
select public.add_prescription(:'enc', 'Ferrous fumarate', 'By mouth', 'Once daily') as rx_a \gset
select public.add_prescription(:'enc', 'Vitamin C', 'By mouth', 'Once daily') as rx_b \gset
select public.order_investigation(:'enc', 'laboratory', 'Ferritin', 'Iron stores') as inv \gset
select throws_ok(format($$select public.record_investigation_result(%L, 'x', 'normal', current_date)$$, :'inv'),
  '22023', 'encounter_not_signed', 'no result before the visit record is signed');
select throws_ok(format($$select public.order_investigation(%L, 'laboratory', ' ')$$, :'enc'),
  '22023', 'invalid_investigation', 'a test needs a name');
select public.sign_encounter(:'enc') \gset
select results_eq(format('select count(*)::int from public.medications where encounter_id = %L', :'enc'), array[2],
  'signing adds both prescriptions to the medication list');
select throws_ok(format($$select public.order_investigation(%L, 'laboratory', 'Ferritin')$$, :'enc'),
  '22023', 'encounter_not_editable', 'tests are ordered only on a draft');

select public.amend_encounter(:'enc', 'Vitamin C not needed') as amend \gset
select is((select count(*)::int from public.prescriptions where encounter_id = :'amend' and origin_id in (:'rx_a', :'rx_b')), 2,
  'a correction copies prescriptions with their origin');
select public.remove_encounter_item(:'amend', 'prescription',
  (select id from public.prescriptions where encounter_id = :'amend' and origin_id = :'rx_b')) \gset
select public.sign_encounter(:'amend') \gset
select results_eq(format($$select m.medicine || ':' || coalesce(c.kind::text, 'active') from public.medications m
                           left join public.medication_changes c on c.medication_id = m.id
                           where m.prescription_id in (%L, %L) order by m.medicine$$, :'rx_a', :'rx_b'),
  array['Ferrous fumarate:active', 'Vitamin C:entered_in_error'],
  'after the correction: the kept medicine stays once, the removed one is struck out');

-- ---------------------------------------------------------------------------
-- Results (D37)
-- ---------------------------------------------------------------------------
select throws_ok(format($$select public.record_investigation_result(%L, 'Ferritin 8 (low)', 'abnormal', current_date + 1)$$, :'inv'),
  '22023', 'invalid_result', 'a result cannot be dated in the future');
select public.record_investigation_result(:'inv', 'Ferritin 8 ug/L (low) (fictional)', 'abnormal', current_date) as res \gset
select isnt_empty(format('select 1 from public.investigation_results where id = %L', :'res'),
  'the doctor sees the new result');
select throws_ok(format($$select public.record_investigation_result(%L, 'Again', 'normal', current_date)$$, :'inv'),
  '22023', 'result_exists', 'a second original result is refused (correct it instead)');

select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.investigation_results where id = %L', :'res'),
  'the patient does not see it before review');
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.review_investigation_result(%L)$$, :'res'),
  '42501', 'not_an_active_verified_doctor', 'a doctor at another hospital cannot release it');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.review_investigation_result(:'res', 'Your iron stores are low; keep taking the tablets.') \gset
select throws_ok(format($$select public.review_investigation_result(%L)$$, :'res'),
  '22023', 'result_already_reviewed', 'a result is released once');
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty(format('select 1 from public.investigation_results where id = %L', :'res'),
  'after review the patient sees the result');
select isnt_empty($$select 1 from public.notifications where type = 'result.released'$$,
  'and is notified');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.record_investigation_result(%L, 'Ferritin 18', 'abnormal', current_date, %L, 'no')$$, :'inv', :'res'),
  '22023', 'change_reason_required', 'a corrected result needs a reason');
select public.record_investigation_result(:'inv', 'Ferritin 18 ug/L (fictional)', 'abnormal', current_date, :'res',
  'Transcription error') as res2 \gset
select throws_ok(format($$select public.record_investigation_result(%L, 'Ferritin 19', 'abnormal', current_date, %L, 'Another fix')$$, :'inv', :'res'),
  '22023', 'result_already_corrected', 'each version is corrected once');
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq(format('select id::text from public.investigation_results where investigation_id = %L', :'inv'),
  array[:'res'::text], 'until the correction is reviewed the patient sees only the reviewed version');

-- ---------------------------------------------------------------------------
-- Treatment outcomes (D39)
-- ---------------------------------------------------------------------------
select public.report_treatment_outcome(:e3::uuid, 'better', 'More energy (fictional)') as outcome \gset
select is((select hospital_id from public.treatment_outcomes where id = :'outcome'), :inzira::uuid,
  'a patient''s outcome belongs to the hospital of the visit');
select throws_ok(format($$select public.report_treatment_outcome(%L, 'better')$$, :alice_enc),
  '42501', 'encounter_not_found', 'only about her own visits');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty(format('select 1 from public.treatment_outcomes where id = %L', :'outcome'),
  'Inzira sees it without any consent (D39)');
select lives_ok(format($$select public.record_clinical_outcome(%L, 'better', 'Hb improving')$$, :e3),
  'the doctor records a clinical outcome');
select throws_ok(format($$select public.record_clinical_outcome(%L, 'better')$$, :e2),
  '42501', 'not_an_active_verified_doctor', 'not on another hospital''s visit');

-- ---------------------------------------------------------------------------
-- Allergy status (no longer warns when prescribing)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(private.prescription_allergy_matches(:esther::uuid, 'Ibuprofen 400 mg'), array['Ibuprofen (fictional)'],
  'the verified allergy warns when prescribing');
select throws_ok(format($$select public.change_allergy_status(%L, %L, 'resolved', 'ok')$$, :allergy_ibu, :bwiza),
  '22023', 'change_reason_required', 'a status change needs a reason');
select throws_ok(format($$select public.change_allergy_status(%L, %L, 'stopped', 'Not an allergy status')$$, :allergy_ibu, :bwiza),
  '22023', 'invalid_input', 'only resolved or entered in error');
select public.change_allergy_status(:allergy_ibu::uuid, :bwiza::uuid, 'entered_in_error',
  'Wheeze was from a cold, not ibuprofen (fictional)') \gset
select is(private.prescription_allergy_matches(:esther::uuid, 'Ibuprofen 400 mg'), '{}'::text[],
  'an allergy entered in error no longer warns');
select throws_ok(format($$select public.change_allergy_status(%L, %L, 'resolved', 'Second change')$$, :allergy_ibu, :bwiza),
  '22023', 'allergy_already_changed', 'the status changes once');
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select kind::text from public.allergy_status_changes', array['entered_in_error'],
  'the patient sees the change');

-- ---------------------------------------------------------------------------
-- Documents and storage (D38)
-- ---------------------------------------------------------------------------
select throws_ok(format($$select * from public.register_document(%L, 'Scan', 'other', 'text/html', 100)$$, :esther),
  '22023', 'invalid_document', 'only PDF, JPEG and PNG');
select throws_ok(format($$select * from public.register_document(%L, 'Scan', 'other', 'application/pdf', 10485761)$$, :esther),
  '22023', 'document_too_large', 'files over 10 MB are refused');
select document_id as doc, storage_path as doc_path
from public.register_document(:esther::uuid, 'Lab report from a private clinic (fictional)', 'lab_report',
                              'application/pdf', 2048) \gset
select is(:'doc_path', 'patients/' || :esther || '/' || :'doc', 'the file lives under patients/{patient_id}/');
select is((select uploader::text || '/' || status::text from public.documents where id = :'doc'), 'patient/pending',
  'a patient upload starts pending');
select throws_ok(format('select public.record_document_scan(%L, true, %L)', :'doc', 'test'),
  '42501', null, 'D53: a client cannot record its own scan result');
set local role service_role;
select throws_ok(format('select public.record_document_scan(%L, true, %L)', :'doc', 'test'),
  '22023', 'document_upload_missing', 'nothing is scanned before the file is uploaded');
set local role authenticated;

-- The storage service writes the object (simulated here).
reset role;
insert into storage.objects (bucket_id, name, metadata)
values ('patient-documents', :'doc_path', '{"size": 2048, "mimetype": "application/pdf"}'::jsonb);
set local role authenticated;
set local role service_role;
select lives_ok(format('select public.record_document_scan(%L, true, %L)', :'doc', 'test-scanner'),
  'the server records a clean scan');
set local role authenticated;
select is((select status::text from public.documents where id = :'doc'), 'available', 'the document is available');
select isnt_empty(format($$select 1 from storage.objects where name = %L$$, :'doc_path'),
  'the patient can read her file in storage');
select is(public.open_document(:'doc'), :'doc_path', 'opening returns the path to sign');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format($$select 1 from public.documents where id = %L union all
                         select 1 from storage.objects where name = %L$$, :'doc', :'doc_path'),
  'without consent the doctor sees neither the row nor the file');
select throws_ok(format('select public.open_document(%L)', :'doc'), '42501', 'document_not_found',
  'and cannot open it');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('patient-documents', 'patients/%s/guessed')$$, :esther),
  '42501', null, 'nobody can write a file without a registered document');

select document_id as cdoc, storage_path as cdoc_path
from public.register_document(:esther::uuid, 'Discharge letter (fictional)', 'letter', 'image/png', 512,
                              :inzira::uuid, :e3::uuid) \gset
select is((select uploader::text || '/' || hospital_id::text from public.documents where id = :'cdoc'),
  'clinician/' || :inzira, 'a clinician upload belongs to the hospital');
reset role;
insert into storage.objects (bucket_id, name, metadata)
values ('patient-documents', :'cdoc_path', '{"size": 512, "mimetype": "image/png"}'::jsonb);
set local role authenticated;
set local role service_role;
select lives_ok(format('select public.record_document_scan(%L, true, %L)', :'cdoc', 'test-scanner'),
  'the clinician''s upload is scanned clean');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :nshuti, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.documents where id = %L', :'cdoc'), 'another hospital does not see it');

select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.grant_sharing_consent('selected', :'policy'::uuid, :inzira::uuid, null,
  '[{"resource_type": "document"}]'::jsonb) as consent_docs \gset
select throws_ok(format('select public.withdraw_my_document(%L)', :'cdoc'), '22023', 'document_not_withdrawable',
  'the patient cannot withdraw a clinician''s document');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty(format($$select 1 from storage.objects where name = %L$$, :'doc_path'),
  'with documents shared, the doctor can read the patient''s file');
select is(public.open_document(:'doc'), :'doc_path', 'and open it');
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.withdraw_my_document(%L, 'Uploaded the wrong file')$$, :'doc'),
  'the patient withdraws her own upload');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format($$select 1 from public.documents where id = %L union all
                         select 1 from storage.objects where name = %L$$, :'doc', :'doc_path'),
  'a withdrawn document is hidden from clinicians, even with consent (D38)');
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select status::text from public.documents where id = :'doc'), 'withdrawn', 'the patient still sees it, marked withdrawn');

-- ---------------------------------------------------------------------------
-- "Review before sharing" counts the new types
-- ---------------------------------------------------------------------------
select ok((select record_count from public.preview_consent_exposure('selected', array['medication']::record_resource_type[])) >= 7,
  'the preview counts medicines');

-- ---------------------------------------------------------------------------
-- Append-only guards and audit
-- ---------------------------------------------------------------------------
reset role;
select throws_ok(format($$update public.medications set medicine = 'Changed' where id = %L$$, :med_salb),
  'P0001', null, 'medications are append-only');
select throws_ok(format($$delete from public.investigation_results where id = %L$$, :e3_result),
  'P0001', null, 'results are append-only');
select throws_ok(format($$update public.documents set title = 'Renamed' where id = %L$$, :'cdoc'),
  'P0001', null, 'documents cannot be edited');
select throws_ok(format($$delete from public.documents where id = %L$$, :'cdoc'),
  'P0001', null, 'documents cannot be deleted');
select throws_ok(format($$delete from public.investigations where id = %L$$, :'inv'),
  'P0001', null, 'a test on a signed visit cannot be removed');
select results_eq($$select count(distinct action)::int from public.audit_logs where action in
  ('medications.insert', 'medication_changes.insert', 'investigations.insert', 'investigation_results.insert',
   'result_reviews.insert', 'result.released', 'documents.insert', 'documents.update', 'document.uploaded',
   'document.opened', 'treatment_outcomes.insert', 'allergy_status_changes.insert')$$,
  array[12], 'every kind of change and every document opening is audited');
select is_empty($$select 1 from public.audit_logs where action = 'investigation_results.insert'
                  and metadata::text like '%Ferritin%'$$, 'the audit log holds column names, never values');

select * from finish();
rollback;
