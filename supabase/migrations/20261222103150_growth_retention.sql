-- The daily job only expires the acquisition data introduced by the growth migration.
SELECT cron.schedule('everkeep-growth-retention', '17 4 * * *', $job$
  DELETE FROM public.billing_growth_checkouts WHERE completed_at < floor(extract(epoch from now() - interval '90 days') * 1000);
  DELETE FROM public.growth_events WHERE at < floor(extract(epoch from now() - interval '90 days') * 1000);
  DELETE FROM public.growth_visitors WHERE seen < floor(extract(epoch from now() - interval '90 days') * 1000) OR born < floor(extract(epoch from now() - interval '90 days') * 1000);
  DELETE FROM public.growth_sync WHERE touched < floor(extract(epoch from now() - interval '90 days') * 1000);
  DELETE FROM public.growth_forget WHERE at < floor(extract(epoch from now() - interval '90 days') * 1000);
  DELETE FROM public.growth_quality WHERE day < to_char((now() at time zone 'UTC') - interval '90 days','YYYY-MM-DD');
$job$);
