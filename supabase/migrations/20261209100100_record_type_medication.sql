-- Phase 6: medicines become a record type a patient can choose to share
-- (ARCHITECTURE §5.4). Kept in its own migration because a new enum value
-- cannot be used in the transaction that adds it.
alter type public.record_resource_type add value if not exists 'medication';
