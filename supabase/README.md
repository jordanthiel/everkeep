# Everkeep sharing on Supabase + Resend

Online sharing uses the existing Supabase project for Auth, Postgres, Edge Functions and private Storage. Resend remains the email provider, with `Everkeep <sharing@useeverkeep.com>` selected as the sender. Verify `useeverkeep.com` in Resend before enabling delivery. No Cloudflare sharing service is required. The landing page and browser sharing app are one static website build, with sign-in and invitation acceptance at `/share/`.

New vaults require verified email sign-in and an online owner check at creation and every open/unlock/restore. The file stays local: the server stores an ID, account and encrypted envelope, including the protected unlock secret. Hosted records remain a separate explicit action. Existing vaults retain their prior access behavior. No hosted vault data needs migrating from Cloudflare: that sharing service was never deployed. The old Stripe worker can forward its existing webhook URL to this service during migration.

## Connect the existing project

1. Choose the existing project's reference and run `supabase link --project-ref YOUR_PROJECT_REF`. There is deliberately no production project reference checked into this repository.
2. Review all SQL files under `supabase/migrations/`, then apply them in order with `supabase db push`. For an existing deployment, follow the encryption rollout below before releasing the current function. The migrations create application tables, the private `everkeep-shared-files` bucket, and the private key mapping. Supabase Auth tables remain in the separate `auth` schema. Row-level security is enabled, with no direct grants to browser `anon` or `authenticated` roles. The sharing API checks record-level authorization before decrypting content.
3. In Supabase Auth, enable email sign-in and configure **Custom SMTP using the existing Resend account**. Use host `smtp.resend.com`, port `465`, username `resend`, your Resend API key as the password, sender email `sharing@useeverkeep.com`, and sender name `Everkeep`. Set email OTP length to six digits and expiry to ten minutes. The passwordless sign-in template must display `{{ .Token }}`; the app uses codes, not magic-link redirects.
4. Set the following Edge Function secrets (see `.env.example`):
   - `SHARING_PUBLIC_URL`: the actual portal URL, including `/share` when hosted there.
   - `SHARING_FROM_EMAIL`: a sender on the existing verified Resend domain.
   - `RESEND_API_KEY`: the existing Resend key authorized for that sender.
   - `SHARING_AUTH_SECRET`: an independent random secret of at least 32 characters, used to fingerprint retries without retaining invitation passwords.
   - Optionally `SHARING_DATABASE_URL`: the project's transaction-mode pooler connection string. The runtime's `SUPABASE_DB_URL` is used otherwise. Prepared statements are disabled for pooler compatibility.

   For local development copy `.env.example` to `.env.local` and supply your own values. For hosted deployment use a separate ignored production env file, such as `supabase secrets set --env-file supabase/.env.production.local`; never upload local sandbox or local encryption credentials. Never commit that file. The runtime supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`; the server key never enters browser or desktop bundles.
5. Deploy with `supabase functions deploy sharing`. `verify_jwt=false` is intentional because sign-in is public. The handler validates Supabase Auth on every protected request and checks ownership/membership before returning or changing information. CORS allows only the configured portal origin.
6. Build the combined website from the repository root:
   ```sh
   VITE_SHARING_API_URL=https://PROJECT_REF.supabase.co/functions/v1/sharing npm run website:build
   ```
   Publish `website/dist` as one deployment. Serve `/share/` from `share/index.html` and redirect `/share` to `/share/`. Set `SHARING_PUBLIC_URL` to `https://YOUR_WEBSITE/share`. Invitations use this website URL, not the API hostname. See `website/README.md` for routing and environment settings. Allow connections to that Supabase project in the website CSP and avoid third-party scripts in the authenticated page.
7. Build the desktop app with:
   ```sh
   EVERKEEP_SHARING_URL=https://PROJECT_REF.supabase.co/functions/v1/sharing npm run build
   ```
   Use the same variable for the normal packaging command. The desktop learns the portal URL from `/api/config`. Unconfigured builds keep local saving and exports available.
8. Verify with accounts you control: email sign-in, invitations, browser/app opening, collaborator edits, source sync, session renewal and revocation. Automated tests never send real emails.

## File-based access and optional hosting

