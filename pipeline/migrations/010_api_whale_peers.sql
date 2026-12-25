-- For the holder page's history: every up or down in the stocks and reports
-- where this holder's share count changed and somebody else's went the other
-- way. app/explain.js decides from these which share counts match. The holder's
-- own changes are included, because matching needs both sides.
create or replace function api_whale_peers(hid bigint) returns json
language sql stable security invoker set search_path = public as $$
  with mine as (
    select report_date, ticker, sign(delta) as dir from events
    where holder_id = hid and kind in ('buy', 'sell', 'new', 'exit') and delta <> 0
  ),
  moved as (
    select e.report_date, e.ticker, e.holder_id, e.kind, e.delta, e.implied_outstanding, m.dir
    from mine m join events e on e.ticker = m.ticker and e.report_date = m.report_date
    where e.kind in ('buy', 'sell', 'new', 'exit') and e.delta <> 0
  ),
  both_ways as (select report_date, ticker from moved where sign(delta) <> dir group by 1, 2)
  select coalesce(json_agg(json_build_object('date', x.report_date, 'ticker', x.ticker, 'holder_id', x.holder_id,
           'holder_name', h.display_name, 'kind', x.kind, 'delta', x.delta, 'outstanding', x.implied_outstanding)
           order by x.report_date, x.ticker, x.holder_id), '[]'::json)
  from moved x join both_ways using (report_date, ticker) join holders h on h.id = x.holder_id
$$;

revoke execute on function api_whale_peers(bigint) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant execute on function api_whale_peers(bigint) to anon, authenticated;
  end if;
end $$;
