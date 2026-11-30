-- Share-count jumps with an unchanged ownership % (splits, bonus shares,
-- reverse splits) are recorded as 'adjust' events instead of buys/sells.
alter table events drop constraint if exists events_kind_check;
alter table events add constraint events_kind_check
  check (kind in ('new', 'exit', 'buy', 'sell', 'shuffle', 'adjust'));