1. Keep saving the original local vault normally, without an account or upload.
2. In Review & share, sign in and choose **Register file-based sharing**. The original file stores its service URL, vault registration ID, verified owner ID/email, and storage mode. The service stores the vault ID/name, owner identity, and grants; no records are uploaded.
3. Choose **Save a file for recipients**. This creates an `everkeep-access` version 1 `.everkeep` file, containing individually AES-256-GCM-encrypted records and attachments. Every saved package gets new random per-record keys. New clients place these keys inside the owner and authorized recipients’ encrypted envelopes. Older registrations use the `file_packages` table until upgraded. Authenticated additional data binds each encrypted record to its vault, file package, owner ID, and record ID. Shared files are limited to 200 MB.
4. Distribute that file yourself (for example, Google Drive), select recipients/scopes/editing permission, and put the download location in the invitation instructions. Recipients sign in, accept, and select the downloaded file in the combined website or desktop Shared with me screen. Desktop Open and OS file-open also recognize the access-controlled format. Files never supply an API URL; only the configured trusted service receives authentication.
5. Email verification releases only the permitted record keys. A local password cannot bypass these permissions. Personal original SQLite/password-protected copies retain their existing behavior and are clearly distinguished from access-controlled recipient files.
6. Collaborators edit their file copy and explicitly download **Save updated Everkeep file**. This preserves encrypted records outside their scope. It does not update the sender or hosted vault, and Everkeep does not automatically import or trust edits returned by another person. File attribution is not independently verified. View-only access prevents editing through the app, but cannot prevent someone who has decrypted information from changing or copying it outside the app.
7. **Enable online sharing** uploads the current contents and starts existing synchronization, using the same registration and grants. Existing hosted vaults continue to work; existing distributed files can still be opened with current grants. This version does not remove already-hosted data or automatically convert old personal copies.

An internet connection and functioning key service are required to open recipient files. No file contents or record keys are persisted in browser storage. Revocation prevents future key retrieval; it cannot revoke information or keys already obtained. For older registrations, recovery still requires the original `file_packages` rows and their managed keys until upgraded.

Deploy the additive migration before deploying the updated sharing function, then redeploy the website and rebuild desktop clients. No new environment variables are required. Older desktop builds do not understand the new access-controlled file format.

## Security and behavior

