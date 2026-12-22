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

## Analytics

The website uses optional first-party growth analytics in Supabase. The event contract, privacy controls, acquisition dashboard, experiments and Stripe reconciliation are documented in the [growth runbook](website/GROWTH.md).

Desktop usage analytics remain controlled by the release's `desktopAnalytics` flag and `EVERKEEP_SEGMENT_WRITE_KEY`. Version 0.4.8 has desktop tracking disabled. An enabled desktop release uses the existing Segment source and Mixpanel Actions destination. The desktop contract covers process starts, verified sign-in, successful vault create/open and successful record saves. Save events include only the record kind and operation. The app rotates its random identity on logout and flushes for up to 1.5 seconds on quit. See [AnalyticsService.ts](src/main/services/AnalyticsService.ts) and [analytics.test.ts](tests/analytics.test.ts).
