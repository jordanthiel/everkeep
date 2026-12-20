-- Only encrypted account backups and envelopes are stored here. No browser grants.
create table public.e2ee_profiles (
  account_id text primary key references public.users(id) on delete cascade,
  public_key text not null,
  backup text not null
);
create table public.e2ee_documents (
  vault_id text primary key references public.vaults(id) on delete cascade,
  seq integer not null check (seq > 0),
  document text not null
);
create table public.e2ee_blobs (
  vault_id text not null references public.vaults(id) on delete cascade,
  blob_id text not null,
  bytes integer not null check (bytes > 0),
  primary key (vault_id,blob_id)
);
alter table public.e2ee_profiles enable row level security;
alter table public.e2ee_documents enable row level security;
alter table public.e2ee_blobs enable row level security;
revoke all on public.e2ee_profiles, public.e2ee_documents, public.e2ee_blobs from public, anon, authenticated, service_role;

-- No managed data key for a new E2EE vault. Keep legacy clients working on existing registrations.
create or replace function everkeep_private.provision_vault_key() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.payload not like 'e2ee:%' then
    insert into everkeep_private.vault_keys (vault_id, secret_id)
    values (new.id, vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64')));
  end if;
  return new;
end;
$$;
create function everkeep_private.finish_e2ee_upgrade() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.payload like 'e2ee:%' and new.payload is distinct from old.payload
    and not (old.payload='e2ee:file' and new.payload='e2ee:hosted') then
    raise exception 'Encrypted vault format cannot be changed';
  end if;
  if old.payload not like 'e2ee:%' and new.payload like 'e2ee:%' then
    delete from everkeep_private.vault_keys where vault_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function everkeep_private.finish_e2ee_upgrade() from public, anon, authenticated, service_role;
create trigger finish_e2ee_upgrade after update of payload on public.vaults
for each row execute function everkeep_private.finish_e2ee_upgrade();

-- Serialize old-client key creation with the final migration transaction.
create function everkeep_private.check_legacy_key_write() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  current_payload text;
begin
  select payload into strict current_payload from public.vaults where id=new.vault_id for update;
  if current_payload like 'e2ee:%' then
    raise exception 'Encrypted vaults cannot accept server-managed keys';
  end if;
  return new;
end;
$$;
revoke all on function everkeep_private.check_legacy_key_write() from public, anon, authenticated, service_role;
create trigger check_legacy_owner_write before insert or update on public.owner_vault_keys
for each row execute function everkeep_private.check_legacy_key_write();
create trigger check_legacy_package_write before insert or update on public.file_packages
for each row execute function everkeep_private.check_legacy_key_write();
