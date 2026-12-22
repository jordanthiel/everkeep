# Everkeep growth operations

The homepage leads into verified email signup at `/app/`. Five campaign pages use the same components and support different positioning, screenshots, FAQs, benefits, section order and metadata. The internal dashboard lives at `/admin/growth`. All five starter experiments are drafts.

## What the product audit changed

The previous hero gave the desktop download and browser signup similar prominence. The working web vault already offered verified signup and the shared record editor, so it now leads acquisition. The original website telemetry recorded clicks and success-page visits without a paid conversion ledger. Billing already had a signed webhook and a trusted Stripe session lookup, which now supply the first-party outcomes.

New and upgraded vaults encrypt on the device. Older vaults use server-managed encryption until upgraded. Both cloud access and opening newer access-controlled desktop vaults depend on online services. The pricing and FAQ explain offline exports, recovery-key loss, free count caps, the 10 MB upload ceiling and the 100 MB web vault limit. The site uses real fictional-product captures and the verified founder name. Approved testimonials can be added to the empty collection later.

## Environment and access

1. Use a staging website, Supabase project and Stripe **test** environment for the first hosted run. Keep the existing sharing function, verified email flow, Stripe lifetime price, Payment Link and signed webhook.
2. Apply the migrations in order, including `20261222062415_billing_pixel_purchases.sql` for the existing checkout reference and `20261222082822_growth.sql` for growth reporting. The following two migrations enable Supabase Cron and schedule 90-day retention at 04:17 UTC each day. The growth tables have row-level security and explicit revocations for public, anonymous and authenticated database roles.
3. The deployed sharing function enables growth reporting after the migrations are installed. Set `GROWTH_ENABLED=false` to pause it. Set `GROWTH_ADMIN_IDS` to comma-separated Supabase Auth account UUIDs for the chosen administrators. Accounts sign in using an email code. The function verifies the access token with Supabase and checks its immutable user ID on **every** report, spend and configuration request. An empty allowlist grants nobody access. Keep these settings out of the website build.
4. Supply the existing public website sharing endpoint and Stripe link to the Vite build. The repository-root Vercel project packages `api/landing.js` and the self-contained Node renderer generated in `website/.server/landing.cjs`. On Vercel, the six public acquisition paths reach the HTML renderer. It reads the current configuration with a 650 ms deadline, sends personalized HTML with private/no-store caching, and serves the reviewed design on a configuration failure. A separate static copy at `/growth-fallback/` covers a missing function template. Static-only hosting supports the default pages. Run the host handler to test personalization.
5. Open the dashboard with an allowlisted test account. Confirm a second account receives HTTP 403 for both reads and writes. Access to the static sign-in screen is public. It contains no report data. Dashboard access requires an explicitly provisioned administrator.

## Collection and consent

Analytics default to off. The reassurance section and footer expose the opt-in and deletion controls. GPC and Do Not Track override opt-in. The signup screen links back to these settings. Visitors can continue to use the website, vault and checkout with measurement off.

An opt-in creates a random browser UUID and 90-day same-site cookie. Browser storage keeps first and last acquisition touches, the initial landing, the latest entry page and pending event envelopes. A touch contains only an allowlisted public page, device category, optional UTM source, medium, campaign, content and term, and a referring hostname. Use public campaign slugs made of letters, digits, hyphens or underscores. Keep customer information out of campaign labels. An eligible gclid, fbclid or msclkid becomes a digest and network label on the device. The raw click token is discarded. Direct returns preserve an earlier campaign. The first touch is fixed for experiment targeting.

The owned Supabase function receives versioned event IDs, event names, times, public page labels, attribution and eligible exposure IDs. Product requests send the opt-in UUID to the same backend only on the operations that can establish a milestone. All registration and payment verification remains within the existing auth and billing flows. The marketing SDK for Segment has been removed. The first-party system sends no product events to an advertising network.

The analytics interface has no field for form input, a vault or attachment name, a file path, a document, a recovery key, an email, a full URL, a user agent or a Stripe checkout URL. The server validates payloads with strict schemas. It stores an internal account-to-visitor association after verified sign-in. Reports return aggregates. Anonymous attribution across devices is limited. A checkout on a second browser belongs to that browser's consented journey. Recipients opening private invitations and desktop app sessions do not enter the web acquisition funnel.

