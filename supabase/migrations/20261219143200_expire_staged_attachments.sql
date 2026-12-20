-- Only uncommitted uploads receive a timestamp. Never expire pre-existing objects.
alter table public.e2ee_blobs add column staged_at timestamptz;
