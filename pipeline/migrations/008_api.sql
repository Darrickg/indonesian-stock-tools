-- Read-only API for the tracker site. Each function returns one JSON
-- document, so a page needs one request and PostgREST's row limit (1000 per
-- response) never truncates anything. Called as POST /rest/v1/rpc/<name>.
-- All are stable, security invoker (RLS still applies), and executable by
-- anon. "Held on day d" means valid_from <= d and (valid_to is null or > d).

-- Start of a window of the last n report days.
create function api_window_start(n integer) returns date
language sql stable security invoker set search_path = public as $$
  select min(report_date) from (select report_date from report_days order by report_date desc limit greatest(n, 1)) w
$$;

-- Report days, ticker names, latest day. Loaded once per visit.
create function api_meta() returns json
language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'latest', (select max(report_date) from report_days),
    'days', (select coalesce(json_agg(json_build_array(report_date, events, flags, balance_rate, source_format, positions)
                     order by report_date), '[]'::json) from report_days),
    'tickers', (select coalesce(json_object_agg(ticker, name), '{}'::json) from tickers)
  )
$$;

-- One report day: events, flags, and the whale composition before and after
-- for every ticker that changed.
create function api_day(d date default null) returns json
language sql stable security invoker set search_path = public as $$
  with day as (
    select r.report_date, r.prev_date, r.events, r.flags, r.positions, r.holders, r.tickers, r.balance_rate,
           r.source_format, r.ingested_at, f.source_url, f.published_at, f.announcement_no,
           (select max(report_date) from report_days p where p.report_date < r.report_date) as prev_day,
           (select min(report_date) from report_days n where n.report_date > r.report_date) as next_day
    from report_days r left join source_files f on f.id = r.source_file_id
    where r.report_date = coalesce(d, (select max(report_date) from report_days))
  ),
  ev as (
    select e.id, e.ticker, e.holder_id, h.display_name as holder_name, h.kind as holder_kind, h.country,
           e.kind, e.shares_before, e.shares_after, e.delta, e.pct_before, e.pct_after, e.moved,
           e.implied_outstanding, e.note
    from events e join holders h on h.id = e.holder_id
    where e.report_date = (select report_date from day)
  ),
  fl as (
    select f.rule, f.severity, f.ticker, f.holder_id, h.display_name as holder_name, h.kind as holder_kind, f.detail
    from flags f left join holders h on h.id = f.holder_id
    where f.report_date = (select report_date from day)
  ),
  tk as (select ticker from ev union select ticker from fl where ticker is not null),
  comp as (
    select 'after' as side, p.ticker, p.holder_id, h.display_name as name, h.kind, p.pct, p.shares
    from positions p join holders h on h.id = p.holder_id, day
    where p.ticker in (select ticker from tk)
      and p.valid_from <= day.report_date and (p.valid_to is null or p.valid_to > day.report_date)
    union all
    select 'before', p.ticker, p.holder_id, h.display_name, h.kind, p.pct, p.shares
    from positions p join holders h on h.id = p.holder_id, day
    where day.prev_day is not null and p.ticker in (select ticker from tk)
      and p.valid_from <= day.prev_day and (p.valid_to is null or p.valid_to > day.prev_day)
  )
  select json_build_object(
    'day', (select row_to_json(day) from day),
    'events', (select coalesce(json_agg(ev), '[]'::json) from ev),
    'flags', (select coalesce(json_agg(fl), '[]'::json) from fl),
    'composition', (select coalesce(json_agg(json_build_array(side, ticker, holder_id, name, kind, pct, shares)), '[]'::json) from comp)
  )
$$;

-- Every holding on a day (the map and the market treemap).
create function api_holdings(d date default null) returns json
language sql stable security invoker set search_path = public as $$
  with dd as (select coalesce(d, (select max(report_date) from report_days)) as d),
  cur as (
    select p.ticker, p.holder_id, p.pct, p.shares, p.valid_from
    from positions p, dd
    where p.valid_from <= dd.d and (p.valid_to is null or p.valid_to > dd.d)
  )
  select json_build_object(
    'date', (select d from dd),
    'holders', (select coalesce(json_agg(json_build_array(h.id, h.display_name, h.kind, h.country)), '[]'::json)
                from holders h where h.id in (select holder_id from cur)),
    'edges', (select coalesce(json_agg(json_build_array(ticker, holder_id, pct, shares, valid_from)), '[]'::json) from cur)
  )
