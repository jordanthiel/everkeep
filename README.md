# Everkeep

Everkeep helps families organize contacts, documents and instructions. Start in a browser with encrypted cloud storage or use the desktop app to keep records and files on your computer.

Everkeep is **not** a will-creation tool and does not provide legal, tax, or financial advice.

New vaults use end-to-end encryption. Save the recovery key during setup. Restore access on a new device by signing in and entering the key or opening the recovery file. A trusted device can export another copy. Losing the key and all trusted devices loses access. Email verification alone cannot recover encrypted data.

For an existing registration, choose **Enable end-to-end encryption** from My vaults or Shared vaults after updating all devices. Verify each recipient again. Older clients cannot open upgraded vaults. See the [encryption rollout and recovery guide](supabase/README.md#end-to-end-encryption).

Web vaults at `/app/` use the sharing service from creation. They require verified email and an internet connection. Download an unencrypted personal ZIP to keep a readable offline copy with attachments. See [web setup and testing](website/README.md).

New desktop vaults require verified email sign-in and an internet connection to create, open, unlock, or restore. Records and attachments remain encrypted in the local file; the device protects the file unlock secret inside the owner’s encrypted envelope. Backups and personal copies retain the same protection. Existing vaults keep their original password or unprotected behavior.

Desktop keeps up to five daily automatic copies per vault file in Everkeep Backups. Moving or restoring a file to a new path starts a separate history. Older copies stay in place. Keep a verified backup on separate storage as well.

Deploy the database migrations and sharing function before releasing either client. For details, see [Supabase setup](supabase/README.md). Local development needs `EVERKEEP_SHARING_URL` pointing to that service to create new vaults.

Lifetime purchases follow the verified email account. Sign in with the checkout email to restore paid features automatically; no license key is required. See [billing setup](supabase/README.md#email-based-lifetime-purchases) for Stripe configuration and migration of older purchases.

## Stack

- Electron
- React + TypeScript
- Vite (`electron-vite`)
- SQLite (`.everkeep` vault files)
- TanStack Query + Zustand
- Tailwind CSS

## Development

```bash
npm install
npm run dev
```

## Quality checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

`npm test` runs the unit tests, rebuilds SQLite for Electron, then checks encrypted vault saves, attachments, password changes, and backup restoration in a real Electron main process. Run `npm run test:electron` for that runtime check alone. It uses temporary test vaults and must not run with `ELECTRON_RUN_AS_NODE` enabled.

## Package

```bash
npm run dist:mac
# Prefer building the Windows installer on Windows (or GitHub Actions):
npm run dist:win
```

Windows installers built on Apple Silicon can look fine but fail after install with
“can’t find Everkeep.exe” because only the uninstaller was packaged. Use a
Windows machine or the `Release Windows` GitHub Action, then confirm
`release/win-unpacked/Everkeep.exe` exists before uploading the `.exe`.

### Release sharing configuration

Set the GitHub Actions **repository variable** `EVERKEEP_SHARING_URL` to the same
public Supabase function URL used by the website's `VITE_SHARING_API_URL`.
Both desktop release workflows embed this URL at build time. They fail if it is
missing, the service lacks file-sharing, owner-vault, or configured email-billing support, the service configuration is unavailable, or the built main-process
bundle does not contain it. This is a public endpoint, never a service-role key.
Changing a Vercel variable does not configure the desktop installers; a new
app build is required. Unconfigured local builds can open legacy vaults but cannot create new owner-protected vaults.

### Trusted macOS releases

macOS downloads must be signed with a **Developer ID Application** certificate
and notarized by Apple. An Apple Development certificate does not qualify for
distribution outside the App Store. This requires Apple Developer Program membership.

Configure these GitHub Actions repository secrets before running `Release macOS`:

- `MAC_CSC_LINK`: the base64-encoded `.p12` export of the Developer ID Application
  certificate **and its private key** from Keychain Access.
- `MAC_CSC_KEY_PASSWORD`: the password protecting that `.p12` export.
- `APPLE_ID`: the Apple account email used for notarization.
- `APPLE_APP_SPECIFIC_PASSWORD`: an app-specific password for that account.
- `APPLE_TEAM_ID`: the developer team ID that owns the certificate.

Keep the certificate, private key, and passwords out of the repository. See
[Apple's Developer ID setup](https://developer.apple.com/developer-id/).

The `Release macOS` workflow runs on `v*` tags or manually and builds Apple Silicon
and Intel DMG/ZIP downloads, including `latest-mac.yml` for updates. It enables
the hardened runtime, signs the app, submits it to Apple, and staples the returned
notarization ticket. Signature, ticket, and Gatekeeper checks must pass before
the app is packaged and uploaded to GitHub Releases.

For local `npm run dist:mac`, provide the same Apple environment variables and
either install the Developer ID Application identity in your keychain or set
`CSC_LINK` and `CSC_KEY_PASSWORD` to the export and its password. Packaging fails
if signing or notarization is unavailable; use `npm run dev` for development.

Existing unsigned downloads are not repaired by this change. Bump the version,
build a signed/notarized release, and publish it with its updater files. Users
whose current copy cannot launch must download the new DMG.

## App updates

Installed copies check [GitHub Releases](https://github.com/jordanthiel/everkeep/releases/latest)
a few seconds after launch, and again once a day. If a newer version is published,
Everkeep shows a banner and a Settings → App updates section. The vault file is
not replaced.

Publishing a release must include electron-builder’s updater files:

- Windows: `latest.yml` plus the NSIS installer (the `Release Windows` workflow uploads these)
- macOS: `latest-mac.yml` plus the `.zip` (the `.dmg` is for first-time installs)

Bump `version` in `package.json` before tagging `v*`.

## Marketing site

The product landing page lives in [`website/`](./website) (React + Vite).

```bash
npm run website:dev
# or
cd website && npm install && npm run dev
```

The landing page automatically reads download URLs and the version from the latest published GitHub release; no per-release Vercel environment changes are needed. See `website/README.md`.

## Architecture

```text
React Renderer
  → Typed Preload API (contextBridge)
  → IPC (Zod-validated)
  → Electron Main
  → VaultService / Repositories
  → SQLite .everkeep vault
```

Sensitive vault contents are never transmitted to a backend. Password encryption lands in Step 4.

## Product analytics (Segment → Mixpanel)

Website funnel events and desktop usage events route through Segment. No direct Mixpanel SDK is installed. Tracking stays disabled when a Segment source write key is absent.

### Activation

1. Create or select a JavaScript website source and a Node.js desktop source in Segment. Copy their **write keys** from Sources → Settings. These are different from a Mixpanel token.
2. Set `VITE_SEGMENT_WRITE_KEY` in the website build environment (or `website/.env.local`). Set `EVERKEEP_SEGMENT_WRITE_KEY` in the desktop build environment (or root `.env.local`) and as a GitHub Actions repository variable for both desktop release workflows. Desktop release tracking is disabled in version 0.4.8. A future release must explicitly set `desktopAnalytics` to `true` in `package.json` and supply the source key to enable it. Rebuild each application after changing its key. Packaged desktop builds ignore runtime overrides. Use separate test sources for local verification. Website development tracking additionally requires `VITE_ANALYTICS_IN_DEV=true`.
3. Connect both sources to a **Mixpanel (Actions)** destination in Segment, using project token `4296202df97d04b162f664f04b1c702a`. Use cloud delivery. Map Track calls to Mixpanel events and Identify calls to user profiles. Ensure event names and properties pass through unchanged and use the Actions destination's Simplified ID Merge mappings for Segment `userId` and `anonymousId`. Do not create a second direct Mixpanel pipeline.
4. Trigger events with a test source: open the landing page, play the demo, click a download, and click Buy Lifetime; open desktop, sign in, create a vault, and save a record. Check the Segment source debugger, then Mixpanel Live View for matching names, properties, and identities. Ingestion is **not verified** until events appear there.

Destination documentation: https://www.twilio.com/docs/segment/connections/destinations/catalog/actions-mixpanel

### Tracking contract

- Website: `website_viewed` once per document load; `demo_started` once per video element; `demo_completed` on video completion; `download_clicked` with platform, architecture and hero/footer placement; `checkout_started` on the purchase link with displayed USD price; `checkout_return_viewed` on the success page. Returning to the success URL does **not** prove payment, so it is never recorded as a purchase. Verified revenue needs Stripe webhook tracking separately.
- Website attribution: only `utm_source`, `utm_medium`, and `utm_campaign` (up to 100 characters each), plus the referrer origin. URLs and referrers exclude query strings and fragments. Events contain `platform=web`. Segment's anonymous browser identity joins the website funnel within that browser.
- Desktop: `app_opened` once per process start; `sign_in_completed` after successful email verification; `vault_created` after successful local creation; `vault_opened` after successful open; `record_saved` after successful entry, person, financial-account, contact or digital-account creation/update. Record events carry only `record_kind` and `operation`. All desktop events carry `platform=desktop`, `os`, and `app_version`. Failed operations and canceled dialogs do not produce success events.
- Desktop identities: a random anonymous ID persists in the app data directory. Verified account UUIDs identify users on sign-in and session restore, without names or email traits. Logout/account switching rotates anonymous identity. No vault IDs, paths, names, field values, passwords, attachment contents or emails are tracked.
- Website anonymous users and signed-in desktop users are not automatically joined across the download/install boundary. No account signup event is invented from repeated email verification. Cross-platform attribution and first-time signup tracking require an explicit account-level bridge/backend event.
- User confirmed no EU/California audience for this Quick Start; no new consent prompt is added. Revisit initialization gating if the audience or consent policy changes.
- Offline/network failures are best effort and never prevent vault operations. Desktop flushes queued events for at most 1.5 seconds on quit; this is not a durable offline queue. Website delivery uses fetch keepalive for navigation events.

Implementation: `website/src/lib/analytics.ts`, `src/main/services/AnalyticsService.ts`, successful desktop IPC handlers, and the desktop sharing session callback. Validate with `npx vitest run tests/analytics.test.ts tests/marketing-analytics.test.ts`, both builds, typecheck and lint. Keep future events explicitly named and minimize their properties.
