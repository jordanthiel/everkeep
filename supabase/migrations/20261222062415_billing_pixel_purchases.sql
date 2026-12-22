ALTER TABLE public.billing_orders ADD COLUMN checkout_reference TEXT;
ALTER TABLE public.billing_orders ADD COLUMN pixel_reported INTEGER NOT NULL DEFAULT 0;
CREATE INDEX billing_orders_checkout_reference ON public.billing_orders(checkout_reference)
  WHERE checkout_reference IS NOT NULL;
