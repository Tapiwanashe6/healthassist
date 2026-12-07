-- Phase 8 (D53): a document the malware scan rejects is quarantined, never
-- served. The value is added in its own migration because Postgres cannot use
-- a new enum value in the transaction that adds it.
alter type public.document_status add value if not exists 'quarantined';
