-- Whale tracker schema.
-- History is stored as intervals (a row only when a holding changes), so a
-- year of daily files costs tens of thousands of rows, not millions.

-- Every archived raw file and what happened when it was ingested.
create table source_files (
  id bigint generated always as identity primary key,
  dataset text not null,
  release text not null,
  asset_name text not null,
  sha256 text not null unique,
  size_bytes bigint not null,
  format text not null check (format in ('pdf', 'xlsx')),
  source_url text,
  source_title text,
  announcement_no text,
  published_at timestamptz,
  report_date date,
  prev_date date,
  status text not null default 'pending'
    check (status in ('pending', 'ingested', 'rejected', 'superseded', 'skipped')),
  checks jsonb,
  error text,
  parser_version text,
  ingested_at timestamptz,
  archived_at timestamptz,
  unique (release, asset_name)
);
create index source_files_report_date on source_files (dataset, report_date);

-- A real-world holder ("whale"). holder_key is the parser's normalized name.
create table holders (
  id bigint generated always as identity primary key,
  holder_key text not null unique,
  display_name text not null,
  kind text not null default 'unknown'
    check (kind in ('person', 'company', 'fund', 'government', 'unknown')),
  country text,
  first_seen date,
  last_seen date
);

-- Other normalized names that refer to the same holder.
create table holder_aliases (
  alias_key text primary key,
  holder_id bigint not null references holders (id) on delete cascade,
  reason text not null check (reason in ('continuity', 'manual')),
  linked_on date,
  detail jsonb
);
create index holder_aliases_holder on holder_aliases (holder_id);

-- Every spelling seen for a holder.
create table holder_names (
  holder_id bigint not null references holders (id) on delete cascade,
  name text not null,
  first_seen date not null,
  last_seen date not null,
  primary key (holder_id, name)
);

-- The report dates that have been ingested, in order.
create table report_days (
  report_date date primary key,
  prev_date date,
  source_file_id bigint references source_files (id),
  holders int not null,
  positions int not null,
  tickers int not null,
  events int not null default 0,
  flags int not null default 0,
  ingested_at timestamptz not null default now()
);

-- Owner-level holding (all broker accounts summed) per ticker, as intervals:
-- valid from valid_from (inclusive) to valid_to (exclusive, null = current).
create table positions (
  holder_id bigint not null references holders (id),
  ticker text not null,
  valid_from date not null,
  valid_to date,
  shares bigint not null,
  pct numeric(9, 4),
  accounts smallint not null,
  primary key (holder_id, ticker, valid_from)
);
create index positions_ticker on positions (ticker, valid_from);
create index positions_current on positions (ticker) where valid_to is null;

-- Same, split by broker / custodian label (accounts with the same label summed).
create table account_positions (
  holder_id bigint not null references holders (id),
  ticker text not null,
  account text not null,
  valid_from date not null,
  valid_to date,
  shares bigint not null,
  primary key (holder_id, ticker, account, valid_from)
);
create index account_positions_current on account_positions (holder_id, ticker) where valid_to is null;

-- One row per holder per ticker per report day when something happened.
create table events (
  id bigint generated always as identity primary key,
  report_date date not null,
  prev_date date,
  ticker text not null,
  holder_id bigint not null references holders (id),
  kind text not null check (kind in ('new', 'exit', 'buy', 'sell', 'shuffle')),
  shares_before bigint,
  shares_after bigint not null,
  delta bigint,
  pct_before numeric(9, 4),
  pct_after numeric(9, 4),
  moved bigint,
  implied_outstanding bigint,
  note text,
  unique (report_date, ticker, holder_id)
);
create index events_holder on events (holder_id, report_date);
create index events_ticker on events (ticker, report_date);

-- Things worth a second look, computed from events and history.
create table flags (
  id bigint generated always as identity primary key,
  report_date date not null,
  rule text not null,
  severity text not null check (severity in ('info', 'notable', 'high')),
  ticker text,
  holder_id bigint references holders (id),
  title text not null,
  detail jsonb
);
create unique index flags_unique on flags (report_date, rule, coalesce(ticker, ''), coalesce(holder_id, 0));
create index flags_ticker on flags (ticker, report_date);
create index flags_holder on flags (holder_id, report_date);

-- Read access for the public site (Supabase anon / authenticated roles).
-- Tables keep RLS on; each gets an explicit read-only policy.
do $$
declare t text;
begin
  for t in select unnest(array['source_files', 'holders', 'holder_aliases', 'holder_names',
                               'report_days', 'positions', 'account_positions', 'events', 'flags'])
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select using (true)', t || '_public_read', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('grant select on %I to anon, authenticated', t);
    end if;
  end loop;
end $$;
