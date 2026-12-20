-- Key references only. Supabase Vault encrypts each random secret under its managed key.
create extension if not exists pgcrypto with schema extensions;
create extension if not exists supabase_vault with schema vault;
create schema if not exists everkeep_private;
revoke all on schema everkeep_private from public, anon, authenticated, service_role;

create table everkeep_private.vault_keys (
  vault_id text primary key references public.vaults(id) on delete cascade,
  secret_id uuid not null unique,
  created_at timestamptz not null default now()
);
alter table everkeep_private.vault_keys enable row level security;
revoke all on everkeep_private.vault_keys from public, anon, authenticated, service_role;

create function everkeep_private.provision_vault_key() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into everkeep_private.vault_keys (vault_id, secret_id)
  values (new.id, vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64')));
  return new;
end;
$$;
create function everkeep_private.remove_vault_key() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end;
$$;
revoke all on function everkeep_private.provision_vault_key() from public, anon, authenticated, service_role;
revoke all on function everkeep_private.remove_vault_key() from public, anon, authenticated, service_role;

create trigger provision_vault_key after insert on public.vaults
for each row execute function everkeep_private.provision_vault_key();
create trigger remove_vault_key after delete on everkeep_private.vault_keys
for each row execute function everkeep_private.remove_vault_key();

-- Each invocation generates an independent secret, including for file-only registrations.
insert into everkeep_private.vault_keys (vault_id, secret_id)
select v.id, vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64'))
from public.vaults v
where not exists (select 1 from everkeep_private.vault_keys k where k.vault_id = v.id);
