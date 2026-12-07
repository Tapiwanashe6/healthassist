-- Phase 10 (D64): a security alert for unusual reading volume by a hospital
-- system. An enum value needs its own migration before it can be used.
alter type public.security_alert_kind add value if not exists 'fhir_volume';
