-- Share of holders whose parsed accounts add up to the combined total printed
-- in the file ("Saham Gabungan Per Investor"): a per-day reliability score.
alter table report_days add column balance_rate numeric(5, 4);
alter table report_days add column source_format text;