- Supabase Auth supplies verified account IDs. Vault subject/contact metadata never establishes ownership. Only the owner manages recipients; full viewing and editing remain separate grants.
- New vaults use the [client-side encryption protocol](#end-to-end-encryption). Legacy vaults remain under server-managed encryption until their owners upgrade them. Private Storage requires a server-side access check.
- Selected scope is a fixed set of record IDs; whole-vault access includes future records. Collaborator commits recheck active membership atomically with their revision comparison. Revocation blocks future API access, not copies already viewed or downloaded.
- Supabase Auth issues and validates codes, delivered through its Resend SMTP configuration. Resend's HTTP API sends reviewed invitations with idempotency keys. Invitation passwords are transient and never persisted in sharing tables, Storage or drafts.
- Desktop auth tokens use Electron safeStorage when available. The browser keeps the Auth session in tab-scoped sessionStorage. Trusted devices retain protected recovery material separately. See the recovery instructions below.
- Keep one original local file as the synchronization source. Recipients edit existing shared fields. Creating/archiving records and changing structured relationships remain in the native editor. An older file with unknown remote records stops syncing instead of overwriting hosted information.
- “Save an Everkeep file” creates a portable copy with the existing access requirements. The owner-only secret stays inside the owner envelope. Recipients cannot use their record keys to unlock the original. Older password-only files remain independent of online access controls.

## Owner vault rollout

Apply the migrations and deploy the sharing function before releasing updated clients. Keep the original `owner_vault_keys` and managed keys for legacy vaults until their owners complete the upgrade.

## Validation and local development

- `npm run typecheck` and `npm run lint`
- `deno check --config supabase/functions/sharing/deno.json supabase/functions/sharing/index.ts`
- `npm test`: existing record/packet tests, authorization, Storage/Auth API contracts and session renewal/race handling.
- `npm run test:sharing:postgres`: starts an isolated Postgres 17 Docker container, applies the base schema with an in-memory key provider, and checks transactions, scopes, conflicts, revocation, RLS and private bucket metadata. It removes its container and never connects to a hosted project.
- `npm run test:sharing:supabase`: against the isolated local Supabase stack, checks real email OTP, Edge runtime, Storage, CORS, collaboration, token refresh, and direct-storage access denial. Serve the function with `SHARING_PUBLIC_URL=http://localhost:5173/share` and test-only encryption secrets. The test provisions a local membership directly and never calls Resend.
- `npm run test:sharing`: built Electron/browser flows with intercepted email and test-only Auth/Storage fixtures. Production always uses Supabase Auth/Storage and has no test-login bypass.

For the full local Supabase stack, run `supabase start`, apply local migrations with `supabase migration up --local`, then `npm run sharing:dev`. The runtime provides local Auth/Postgres/Storage; use its local email inbox for Auth codes. Point the portal to `http://127.0.0.1:56421/functions/v1/sharing`, and set `SHARING_PUBLIC_URL` to its actual origin/path. Invites still use the configured Resend key, so use only test recipients you control.

Plan recovery for Storage, Postgres and Supabase Vault together. Replaced snapshots are removed; interrupted operations can leave inaccessible orphan objects. Cleanup must remove only unreferenced objects, not expire the entire bucket.

Invitation emails use Supabase-generated magic links delivered through Resend. The browser exchanges the single-use token hash via `/api/auth/link`; the server derives the account from Supabase verification. Tokens stay in URL fragments and are removed from history before exchange. Existing email-code sign-in remains available for expired links. The service-role key is used only server-side to generate the recipient link and is never returned to the inviter.

## Email-based Lifetime purchases

Local billing uses **Everkeep sandbox** (`acct_1ULTyRHxTxE04IXG`) with `STRIPE_LIVEMODE=false` and one-time $79 price `price_1ULU5aHxTxE04IXGRej1AS12`. Its local checkout is https://buy.stripe.com/test_aFa7sL1WNgBMdxw8Djd3i01 and returns to `http://localhost:5173/buy/success`. Hosted sandbox webhook `we_1ULU5cHxTxE04IXGe088osCy` is **disabled** so test purchases do not write to hosted Supabase. Production uses the separate live Everkeep account with `STRIPE_LIVEMODE=true`, one-time $79 price `price_1ULUrQHRsXKvVxWzfRPc783S`, and payment link https://buy.stripe.com/8x24gzeNu3ICaz0cRMeAg00. Its webhook sends billing events directly to the hosted sharing function. Local sandbox credentials remain independent.

For local testing, keep test credentials and the price/link above in ignored `supabase/.env.local`, with `SHARING_PUBLIC_URL=http://localhost:5173/share`, independent local data/auth secrets, and a dummy Resend key. Run `npm run dev:local` from the repository root with Docker running and the Supabase and Stripe CLIs installed. This starts local Supabase, applies only local migrations, obtains the Stripe CLI webhook signing secret, and runs the local function, webhook forwarder, and website together. It refuses live keys, a database connection override, or any enabled hosted webhook in the sandbox. Stop with Ctrl+C; local database contents persist.

Open `http://localhost:5173`, use Stripe's test card `4242 4242 4242 4242` with a future expiry and any three-digit CVC, and use the same email when signing in. Email codes are in the local inbox at `http://127.0.0.1:56424`; database tables are in Studio at `http://127.0.0.1:56423`. Keep the listener running during checkout. To test the desktop app against the same database, run `EVERKEEP_SHARING_URL=http://127.0.0.1:56421/functions/v1/sharing npm run dev` in another terminal. A downloaded release retains its hosted backend configuration. Local invitation delivery requires a separate local mail setup; the dummy Resend key does not send external invitations.

Apply `supabase/migrations/20260930000000_email_billing.sql` before deploying the function. Billing tables use RLS with no direct grants to `anon` or `authenticated` clients. Configure these server-only values (never `VITE_` variables):

- `STRIPE_SECRET_KEY`: Stripe API credential for retrieving Checkout Sessions.
- `STRIPE_WEBHOOK_SECRET`: signing secret of the endpoint used below.
- `STRIPE_LIFETIME_PRICE_ID`: the one-time Lifetime price, quantity one.
- `STRIPE_PAYMENT_LINK_URL`: its `https://buy.stripe.com/...` Payment Link. Use the same link for the website's `VITE_STRIPE_PAYMENT_LINK`.
- `STRIPE_LIVEMODE=true` for production; explicitly `false` only in an isolated test environment.

Set Stripe's webhook destination to `https://PROJECT_REF.supabase.co/functions/v1/sharing/api/billing/webhook`, subscribing to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, and `charge.dispute.created`. Set the Payment Link confirmation redirect to the website's `/buy/success`. Enable Stripe receipts if desired; the app does not email license keys.

The webhook verifies the raw payload signature and timestamp, then retrieves the Checkout Session from Stripe. Only a settled one-time payment for the configured price grants Lifetime. A website purchase can happen before creating an Everkeep account: its normalized checkout email is matched only after Supabase verifies that email. The first matching account claims the purchase, which then follows the immutable Auth user ID, including through an email change. Client-supplied email, vault contact fields, session IDs on success pages, and Payment Link reference parameters cannot grant an entitlement. App checkout locks the email field to the verified account.

`GET /api/billing/entitlement` and `GET /api/billing/checkout` require verified sign-in. The desktop refreshes benefits after sign-in, periodically during the app session, and when restoring a purchase or returning to the plan screen. Account purchase status is held in memory, not in a transferable license file. Sign-out/account switching clears it; failed online verification returns to free caps without blocking existing record reads or backups. Lifetime applies to the signed-in account's desktop usage, not to a downloaded installer, a recipient's account, or a particular vault file. Vault permissions remain separate.

Refunds (including partial refunds) and disputes block that payment, even if their event arrives before checkout. A late checkout retry cannot reactivate it. Dispute resolution/reinstatement needs an operator review: remove the payment's block only after verifying the dispute outcome in Stripe. Another valid purchase can still grant Lifetime.

Deploy the migration and configured function first, then the website and desktop. The release check requires `email-billing-v1`, advertised only when billing configuration exists. Existing installed signed keys work for the matching verified email. Older purchases that have not been imported need their successful Stripe checkout events replayed, or an audited backfill of eligible settled sessions into `billing_orders` (including refund/dispute blocks), before customers can restore on a new computer; do not infer purchase validity from possession of an email alone. Preserve legacy KV purchase records until reconciliation is complete.

Stripe references: [signature verification](https://docs.stripe.com/webhooks/signature), [retrieve Checkout Session](https://docs.stripe.com/api/checkout/sessions/retrieve), and [locked checkout email](https://docs.stripe.com/payment-links/customize#customize-checkout-with-url-parameters).

## Earlier server-managed vault encryption and recovery

Each earlier, server-managed registration has its own random 32-byte data key. This includes hosted vaults and registrations for local files. The database creates the key at registration and stores only its reference in `everkeep_private.vault_keys`. [Supabase Vault](https://supabase.com/docs/guides/database/vault) protects the key under the project's managed encryption key. A database transaction covers registration, key provisioning and the first encrypted upload. A missing mapping or failed authentication stops the operation. Deleting a registration also removes its managed key.

The server uses the authorized vault ID to look up its key through a privileged database connection. Version 2 uses AES-256-GCM with a fresh 12-byte IV and authenticates the format, vault ID and object context. This covers snapshots, attachments, owner unlock secrets and recipient key packages. Existing local file formats and their original unlock secrets stay unchanged. The server can read authorized data. A privileged database administrator or a compromised runtime can also access managed keys. Never grant browser roles access to the private schema or the decrypted secrets view.

Back up Storage and the database together, including the private mapping, Vault secrets and original owner and package rows. Check that the recovery environment can decrypt the secrets with the original project's managed key. Test a restore before changing projects or retiring any key. Ordinary database dumps alone do not establish recoverability. Keep the previous `SHARING_DATA_KEY` protected for as long as any pre-migration backup needs it. Fresh projects do not use this secret.

### Upgrading from the previous shared key

1. Apply `20261219043822_per_vault_encryption_keys.sql`. Confirm each registration has a distinct secret reference. Backfill provisions keys without changing existing content.
2. In a trusted service environment supply `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL` (or `SHARING_DATABASE_URL`) and the previous `SHARING_DATA_KEY`. Use the command below with `check` to authenticate the inventory and test a round trip without writing. Never log payloads, keys or credentials.
3. For a rolling deployment only, pass `LEGACY_DATA_KEY: required('SHARING_DATA_KEY')` alongside `VAULT_KEYS` in the sharing handler configuration. Wait for old writers to drain. All new writes must use version 2. During the upgrade use this compatibility build for rollback. Older builds cannot read version 2.
4. Run `apply` once. It repeats preflight, stages and verifies encrypted Storage copies, replaces the original paths, and verifies stored bytes. Key rows use conditional updates in transactions. An interrupted run can be retried. Inspect remaining `rekey/` objects before cleanup and preserve the verified copy if the original is unavailable.
5. Run `verify` to authenticate every object and key row with the per-vault keys alone. Require zero legacy items and account for every active snapshot. Deploy the unmodified sharing function and rerun verification. Keep any maintenance runner private and remove it after verification.

```sh
deno run --config supabase/functions/sharing/deno.json --allow-env --allow-net supabase/maintenance/rekey.ts check
```

## End-to-end encryption

After the per-vault migration, apply `20261219134343_end_to_end_vaults.sql` and then `20261219143200_expire_staged_attachments.sql`. Deploy the sharing Edge Function with all its shared TypeScript modules. Confirm that `/api/config` advertises `e2ee-v1` before releasing web and desktop clients. Existing clients can read their original registrations, but they cannot open upgraded vaults. Retain a compatible client and server during any rollback. Never restore an old plaintext endpoint over an upgraded vault.

### Device enrollment and recovery

The account holder saves a randomly generated 256-bit recovery key on first use. The browser can print it or download a text file. Desktop saves a text file. Keep it offline and separate from the vault. Another trusted device can display or export it under **Recovery key**. Signing in with email alone cannot unlock an existing encrypted profile. There is no support reset. Losing the last trusted device and every copy of the recovery key permanently loses the data.

Trusted browsers use a non-extractable AES key in IndexedDB to protect recovery material. Sign-out clears the active keyring but keeps trusted-device enrollment. **Forget this device** removes enrollment and signs out. Desktop uses OS-protected storage where available. If a trusted device cannot read or verify its saved key, it prompts for the original recovery key. A cancelled prompt or an incorrect key leaves the saved copy unchanged. A stolen unlocked device or malicious code running in the app's origin can read unlocked information.

### Sharing and inheritance

The owner invites a verified email. The recipient accepts and enrolls a device. Compare the safety code by phone or in person. The owner must approve the matching code in **People with access**. Do this while the owner is available. Once approved, recipients can open authorized content without the owner online. Whole-vault grants include future records. Selected grants include only the listed record IDs. Neither grant conveys the owner unlock secret, account recovery material or private plan. Sharing is immediate after approval. It does not transfer ownership, wait for a death certificate or provide a way to recover the owner's account.

The owner client seals a fresh independent key per record on each owner write and grant change. Keys for selected records and permitted recipient file packages are included in an individually encrypted recipient envelope. Removing or narrowing a grant rotates record keys and removes affected access in one conditional database transaction. Existing immutable attachments and previously distributed files can still be opened by someone who already saved their keys and ciphertext. New and changed attachments get new keys. Revocation cannot erase previously downloaded information.

### Storage and verification

- `e2ee_profiles(account_id, public_key, backup)` stores a P-256 public identity and an AES-GCM encrypted backup of private key material. Recovery keys stay on user devices. The profile cannot be overwritten through the API. If an owner or approved recipient is missing a profile, restore the original profile from the matching database backup. Enrollment is blocked to prevent replacing the identity.
- `e2ee_documents(vault_id, seq, document)` stores owner and recipient envelopes, encrypted names, encrypted records, opaque file references and entry counts. The service filters records and returns only the authenticated caller's envelope. A sequence check protects concurrent grant and content changes.
- `e2ee_blobs(vault_id, blob_id, bytes, staged_at)` tracks encrypted objects under `sealed/<vault_id>/<blob_id>` in private Storage. The device checks authentication, length and checksum before returning plaintext. Object IDs are random. A web upload or upgrade reserves space before publishing. Publication clears `staged_at` in the document transaction. On failure the client requests cleanup and retries when it can reconnect. Each new upload to the vault also reclaims up to ten uncommitted objects older than 24 hours. Cleanup checks the current document under the vault lock. Existing rows and attachments already referenced by a desktop publication have no expiry.
- An account-specific owner secret derives unique keys for each vault and purpose with a fresh salt on every write. The client uses Web Crypto P-256 ECDH, HKDF-SHA-256 with a fresh salt, and AES-256-GCM with random 96-bit IVs. Authenticated context binds account, vault, purpose, record version or file identity as applicable. A protected policy digest covers immutable fields and attachment references. The clients validate editable fields. Server authorization still controls who can publish edits.
- Account identities, invitation instructions, scopes, record and object IDs, sizes, activity times, billing and audit data remain visible to the service. Never put secrets in email instructions. A compromised client, malicious web build or malicious software update can expose plaintext. The protocol has no independent security audit or external rollback transparency log.

### Existing vaults

Older data needs a deliberate upgrade on the owner's device, which must have access to the original data. Updated clients can read earlier vaults, but they require the upgrade before writing hosted content. This prevents a server-supplied format change from silently routing a protected save through the plaintext API. Update every client first and preserve a tested backup. From **My vaults** or **Shared vaults**, choose **Enable end-to-end encryption**. Save the recovery key. The device reads the original vault through its authorized API, encrypts and verifies the new content, and preserves existing local-file unlock and recipient package keys. The final transaction checks the revision and the inventory of stored keys, replaces the old registration data and retires its managed key. Failed preflight leaves the previous registration available. Verify access and approve recipients again. An older backup may still contain data and keys from the previous model. The change cannot retroactively protect copies already obtained.

Run `npm test`, `npm run test:sharing`, `npm run typecheck` and `npm run lint`. Test a restore on a second device and verify recipient removal before broad release. Back up encrypted profiles, documents, registrations, memberships and Storage together. A service backup alone cannot recover an end-to-end encrypted account.

## Growth reporting

See [growth configuration, retention and reporting](../website/GROWTH.md).
