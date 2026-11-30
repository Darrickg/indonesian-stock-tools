-- api_tickers: measure change over the same n reports as api_moves (the
-- window's first report included: baseline = holdings just before it).
-- api_search: what the user types is text, not an ilike pattern.

create or replace function api_tickers(n integer default 30) returns json
language sql stable security invoker set search_path = public as $$
  with w as (select api_window_start(n) as s, (select max(report_date) from report_days) as e),
  now_ as (select ticker, sum(pct) as pct, count(*) as holders from positions where valid_to is null group by 1),
  then_ as (
    select p.ticker, sum(p.pct) as pct from positions p, w
    where p.valid_from < w.s and (p.valid_to is null or p.valid_to >= w.s) group by 1
  ),
  mv as (
    select e.ticker, e.holder_id,
           (array_agg(coalesce(e.pct_after, 0) order by e.report_date desc))[1]
             - (array_agg(coalesce(e.pct_before, 0) order by e.report_date))[1] as points
    from events e, w where e.report_date >= w.s and e.kind in ('buy', 'sell', 'new', 'exit')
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

create or replace function api_search(q text) returns json
language sql stable security invoker set search_path = public as $$
  with qq as (
    select trim(q) as q,
           replace(replace(replace(trim(q), '\', '\\'), '%', '\%'), '_', '\_') as p
  ),
  hs as (
    select h.id, h.display_name, h.kind, h.last_seen,
           (select n.name from holder_names n where n.holder_id = h.id and n.name ilike '%' || qq.p || '%'
              and n.name <> h.display_name order by n.days desc limit 1) as matched
    from holders h, qq
    where length(qq.q) >= 2 and (h.display_name ilike '%' || qq.p || '%'
      or exists (select 1 from holder_names n where n.holder_id = h.id and n.name ilike '%' || qq.p || '%'))
    order by h.last_seen desc nulls last limit 40
  )
  select json_build_object(
    'tickers', (select coalesce(json_agg(json_build_array(x.ticker, x.name, x.last_seen) order by x.ticker ilike qq.p || '%' desc, x.ticker), '[]'::json)
                from tickers x, qq where length(qq.q) >= 1 and (x.ticker ilike qq.p || '%' or x.name ilike '%' || qq.p || '%')),
    'holders', (select coalesce(json_agg(json_build_array(id, display_name, kind, last_seen, matched)), '[]'::json) from hs)
  )
$$;
