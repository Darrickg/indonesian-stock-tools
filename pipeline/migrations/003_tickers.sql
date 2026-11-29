-- Listed companies seen in the reports, with the latest company name.
create table tickers (
  ticker text primary key,
  name text,
  first_seen date not null,
  last_seen date not null
);
alter table tickers enable row level security;
create policy tickers_public_read on tickers for select using (true);
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant select on tickers to anon, authenticated;
  end if;
end $$;
