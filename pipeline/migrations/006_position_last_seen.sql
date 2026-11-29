-- Last report day a holding was actually listed. Lets ingest keep a holding
-- open for a short grace period when it is missing from a report without an
-- explicit sell-out row (PDF parse glitches make holders flicker for a day).
alter table positions add column last_seen date;
update positions set last_seen = coalesce(
  (select max(report_date) from report_days where report_date < positions.valid_to),
  valid_from)
where valid_to is not null;
update positions set last_seen = (select max(report_date) from report_days) where valid_to is null;
