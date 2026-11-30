-- How many report days each spelling of a holder was seen, so the display
-- name can be the most-seen readable spelling instead of whichever (possibly
-- PDF-fused, e.g. "HORMEL FOODS INTERNATIONAL CORPORATION PT BEYOND MEDIA")
-- name happened to create the holder. Existing rows count as one day until
-- the next full rebuild recounts them.
alter table holder_names add column days integer not null default 1;

-- Broker / custodian / private-bank accounts that hold shares for clients
-- ("UOB KAY HIAN PRIVATE LIMITED"): the real owner is not disclosed.
alter table holders drop constraint holders_kind_check;
alter table holders add constraint holders_kind_check
  check (kind in ('person', 'company', 'fund', 'government', 'nominee', 'unknown'));