$$;

-- Custodian label -> bank / broker / other (for custody-move labelling).
create function api_custodian_type(account text) returns text
language sql immutable security invoker set search_path = public as $$
  select case
    when account ~* '(gadai|jaminan|pinjam|pledge|collateral|escrow)' then 'pledge'
    when account ~* '(sekuritas|securities|capital markets|brokerage)' then 'broker'
    when account ~* '(bank|citibank|hsbc|deutsche|standard chartered|bnp|jpmorgan|state street|custod|bny|northern trust)' then 'bank'
    else 'other' end
$$;

-- Everything about one ticker.
create function api_stock(t text) returns json
language sql stable security invoker set search_path = public as $$
  with tick as (select upper(t) as t),
  cur as (select p.holder_id from positions p, tick where p.ticker = tick.t and p.valid_to is null),
  rel as (
    select p.ticker, p.holder_id, p.pct
    from positions p
    where p.valid_to is null and p.holder_id in (select holder_id from cur) and p.ticker <> (select t from tick)
  )
  select json_build_object(
    'ticker', (select row_to_json(x) from tickers x, tick where x.ticker = tick.t),
    'positions', (select coalesce(json_agg(json_build_array(holder_id, valid_from, valid_to, shares, pct, accounts) order by valid_from), '[]'::json)
                  from positions p, tick where p.ticker = tick.t),
    'holders', (select coalesce(json_object_agg(h.id, json_build_array(h.display_name, h.kind, h.country)), '{}'::json)
                from holders h where h.id in (select holder_id from positions p, tick where p.ticker = tick.t)
                   or h.id in (select holder_id from rel)),
    'events', (select coalesce(json_agg(json_build_object('date', report_date, 'prev', prev_date, 'holder_id', holder_id, 'kind', kind,
                 'before', shares_before, 'after', shares_after, 'delta', delta, 'pct_before', pct_before, 'pct_after', pct_after,
                 'moved', moved, 'outstanding', implied_outstanding, 'note', note) order by report_date desc, id), '[]'::json)
               from events e, tick where e.ticker = tick.t),
    'flags', (select coalesce(json_agg(json_build_object('date', report_date, 'rule', rule, 'severity', severity,
                'holder_id', holder_id, 'detail', detail) order by report_date desc), '[]'::json)
              from flags f, tick where f.ticker = tick.t),
    'accounts', (select coalesce(json_agg(json_build_array(holder_id, account, valid_from, valid_to, shares, api_custodian_type(account))
                   order by valid_from), '[]'::json)
                 from account_positions a, tick where a.ticker = tick.t),
    'sources', (select coalesce(json_object_agg(r.report_date, f.source_url), '{}'::json)
                from report_days r join source_files f on f.id = r.source_file_id
                where r.report_date in (select distinct report_date from events e, tick where e.ticker = tick.t)),
    'related', (select coalesce(json_agg(json_build_array(ticker, holder_id, pct)), '[]'::json) from rel)
  )
$$;

-- Everything about one holder.
create function api_whale(hid bigint) returns json
language sql stable security invoker set search_path = public as $$
  with mine as (select ticker from positions where holder_id = hid and valid_to is null),
  co as (
    select p.holder_id, p.ticker, p.pct from positions p
    where p.valid_to is null and p.ticker in (select ticker from mine) and p.holder_id <> hid
  ),
  ever as (
    select p2.holder_id, count(distinct p2.ticker) as shared
    from (select distinct ticker from positions where holder_id = hid) p1
    join positions p2 on p2.ticker = p1.ticker and p2.holder_id <> hid
    group by p2.holder_id
  )
  select json_build_object(
    'holder', (select row_to_json(h) from holders h where h.id = hid),
    'names', (select coalesce(json_agg(json_build_array(name, first_seen, last_seen, days) order by days desc, last_seen desc), '[]'::json)
              from holder_names where holder_id = hid),
    'aliases', (select coalesce(json_agg(json_build_array(alias_key, reason, linked_on, detail) order by linked_on), '[]'::json)
                from holder_aliases where holder_id = hid),
    'positions', (select coalesce(json_agg(json_build_array(ticker, valid_from, valid_to, shares, pct, accounts) order by valid_from), '[]'::json)
                  from positions where holder_id = hid),
    'events', (select coalesce(json_agg(json_build_object('date', report_date, 'ticker', ticker, 'kind', kind,
                 'before', shares_before, 'after', shares_after, 'delta', delta, 'pct_before', pct_before, 'pct_after', pct_after,
                 'moved', moved, 'note', note) order by report_date desc, id), '[]'::json)
               from events where holder_id = hid),
    'flags', (select coalesce(json_agg(json_build_object('date', report_date, 'rule', rule, 'severity', severity,
                'ticker', ticker, 'detail', detail) order by report_date desc), '[]'::json)
              from flags where holder_id = hid),
    'co', (select coalesce(json_agg(json_build_array(co.holder_id, co.ticker, co.pct)), '[]'::json) from co),
    'co_holders', (select coalesce(json_object_agg(h.id, json_build_array(h.display_name, h.kind, coalesce(e.shared, 0))), '{}'::json)
                   from holders h left join ever e on e.holder_id = h.id where h.id in (select holder_id from co)),
    'tickers', (select coalesce(json_object_agg(ticker, name), '{}'::json) from tickers
                where ticker in (select ticker from positions where holder_id = hid))
  )