Stripe receives the normal checkout data and, for measured checkouts, a fresh random `client_reference_id`. The growth transport receives an event with the same random reference. Stripe's session and payment IDs stay in the backend. The public GitHub Release API supplies desktop installer links when the download section enters view. That request omits credentials and the referrer. Web fonts, demo images and video are served from the website.

Events expire after 90 days. Browser event retries expire after 24 hours. A daily database job removes expired visitors, their associated events and account links, expired quality counts, and old synchronization markers. Withdrawing deletes this browser's analytics server-side and clears the local queue and cookie. An offline deletion retries on the next visit. A short-lived opaque tombstone prevents a stale tab from recreating the deleted visitor. Billing orders and refund amounts follow the separate financial record lifecycle. Asset access, authentication, payment operations and infrastructure logs have their own purposes and retention settings.

## Event contract

All client events use schema version 1, affirmative consent, a visitor UUID, a random event UUID, an event name, capture time and public page. Optional attribution and experiment fields use an allowlist. Client retries reuse the same event ID. Server milestones have stable deduplication keys scoped to the account or Stripe transaction. The API rejects client-submitted registration, activation, payment and refund confirmations.

| Event | Trigger |
| --- | --- |
| `landing_page_viewed` | A consented public landing, comparison or refund document loads. Each new document is one view. |
| `primary_cta_clicked` | A visitor follows the main free-vault action. |
| `secondary_cta_clicked` | A visitor follows the quieter action to the walkthrough or its configured section. |
| `demo_started` | First walkthrough interaction or video playback in the document. |
| `demo_completed` | The visitor opens all three walkthrough steps or reaches the video's end. |
| `pricing_viewed` | The pricing section first enters a visible viewport. |
| `pricing_cta_clicked` | A free or lifetime CTA in the pricing section is followed. |
| `faq_expanded` | A native FAQ disclosure opens. Its text is excluded. |
| `signup_started` | The auth service accepts a code request for a previously unregistered email. The auth handler checks eligibility. The analytics writer receives no email. |
| `signup_completed` | Successful code verification inserts the account for the first time. A returning sign-in produces no new registration. |
| `onboarding_started` | The verified user opens web vault creation. |
| `onboarding_completed` | The server commits the first observed web vault creation for the account. |
| `first_record_created` | A successful owner save adds a record after setup. Starter contacts, edits and failed saves are excluded. The modern server checks the change in encrypted record count. Legacy handlers use their existing successful save boundary. |
| `activation_completed` | Once per linked account on its configured milestone. The initial definition is the first manually saved record. New associations capture the definition in force at that time. |
| `upgrade_viewed` | The lifetime upgrade panel enters a visible web vault settings viewport. |
| `checkout_started` | Handoff to the existing Stripe Payment Link. A blocked in-app popup produces no event. |
| `checkout_completed` | A signed webhook and retrieved Stripe session confirm completion of checkout for the configured lifetime item. Asynchronous payment may still be pending. |
| `purchase_completed` | Stripe confirms a complete, paid lifetime session for the expected price, quantity, mode and environment. Use Stripe's actual amount and currency. Reloading the success page produces no revenue. |
| `purchase_refunded` | Signed charge refund notifications for a matched order. Reconciliation converts cumulative refunded amounts into distinct deltas, including partial and out-of-order refunds. Disputes are handled by entitlement rules separately. |
| `experiment_exposed` | The assigned element or section intersects a visible viewport. The service rechecks audience, variant, version, surface and the open enrollment window. Each browser contributes once per experiment version. |

Checkout reconciliation works when the browser reference arrives after Stripe and when refunds arrive before payment confirmation. Signed billing records can still exist without an attributable browser, including purchases made with analytics off. Such purchases appear in the aggregate Stripe reconciliation. Event delivery is best effort on the device. Successfully retried events, expired pending deliveries and server milestone delivery failures increment aggregate quality counters. Expired client deliveries are reported with the next successful event. A device that never reconnects cannot report its loss.

## Reading the dashboard

