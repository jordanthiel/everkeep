# Everkeep website

One static deployment serves the landing page at `/`, web vaults at `/app/`, purchase confirmation at `/buy/success`, and shared-vault sign-in and invitation acceptance at `/share/`.

## Develop and deploy

Install dependencies in both the repository root and `website` (`npm ci` in each).
Run `npm run dev:local` from the root for local purchase testing. It runs local Supabase, the sharing function, Stripe webhook forwarding, and the website together. See [local billing setup](../supabase/README.md#email-based-lifetime-purchases). Development refuses hosted Supabase endpoints to prevent accidental writes to the hosted database. `npm run website:dev` starts only the website and requires the local backend and Stripe listener to be running separately.
Set `VITE_SHARING_ENDPOINT=https://PROJECT_REF.supabase.co/functions/v1/sharing` and a live `VITE_STRIPE_PAYMENT_LINK` in `website/.env.production.local` or the host build environment, then run `npm run website:build` from the root. Publish the entire `website/dist` directory as one deployment. `sharing:build` is a compatibility alias for this same build.

Serve `/app/` from `app/index.html` and `/share/` from `share/index.html` (including on reload), redirect `/share` to `/share/`, and rewrite `/buy/success` to the root `index.html`. Invitation links use `/share/#vault/VAULT_ID`; their hash survives sign-in. Set the Supabase `SHARING_PUBLIC_URL` secret to `https://YOUR_WEBSITE/share`. Supabase remains the API/Auth/Storage backend; there is no separate recipient website deployment.

The authenticated pages have separate HTML entries, no marketing font requests, and a no-referrer policy. Allow connections to your Supabase endpoint in the host CSP; exclude `/app/` and `/share/` from all third-party analytics. Never put Resend keys or Supabase service secrets in `VITE_` variables.

Browser access supports hosted shared vaults and locally selected access-controlled `.everkeep` files. File contents stay on the device; email verification retrieves only permitted record keys. File edits require saving an updated file and do not synchronize. Creating local vaults and the complete guided editor remain in the desktop app.

## Web vaults

Apply `20261219134343_end_to_end_vaults.sql` and `20261219143200_expire_staged_attachments.sql` from `supabase/migrations/`, then deploy the updated Supabase sharing function before updating the website. Verify the service advertises `e2ee-v1`. See [encryption and recovery](../supabase/README.md#end-to-end-encryption) before upgrading existing vaults. Keep `SHARING_PUBLIC_URL` pointed at the recipient portal on the same origin. The production build requires the sharing endpoint.

A web owner starts at `/app/`. Setup, walkthrough pages, record forms, review, and family packets use the desktop renderer. The browser runs the shared repositories against in-memory SQLite. Only the authentication session is saved in session storage. An account-only snapshot contains the owner’s tables, progress and packet draft. For new and upgraded vaults the device encrypts the title, owner tables, records and attachments before uploading them. The API retains email, access metadata, revisions, record IDs, counts and ciphertext. Trusting a browser stores a non-extractable local wrapping key and protected recovery material in IndexedDB. Choose **Forget this device** to remove them. Sign-out alone preserves a trusted device. Recipients see the scoped sharing projection only. Conditional saves reject stale revisions. Pre-walkthrough web vaults keep their original editor to preserve older records. Web vaults and desktop originals remain separate. The web editor never uploads desktop files automatically. Recipients use the established scoped flow at `/share/`.

Web records use the existing account entitlement. A free vault allows five entries and five files. Contacts and financial accounts follow the desktop rules. Web uploads are limited to 10 MB each, 100 MB per vault. Owners can export a readable unencrypted ZIP or delete the web vault after confirming its name. The ZIP contains a readable copy and a private data export. It cannot be restored as a desktop vault. Serve the bundled SQLite .wasm asset as application/wasm. A restrictive CSP must allow wasm-unsafe-eval on /app/ for the browser engine.

Run `npm run test:sharing` for the desktop, recipient and phone-width owner flows with simulated services. With the isolated local Supabase stack and sharing function running, `npm run test:sharing:supabase` exercises real local Auth, Postgres and Storage. Both tests use disposable accounts and skip external mail delivery.

## Download links

The landing page reads the latest published stable release from the public GitHub API for `jordanthiel/everkeep` on load and every five minutes while visible. Publishing a release as **Latest** updates the displayed version and download links without a Vercel environment change or redeployment. Drafts and prereleases are excluded.

Publish the completed Mac and Windows artifacts before making the release public. Mac links select the uploaded `Everkeep-VERSION-arm64.dmg` (Apple Silicon) and `Everkeep-VERSION.dmg` (Intel); Windows uses `Everkeep-win-x64.exe`. Missing artifacts and API failures fall back to GitHub's latest-release page instead of a stale or guessed installer URL. The unauthenticated GitHub API can be rate limited; no API token is shipped to visitors.

`VITE_DOWNLOAD_MAC`, `VITE_DOWNLOAD_WIN`, `VITE_RELEASES_URL`, and `VITE_APP_VERSION` are no longer used and can be removed from Vercel. Keep `VITE_SHARING_ENDPOINT` and `VITE_STRIPE_PAYMENT_LINK`. Remove obsolete `VITE_LICENSE_API_URL`.

New invitations include single-use Supabase email sign-in tokens in the URL fragment. The portal removes the token from history, exchanges it for a verified session, and then applies the existing vault permissions. Expired or previously used links fall back to email-code sign-in. Old invitation links still work through email-code sign-in. Never log or expose invitation tokens.

`VITE_SHARING_ENDPOINT` is a public Config variable containing only the function URL. The legacy `VITE_SHARING_API_URL` is used only if the new variable is absent.

Purchases use the checkout email. `/buy/success` explains downloading and signing in with that email; it does not expose or fetch a license key. Configure Stripe billing and the webhook in [Supabase setup](../supabase/README.md#email-based-lifetime-purchases) before publishing.

Production builds reject sandbox Stripe links; local development rejects live links. Keep local sandbox configuration in `website/.env.development.local` and `supabase/.env.local`, separate from production secrets. Root `.env.local` contains live Stripe credentials and is gitignored; it is never loaded by the local development launcher.

## Audit follow-up content

The build emits static homepage HTML, `/vs/trustworthy`, `/vs/local-legacy-vault`,
`/vs/nokbox`, `/refunds`, `robots.txt`, `sitemap.xml`, and `llms.txt`. Routes are
configured in the root Vercel configuration and the `_redirects` fallback.
Comparison facts live in `src/content/comparisons.ts`; recheck the linked vendor
sources when updating the October 2, 2026 date. Do not invent competitor limitations.
The sitemap lists public marketing pages and excludes authenticated `/app/`, `/share/` and
checkout confirmation. Canonical URLs use `https://www.useeverkeep.com`.

Outstanding owner content:

- D3.2 (0/5): `src/content/trust.ts` has an empty `testimonials` array. Add 3–5
  consented, specific outcome quotes with first name, context, and a local photo
  path. The section is already wired between guided sections and pricing, and
  stays hidden until real content exists. Do not put example quotes in production.
- D1.5 (2/3): fill `productPreview` in `src/content/trust.ts` with a screenshot of realistic, fictional vault data and its
  prepared family packet. The existing demo poster shows the introductory prompt,
  not a completed record; do not present it as a customer's vault or an outcome.
- D1.4 (2/3): confirm whether hosted storage is included in Lifetime and its limits.
  Fill `hostedStorageAnswer` in `src/content/trust.ts` to enable the FAQ and its
  matching schema. The shutdown FAQ states the actual service dependency;
  hosted sharing and access-controlled files do not work after the key service closes.
- D3.3 (1/4): founder story/block and about page omitted at the owner's request.
- D3.5 (0/3): release-history link added; independent reviews, press, and community
  evidence still require real sources. Do not imply GitHub releases are endorsements.
- D4.3 (2/5): no launch discount was supplied, so no discount or fictitious original
  price is published. The badge says Recommended rather than claiming popularity.

Refund terms use support@useeverkeep.com and the audit's 30-day full-refund promise.
Release activity is the latest stable release's installer download total (DMG/EXE),
not unique users, and is hidden when unavailable or zero. Avatars require consent.
The suggested “less than one month” subscription claim was corrected to less than
one year of Trustworthy Silver ($120, billed annually), with a source on the comparison page.