$$;

-- Net movement per (ticker, holder) over the last n report days.
create function api_moves(n integer default 30) returns json
language sql stable security invoker set search_path = public as $$
  with w as (select api_window_start(n) as s),
  m as (
    select e.ticker, e.holder_id, h.display_name as holder_name, h.kind as holder_kind, h.country,
           sum(coalesce(e.delta, -e.shares_before)) as net_shares,
           count(*) filter (where e.kind in ('buy', 'new')) as buy_days,
           count(*) filter (where e.kind in ('sell', 'exit')) as sell_days,
           (array_agg(coalesce(e.pct_before, 0) order by e.report_date))[1] as pct_start,
           (array_agg(coalesce(e.pct_after, 0) order by e.report_date desc))[1] as pct_end,
           min(e.report_date) as first_move, max(e.report_date) as last_move
    from events e join holders h on h.id = e.holder_id, w
    where e.report_date >= w.s and e.kind in ('buy', 'sell', 'new', 'exit')
    group by 1, 2, 3, 4, 5
  )
  select json_build_object('since', (select s from w), 'rows', (select coalesce(json_agg(m), '[]'::json) from m))
$$;

-- Per ticker over the last n report days: whale-held % then and now, the
-- number of whales buying vs selling, and an accumulation score (0-100:
-- percentile of net points bought plus breadth among active tickers).
create function api_tickers(n integer default 30) returns json
language sql stable security invoker set search_path = public as $$
  with w as (select api_window_start(n) as s, (select max(report_date) from report_days) as e),
  now_ as (select ticker, sum(pct) as pct, count(*) as holders from positions where valid_to is null group by 1),
  then_ as (
    select p.ticker, sum(p.pct) as pct from positions p, w
    where p.valid_from <= w.s and (p.valid_to is null or p.valid_to > w.s) group by 1
  ),
  mv as (
    select e.ticker, e.holder_id,
           (array_agg(coalesce(e.pct_after, 0) order by e.report_date desc))[1]
             - (array_agg(coalesce(e.pct_before, 0) order by e.report_date))[1] as points
    from events e, w where e.report_date > w.s and e.kind in ('buy', 'sell', 'new', 'exit')
    group by 1, 2
  ),
  act as (
    select ticker, sum(points) as net_points,
           count(*) filter (where points > 0) as buyers, count(*) filter (where points < 0) as sellers
    from mv group by 1
  ),
  scored as (
    select a.*, round((100 * percent_rank() over (order by a.net_points + 0.5 * (a.buyers - a.sellers)))::numeric) as score
    from act a
  )
  select json_build_object('since', (select s from w), 'rows', (
    select coalesce(json_agg(json_build_array(n.ticker, n.pct, n.holders, t.pct, s.net_points, s.buyers, s.sellers, s.score)), '[]'::json)
    from now_ n left join then_ t on t.ticker = n.ticker left join scored s on s.ticker = n.ticker
  ))
$$;