- **Overview** uses UTC dates and compares the preceding equal-length period. Counts and financial totals reflect consented activity during the period. Conversion ratios and revenue per visitor use the cohort of browsers that landed during the period and their outcomes from entry through period end. The previous period can extend beyond retention. A dash means the denominator or value is unavailable.
- **Funnel** counts a consenting browser once at each successive stage. A browser must land, click a primary or pricing CTA, start signup, register, activate, start checkout and pay in order. Visitors who buy directly still appear in monetary totals. A browser is the measurement unit, including after email verification. Cleared storage or another device can create another unit.
- **Acquisition** groups by source, campaign, content, landing page or device. First touch uses the original acquisition. Last touch uses the last acquisition carried by the first purchase in the period or the last observed event for a nonbuyer. Every visitor gets one segment per breakdown. The campaign filter uses the selected attribution model.
- **Spend** accepts daily USD amounts keyed by source and campaign. Entering the same day, source, campaign and type replaces that row. Actual and estimated spend appear separately. Blended spend uses actual when both exist. Cost per signup, cost per activation and CAC divide eligible spend by registrations, activations and distinct buyers. Gross ROAS divides attributed gross revenue by spend. Cost metrics appear at source or campaign level.
- **Landing pages** compare the first landing in the selected period with CTA click-through, registrations, activations, purchases, gross revenue and revenue per visitor.
- **Data quality** compares the verified billing order count and gross USD against attributed orders. It shows missing campaign/referrer, duplicate or rejected events, recovered deliveries, milestone delivery failures, assignment conflicts, unknown monetary values and sample ratio mismatches. These operational billing figures cover all orders during the date range. USD totals exclude unknown or non-USD amounts and the quality counter identifies them. Historical orders recorded before growth reporting have no verified amount in this ledger.

## Running an experiment

1. In **Experiments**, open a draft or create one. Write the hypothesis and choose target pages, acquisition source/campaign/device, exposure surface and mutually exclusive group. Configure the primary, secondary and guardrail metrics, baseline and relative minimum detectable effect. For revenue, supply expected gross USD per visitor and its standard deviation. Seeded numerical baselines are planning assumptions. Replace them with your measured baseline before launch.
2. Edit variant copy, select approved product imagery or illustration, move the CTA, change the tour format, or adjust the section order and length. Signup and onboarding each support an allowlisted heading treatment. Preview each variant on its intended page. New arbitrary application workflows and new assets still need implementation or asset review. Published copy and image selection from the gallery can change without a deployment.
3. Set UTC start and end dates, then save. Specify two or three variants whose traffic totals 100%. The third headline starts at zero weight so low traffic enters a two-arm test. Choose a duration that can reach the sample estimate within retention. Press **Start** explicitly. Overlapping groups, affected elements or section-order changes are rejected for audiences that can overlap. Pause stops new exposures. Resuming preserves visitor assignments. A launched design is immutable. Use a new experiment ID to test a revised design.
4. Check exposure counts, eligibility, sample ratio and delivery. Each consented browser receives a deterministic weighted assignment keyed by its random browser ID, experiment ID and version. Reloading preserves it. Assignment alone adds no observation. Enrollment stops at the end date, and **End test** closes the run. Ending early marks results preliminary.
5. Evaluate a fixed horizon with a seven-day follow-up for every exposed browser. Outcomes before exposure and after that visitor's window are excluded. Registration, activation and buyer rates count people once. Revenue adds actual gross USD for qualifying purchases. Each arm shows exposed and mature visitors, outcome counts and rates, RPV, absolute lift, relative lift, and a confidence interval for the difference in the primary metric. A campaign filter selects people at exposure and retains their subsequent outcomes.
6. Planning uses a two-sided 5% error rate and 80% power with the configured allocation and baseline variance. Binary lift uses a Wilson/Newcombe interval. Revenue lift uses a difference of means with per-visitor sample variances and a normal approximation. Two active treatments use a Bonferroni adjustment for the two control comparisons. Pearson's sample ratio check flags an allocation mismatch at 1% once each expected arm has at least five visitors. Preliminary intervals can be inspected, but repeated peeking does not justify ending early. Treat a numerical lift cautiously when the interval includes zero, the metric is sparse or the sample ratio fails.
7. Review guardrails and interval width before making a decision. Everkeep never automatically picks a winner. After ending a test, an administrator can **Promote default** for its target pages. That makes the selected patch the new default, including for visitors with analytics off. **Roll back** removes that promotion and restores the previous applicable content on the next page request. Preview and promotion use the same typed content fields. Configuration writes use a revision check to protect simultaneous edits.

