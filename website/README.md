# Everkeep website

One Vercel project serves the homepage, five campaign pages, the internal growth dashboard, web vaults at `/app/`, purchase confirmation at `/buy/success`, and shared-vault sign-in and invitation acceptance at `/share/`.

## Develop and deploy

Install dependencies in both the repository root and `website` (`npm ci` in each).
Run `npm run dev:local` from the root for local purchase testing. It runs local Supabase, the sharing function, Stripe webhook forwarding, and the website together. See [local billing setup](../supabase/README.md#email-based-lifetime-purchases). Development refuses hosted Supabase endpoints to prevent accidental writes to the hosted database. `npm run website:dev` starts only the website and requires the local backend and Stripe listener to be running separately.
Set `VITE_SHARING_ENDPOINT=https://PROJECT_REF.supabase.co/functions/v1/sharing` and a live `VITE_STRIPE_PAYMENT_LINK` in `website/.env.production.local` or the host build environment, then run `npm run website:build` from the root. The repository-root Vercel project packages the marketing function with the built website. A static-only host can serve the default pages. `sharing:build` is a compatibility alias for this same build.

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

## Marketing and growth

The homepage, campaign pages and their social metadata use the content in `src/content/landings.ts`. The comparison pages retain their dated vendor sources. The approved testimonials collection is empty. The folder `public/preview` contains captures from fictional product fixtures.

The three comparison routes and refund page use the same opt-in controls. The sitemap contains public landing pages, comparisons and refund terms. Private vaults, admin reports and payment confirmation stay out of it. [Growth setup, events, reporting and experiments](GROWTH.md)