-- Custodian moves (shuffle events) with the accounts shares left and entered.
create function api_custody(n integer default 30) returns json
language sql stable security invoker set search_path = public as $$
  with w as (select api_window_start(n) as s),
  sh as (
    select e.report_date, e.ticker, e.holder_id, h.display_name as holder_name, h.kind as holder_kind, e.moved, e.implied_outstanding
    from events e join holders h on h.id = e.holder_id, w
    where e.report_date >= w.s and e.kind = 'shuffle'
  )
  select coalesce(json_agg(json_build_object(
    'date', sh.report_date, 'ticker', sh.ticker, 'holder_id', sh.holder_id, 'holder_name', sh.holder_name,
    'holder_kind', sh.holder_kind, 'moved', sh.moved, 'outstanding', sh.implied_outstanding,
    'from', (select coalesce(json_agg(json_build_array(a.account, a.shares, api_custodian_type(a.account))), '[]'::json)
             from account_positions a where a.holder_id = sh.holder_id and a.ticker = sh.ticker and a.valid_to = sh.report_date),
    'to', (select coalesce(json_agg(json_build_array(a.account, a.shares, api_custodian_type(a.account))), '[]'::json)
           from account_positions a where a.holder_id = sh.holder_id and a.ticker = sh.ticker and a.valid_from = sh.report_date)
  ) order by sh.report_date desc), '[]'::json) from sh
$$;

-- Flags over the last n report days (streaks, clusters, new whales...).
create function api_flags(n integer default 30) returns json
language sql stable security invoker set search_path = public as $$
  select coalesce(json_agg(json_build_object('date', f.report_date, 'rule', f.rule, 'severity', f.severity, 'ticker', f.ticker,
    'holder_id', f.holder_id, 'holder_name', h.display_name, 'holder_kind', h.kind, 'detail', f.detail) order by f.report_date desc), '[]'::json)
  from flags f left join holders h on h.id = f.holder_id
  where f.report_date >= api_window_start(n)
$$;

-- Recent activity for a watchlist.
create function api_watch(tickers text[] default '{}', holder_ids bigint[] default '{}', n integer default 30) returns json
language sql stable security invoker set search_path = public as $$
  select coalesce(json_agg(json_build_object('date', e.report_date, 'ticker', e.ticker, 'holder_id', e.holder_id,
    'holder_name', h.display_name, 'holder_kind', h.kind, 'kind', e.kind, 'delta', e.delta,
    'pct_before', e.pct_before, 'pct_after', e.pct_after) order by e.report_date desc), '[]'::json)
  from events e join holders h on h.id = e.holder_id
  where e.report_date >= api_window_start(n) and (e.ticker = any(tickers) or e.holder_id = any(holder_ids))
$$;

-- Search tickers (code or company name) and holders (any name ever used).
create function api_search(q text) returns json
language sql stable security invoker set search_path = public as $$
  with qq as (select trim(q) as q),
  hs as (
    select h.id, h.display_name, h.kind, h.last_seen,
           (select n.name from holder_names n where n.holder_id = h.id and n.name ilike '%' || qq.q || '%'
              and n.name <> h.display_name order by n.days desc limit 1) as matched
    from holders h, qq
    where length(qq.q) >= 2 and (h.display_name ilike '%' || qq.q || '%'
      or exists (select 1 from holder_names n where n.holder_id = h.id and n.name ilike '%' || qq.q || '%'))
    order by h.last_seen desc nulls last limit 40
  )
  select json_build_object(
    'tickers', (select coalesce(json_agg(json_build_array(x.ticker, x.name, x.last_seen) order by x.ticker ilike qq.q || '%' desc, x.ticker), '[]'::json)
                from tickers x, qq where length(qq.q) >= 1 and (x.ticker ilike qq.q || '%' or x.name ilike '%' || qq.q || '%')),
    'holders', (select coalesce(json_agg(json_build_array(id, display_name, kind, last_seen, matched)), '[]'::json) from hs)
  )
$$;

revoke execute on function api_window_start(integer), api_meta(), api_day(date), api_holdings(date), api_custodian_type(text),
  api_stock(text), api_whale(bigint), api_moves(integer), api_tickers(integer), api_custody(integer), api_flags(integer),
  api_watch(text[], bigint[], integer), api_search(text) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant execute on function api_window_start(integer), api_meta(), api_day(date), api_holdings(date), api_custodian_type(text),
      api_stock(text), api_whale(bigint), api_moves(integer), api_tickers(integer), api_custody(integer), api_flags(integer),
      api_watch(text[], bigint[], integer), api_search(text) to anon, authenticated;
  end if;
end $$;

create index if not exists events_report_date on events (report_date);
create index if not exists account_positions_ticker on account_positions (ticker, valid_from);
create index if not exists flags_report_date on flags (report_date);