The starting drafts cover hero value proposition, CTA wording, product imagery, early pricing and emergency-binder versus estate-companion positioning. Revenue per visitor is primary for pricing visibility. The other four prioritize completed registration.

## Verification and review

The production website check waits for the published Git commit, then verifies all six public landing pages, the vault, sharing, payment confirmation, the dashboard login page and its anonymous API access restriction. It creates no account, event or charge.

Run the repository typecheck, lint and Vitest suite, the website production build, and `npm --prefix website run test:growth`. The last command checks all six rendered pages, navigation anchors, checkout links, local assets, SSR assignment, privacy headers, fallback behavior and the compressed initial transfer. Functional tests exercise verified signup, successful owner saves, consent/withdrawal, private payload rejection, signed Stripe events using a simulated Stripe API, refunds, ordered funnels, spend, access denial, fixed-horizon reporting and rollback.

The previous homepage's initial HTML, CSS and JavaScript totaled 93,381 bytes gzipped. The redesigned build measured about 22 KB with the same scope. Images, fonts, video, transfer headers and server latency are separate. The mobile hero image is approximately 17 KB. The interactive tour uses actual fictional web vault screenshots. Its optional video downloads only on playback.

Before production review, exercise anonymous and admin sign-in on a hosted test environment, use a real Stripe sandbox checkout, verify the Supabase Cron entry, and check the Android/iOS in-app browser and desktop layouts, keyboard navigation and contrast. Real-device accessibility, Stripe sandbox reconciliation and field LCP, INP and CLS require separate measurement. Production targets are LCP ≤2.5 s, INP ≤200 ms and CLS ≤0.1 at the 75th percentile. Neither the transfer budget nor static markup checks establish WCAG conformance or field performance.

## Files for review

| Area | Files |
| --- | --- |
| Homepage, campaigns and assets | `website/src/App.tsx`, `website/src/main.tsx`, `website/src/content/{landings,trust}.ts`, `website/src/components/{BuySuccess,TrustEvidence}.tsx`, `website/src/growth/{LandingPage,Consent,document}.tsx`, `website/src/growth/landing.css`, `website/public/preview/{household,household-small,family-vault,family-vault-mobile,family-library,family-letter}.webp` |
| Rendering, routing and dependencies | `api/landing.js`, `website/server/landing.ts`, `vercel.json`, `.vercelignore`, `website/index.html`, `website/vite.config.ts`, `website/scripts/build-marketing.mjs`, `website/public/_redirects`, `website/package.json`, `website/package-lock.json` |
| Consented client and product hooks | `website/src/growth/{client.ts,FlowTitle.tsx}`, `website/src/lib/checkoutTracking.ts`, `website/src/vault/{main,VaultHome,PlanApp}.tsx`, `src/shared/sharingTransport.ts`, `src/renderer/pages/CreateVaultPage.tsx` |
| Backend and storage | `supabase/functions/_shared/sharing/growth/{model,store,routes,report,experiments}.ts`, `supabase/functions/_shared/sharing/{ports,handler,encryptedApi,billing}.ts`, `supabase/functions/sharing/index.ts`, `supabase/migrations/20261222082822_growth.sql` |
| Admin UI | `website/admin/growth/index.html`, `website/src/growth/{Admin,ExperimentEditor,adminMain}.tsx`, `website/src/growth/admin.css` |
| Retired website-only components | `website/src/lib/analytics.ts`, `website/src/components/{SiteHeader,DownloadButtons}.tsx`, `website/src/hooks/useDownloads.ts` |
| Tests and documentation | `tests/{marketing-analytics,growth-experiments,billing,sharing}.test.ts`, `website/scripts/test-growth.mjs`, `README.md`, `supabase/README.md`, `website/README.md`, `website/GROWTH.md` |
