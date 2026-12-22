-- Separate consented acquisition data from product records. Times are Unix milliseconds.
CREATE TABLE growth_visitors (id text PRIMARY KEY, first_touch text NOT NULL, last_touch text NOT NULL, touched bigint NOT NULL, seen bigint NOT NULL, born bigint NOT NULL);
CREATE TABLE growth_sync (key text PRIMARY KEY,touched bigint NOT NULL);
CREATE TABLE growth_accounts (account_id text PRIMARY KEY, visitor text NOT NULL REFERENCES growth_visitors(id) ON DELETE CASCADE, activation text NOT NULL DEFAULT 'first_record_created');
CREATE TABLE growth_events (id text PRIMARY KEY, visitor text NOT NULL REFERENCES growth_visitors(id) ON DELETE CASCADE, name text NOT NULL, at bigint NOT NULL, page text NOT NULL, touch text NOT NULL, experiment text, version integer, variant text, cents integer, currency text);
CREATE INDEX growth_events_date ON growth_events(at,id);
CREATE INDEX growth_events_visitor ON growth_events(visitor,name,at);
CREATE UNIQUE INDEX growth_exposure_once ON growth_events(visitor,experiment,version) WHERE experiment IS NOT NULL;
CREATE TABLE growth_forget (id text PRIMARY KEY, at bigint NOT NULL);
CREATE TABLE growth_quality (day text NOT NULL, reason text NOT NULL, count integer NOT NULL, PRIMARY KEY(day,reason));
CREATE TABLE growth_config (id integer PRIMARY KEY CHECK(id=1), revision integer NOT NULL, state text NOT NULL);
CREATE TABLE growth_spend (day text NOT NULL, source text NOT NULL, campaign text NOT NULL, kind text NOT NULL CHECK(kind IN ('actual','estimate')), cents integer NOT NULL CHECK(cents>=0), PRIMARY KEY(day,source,campaign,kind));
ALTER TABLE billing_orders ADD COLUMN paid_cents integer;
ALTER TABLE billing_orders ADD COLUMN paid_currency text;
ALTER TABLE billing_orders ADD COLUMN paid_at bigint;
-- Billing reconciliation survives webhook retries and refund-before-checkout delivery.
CREATE TABLE billing_growth_checkouts (session_id text PRIMARY KEY,reference text NOT NULL,completed_at bigint NOT NULL);
CREATE INDEX billing_growth_reference ON billing_growth_checkouts(reference);
CREATE TABLE billing_refund_totals (payment_intent text NOT NULL, cumulative integer NOT NULL, currency text NOT NULL, at bigint NOT NULL, PRIMARY KEY(payment_intent,cumulative));

ALTER TABLE growth_visitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth_sync ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth_forget ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth_quality ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE growth_spend ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_growth_checkouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_refund_totals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON growth_visitors,growth_sync,growth_accounts,growth_events,growth_forget,growth_quality,growth_config,growth_spend,billing_growth_checkouts,billing_refund_totals FROM anon,authenticated,PUBLIC;

CREATE OR REPLACE FUNCTION public.prune_growth() RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE cutoff bigint := floor(extract(epoch from now() - interval '90 days')*1000);
BEGIN
  DELETE FROM billing_growth_checkouts WHERE completed_at < cutoff;
  DELETE FROM growth_events WHERE at < cutoff;
  DELETE FROM growth_visitors WHERE seen < cutoff OR born < cutoff;
  DELETE FROM growth_sync WHERE touched < cutoff;
  DELETE FROM growth_forget WHERE at < cutoff;
  DELETE FROM growth_quality WHERE day < to_char(now() - interval '90 days','YYYY-MM-DD');
END $$;
REVOKE ALL ON FUNCTION public.prune_growth() FROM PUBLIC,anon,authenticated;
CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.schedule('everkeep-growth-retention','17 4 * * *','SELECT public.prune_growth()');
