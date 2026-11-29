-- Net buying/selling per holder and ticker over the last 30 ingested report
-- days (trades only; corporate actions and account shuffles excluded).
create view movers_30d with (security_invoker = true) as
with recent as (
  select min(report_date) as since, max(report_date) as until
  from (select report_date from report_days order by report_date desc limit 30) d
)
select
  e.ticker,
  e.holder_id,
  h.display_name as holder_name,
  h.kind as holder_kind,
  sum(coalesce(e.delta, -e.shares_before)) as net_shares,
  count(*) filter (where e.kind in ('buy', 'new')) as buy_days,
  count(*) filter (where e.kind in ('sell', 'exit')) as sell_days,
  min(e.report_date) as first_move,
  max(e.report_date) as last_move,
  (array_agg(e.pct_before order by e.report_date asc))[1] as pct_start,
  (array_agg(coalesce(e.pct_after, 0) order by e.report_date desc))[1] as pct_end,
  (select since from recent) as window_start,
  (select until from recent) as window_end
from events e
join holders h on h.id = e.holder_id
cross join recent
where e.report_date >= recent.since and e.kind in ('buy', 'sell', 'new', 'exit')
group by e.ticker, e.holder_id, h.display_name, h.kind;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant select on movers_30d to anon, authenticated;
  end if;
end $$;
