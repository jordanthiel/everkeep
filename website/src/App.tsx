import { ReleaseEvidence, Testimonials } from './components/TrustEvidence'
import { pricingFaqs, productPreview } from './content/trust'
import { trackMarketing } from './lib/analytics'
import { BuySuccess } from './components/BuySuccess'
import { DownloadButtons } from './components/DownloadButtons'
import { EverkeepMark } from './components/EverkeepMark'
import { HeroScene } from './components/HeroScene'
import { SiteHeader } from './components/SiteHeader'
import { checkout } from './config/checkout'
import { useDownloads } from './hooks/useDownloads'

const capabilities = [
  {
    title: 'Gather the essentials',
    body: 'People, contacts, identity records, legal documents, finances, insurance, property, healthcare, and more — in one guided vault.'
  },
  {
    title: 'Attach the real files',
    body: 'Attach photos and PDFs from your phone in a web vault, or keep scans with your desktop records. You decide who can access them.'
  },
  {
    title: 'Leave clear instructions',
    body: 'Final wishes, letters, and household details so the people you trust are not left guessing.'
  },
  {
    title: 'Give your family a packet they can open',
    body: 'From the desktop app, prepare a readable packet your family can open in any browser without an account. Choose what your executor or heirs should see, add a personal introduction, preview, and save the HTML file. The saved packet is unencrypted and excludes attachments. Give it only to your intended recipient. Online shared vaults are a separate option with email sign-in.'
  }
]

const vaultTopics = [
  'People & contacts',
  'Identity',
  'Legal & estate',
  'Financial',
  'Insurance',
  'Property',
  'Healthcare',
  'Digital life',
  'Household',
  'Final wishes',
  'Letters',
  'Documents'
]

const LEGAL_DISCLAIMER =
  'Everkeep helps you organize and communicate information. It does not create a will, trust, power of attorney, beneficiary designation, or other legally binding estate-planning document and does not provide legal, tax, or financial advice.'

function isBuySuccessPath(pathname: string): boolean {
  return pathname === '/buy/success' || pathname.endsWith('/buy/success')
}

export default function App() {
  if (typeof window !== 'undefined' && isBuySuccessPath(window.location.pathname)) {
    return <BuySuccess />
  }

  return <LandingPage />
}

function LandingPage() {
  const downloads = useDownloads()
  return (
    <div id="top" className="min-h-screen">
      <SiteHeader />

      <section className="relative min-h-[100svh] overflow-hidden">
        <HeroScene />
        <div className="relative z-10 mx-auto flex min-h-[100svh] max-w-6xl flex-col justify-center px-6 pb-20 pt-28 md:px-8 md:pb-28">
          <div className="max-w-xl">
            <EverkeepMark size="hero" className="animate-fade-up" />
            <h1 className="mt-8 animate-fade-up-delay font-display text-4xl font-medium leading-[1.12] tracking-tight text-charcoal-900 text-balance md:text-5xl lg:text-[3.35rem]">
              Keep what matters, where your family can find it.
            </h1>
            <p className="mt-5 max-w-md animate-fade-up-delay-2 text-lg leading-relaxed text-charcoal-700">
              Organize important documents, contacts and instructions in one place. Give the people you trust access to what they need.
            </p>
            <div className="mt-8 animate-fade-up-delay-2">
              <div className="flex flex-wrap gap-3">
                <a href="/app/" className="inline-flex min-h-12 items-center justify-center rounded-md bg-forest-700 px-6 py-3.5 font-semibold text-ivory-50 hover:bg-forest-800">Start on the web <span className="ml-3" aria-hidden="true">→</span></a>
                <a href="#download" className="inline-flex min-h-12 items-center justify-center rounded-md border border-forest-700/30 bg-ivory-50/80 px-5 py-3 font-medium text-forest-800 hover:bg-ivory-50">Download desktop app</a>
              </div>
              <p className="mt-4 max-w-md text-base leading-relaxed text-charcoal-700">Start free in your browser with encrypted cloud storage, or download Everkeep to keep records and files on your computer.</p>
              <a href="#demo" className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-forest-700 underline decoration-forest-700/30 underline-offset-4 hover:text-forest-600">
                <span aria-hidden="true">▶</span> Watch the 1-minute demo
              </a>

            </div>
          </div>
        </div>
      </section>

      <section id="demo" aria-labelledby="demo-title" className="scroll-mt-8 border-t border-warm-200 bg-ivory-100">
        <div className="mx-auto max-w-6xl px-6 py-20 md:px-8 md:py-24">
          <div className="max-w-2xl">
            <p className="font-display text-sm font-medium tracking-wide text-brass-500">See Everkeep in action · 1 minute</p>
            <h2 id="demo-title" className="mt-3 font-display text-3xl font-medium tracking-tight text-charcoal-900 md:text-4xl">
              Two everyday details. A useful guide for your family.
            </h2>
            <p className="mt-5 text-lg leading-relaxed text-charcoal-700">
              See how to record an electricity bill and a water shutoff, then turn those details into a packet someone you trust can read.
            </p>
          </div>
          <figure className="mt-10">
            <video onPlay={(event) => { if (!event.currentTarget.dataset.analyticsStarted) { event.currentTarget.dataset.analyticsStarted = 'true'; trackMarketing('demo_started') } }} onEnded={() => trackMarketing('demo_completed')} controls playsInline preload="none" poster="/demo/household-poster.jpg" aria-label="Everkeep household walkthrough: adding records and preparing a family packet" aria-describedby="demo-caption" className="aspect-video w-full rounded-lg border border-warm-200 bg-ivory-50 shadow-sm">
              <source src="/demo/household-walkthrough.mp4" type="video/mp4" />
              Your browser does not support embedded video. <a href="/demo/household-walkthrough.mp4">Download the walkthrough</a>.
            </video>
            <figcaption id="demo-caption" className="mt-4 text-sm leading-relaxed text-warm-500">
              Desktop app · 69 seconds · Silent, with on-screen explanations · Fictional household information. Use fullscreen to see the details.
            </figcaption>
          </figure>
          {productPreview && <figure className="mt-8">
            <img src={productPreview.src} alt={productPreview.alt} loading="lazy" className="w-full rounded-lg border border-warm-200" />
            <figcaption className="mt-3 text-sm text-charcoal-700">{productPreview.caption}</figcaption>
          </figure>}
          <details className="mt-6 max-w-2xl text-sm leading-relaxed text-charcoal-700">
            <summary className="cursor-pointer font-medium text-forest-700">Read the walkthrough</summary>
            <ol className="mt-4 list-decimal space-y-3 pl-5">
              <li>Start in Household and add the electricity provider, payment instructions, and where to find the bill.</li>
              <li>Add the water shutoff location and instructions so someone can respond to a leak.</li>
              <li>Prepare a packet for a recipient and select just those two household records.</li>
              <li>Add a personal introduction explaining what needs attention first and where the original documents are kept.</li>
              <li>Preview and save the readable HTML packet, then give the saved copy to your intended recipient. Saving the packet does not send it automatically.</li>
            </ol>
          </details>
          <a href="#download" className="mt-8 inline-flex rounded-md bg-forest-700 px-4 py-2.5 text-sm font-medium text-ivory-50 transition hover:bg-forest-600">Try it with your own household — free</a>
        </div>
      </section>

      <section id="capabilities" className="border-t border-warm-200 bg-ivory-50">
        <div className="mx-auto max-w-6xl px-6 py-20 md:px-8 md:py-28">
          <p className="font-display text-sm font-medium tracking-wide text-brass-500">What you can do</p>
          <h2 className="mt-3 max-w-2xl font-display text-3xl font-medium tracking-tight text-charcoal-900 md:text-4xl">
            Just finished your will? Here is everything outside it.
          </h2>
          <ol className="mt-14 grid gap-10 md:grid-cols-2 md:gap-x-16 md:gap-y-12">
            {capabilities.map((item, index) => (
              <li key={item.title} className="flex gap-5">
                <span className="font-display text-2xl text-brass-500 tabular-nums">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <div>
                  <h3 className="font-display text-xl font-medium text-charcoal-900">{item.title}</h3>
                  <p className="mt-2 max-w-md leading-relaxed text-charcoal-700">{item.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="privacy" className="relative overflow-hidden bg-forest-800 text-ivory-100">
        <div
          className="pointer-events-none absolute inset-0 opacity-30"
          aria-hidden
          style={{
            backgroundImage:
              'radial-gradient(ellipse at 10% 20%, rgba(196,165,116,0.35), transparent 40%), radial-gradient(ellipse at 90% 70%, rgba(92,107,74,0.5), transparent 45%)'
          }}
        />
        <div className="relative mx-auto max-w-6xl px-6 py-20 md:px-8 md:py-28">
          <p className="font-display text-sm font-medium tracking-wide text-brass-400">Privacy and storage</p>
          <h2 className="mt-3 max-w-2xl font-display text-3xl font-medium tracking-tight text-ivory-50 md:text-4xl">
            Choose where your records live.
          </h2>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-ivory-200/90">
            New web vaults encrypt records and attachments on your device before saving them online. On a new phone or computer, sign in with your email and enter your recovery key.
          </p>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-ivory-200/90">
            On desktop, records and attachments stay in an encrypted file on your computer unless you enable hosted access. Everkeep checks your account online when you open or restore the file. Save your recovery key somewhere safe so you can unlock it on a new computer.
          </p>
          <dl className="mt-14 grid gap-8 sm:grid-cols-3">
            {[
              ['Web vault', 'Start in a browser and download a personal ZIP with records and files.'],
              ['Desktop vault', 'Keep local backups and prepare a family packet on Mac or Windows.'],
              ['Family access', 'Choose individual records, review the invitation and change access later.']
            ].map(([term, detail]) => (
              <div key={term}>
                <dt className="font-display text-lg text-brass-400">{term}</dt>
                <dd className="mt-2 text-sm leading-relaxed text-ivory-200/85">{detail}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="border-t border-warm-200 bg-ivory-100">
        <div className="mx-auto max-w-6xl px-6 py-20 md:px-8 md:py-24">
          <p className="font-display text-sm font-medium tracking-wide text-brass-500">Guided sections</p>
          <h2 className="mt-3 max-w-xl font-display text-3xl font-medium tracking-tight text-charcoal-900">
            An emergency binder for the details your family would otherwise have to hunt down.
          </h2>
<p className="mt-5 max-w-xl leading-relaxed text-charcoal-700">Feel prepared instead of quietly worried. Work through one section at a time, so “if something happens to me” comes with clear instructions for the people you trust.</p>
          <ul className="mt-10 flex flex-wrap gap-x-3 gap-y-3">
            {vaultTopics.map((topic) => (
              <li
                key={topic}
                className="border-b border-forest-700/25 pb-0.5 font-medium text-forest-700"
              >
                {topic}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <Testimonials />

      <section id="pricing" className="border-t border-warm-200 bg-ivory-50">
        <div className="mx-auto max-w-6xl px-6 py-20 md:px-8 md:py-28">
          <p className="font-display text-sm font-medium tracking-wide text-brass-500">Pricing</p>
          <h2 className="mt-3 max-w-2xl font-display text-3xl font-medium tracking-tight text-charcoal-900 md:text-4xl">
            Free to try. Lifetime when you are ready.
          </h2>
          <p className="mt-4 max-w-xl text-lg leading-relaxed text-charcoal-700">
            Start with {checkout.freeEntryCap} entries and {checkout.freeAttachmentCap} attachments.
            You can still read and export existing records when you reach a free limit.
          </p>
          <ReleaseEvidence downloads={downloads} />
          <div className="mt-12 grid gap-8 md:grid-cols-2">
            <div className="rounded-lg border border-warm-200 p-6">
              <h3 className="font-display text-xl font-medium text-charcoal-900">Free</h3>
              <p className="mt-2 text-sm leading-relaxed text-charcoal-700">
                Up to {checkout.freeEntryCap} entries, {checkout.freeAttachmentCap} attachments, and
                watermarked desktop HTML reports. Web vaults support files up to 10 MB each and 100 MB total.
              </p>
            </div>
            <div className="rounded-lg border-2 border-forest-700 bg-ivory-100 p-6 shadow-soft">
              <span className="mb-4 inline-block rounded-full bg-forest-700 px-3 py-1 text-xs font-medium text-ivory-50">Recommended</span>
              <h3 className="font-display text-xl font-medium text-charcoal-900">
                Lifetime · ${checkout.lifetimePriceUsd}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-charcoal-700">
                One-time payment for unlimited desktop records and attachments, clean desktop exports, and continued updates. Web storage limits still apply. Use the same email at checkout and in the app—your purchase is restored automatically, with no license key.
              </p>
              <p className="mt-4 text-sm font-medium text-forest-700">$79 once, with no monthly bill. Less than a year of Trustworthy Silver ($120, billed annually). <a href="/vs/trustworthy" className="underline underline-offset-4">Compare the two</a>.</p>
              <a
                href={checkout.paymentLink}
                onClick={() => trackMarketing('checkout_started', { price_usd: checkout.lifetimePriceUsd })}
                className="mt-5 inline-flex rounded-md bg-forest-700 px-3.5 py-2 text-sm font-medium text-ivory-50 transition hover:bg-forest-600"
              >
                Buy Lifetime — ${checkout.lifetimePriceUsd}
              </a>
              <p className="mt-3 text-sm leading-relaxed text-charcoal-700">30-day money-back guarantee — if your family would not use it, <a href="mailto:support@useeverkeep.com" className="underline">email us</a> for a full refund. <a href="/refunds" className="underline">Refund terms</a>.</p>
              <p className="mt-2 text-xs text-charcoal-700">Secure checkout with Stripe.</p>
            </div>
          </div>
          <p className="mt-10 max-w-2xl text-sm leading-relaxed text-warm-500">
            Does my vault lock if I don&apos;t pay? No. Free caps only affect creating new entries,
            attaching more files, and watermark-free exports. Opening, reading, reviewing, and
            backing up remain free. Email-protected vaults still require online verification to unlock.
          </p>
          <div className="mt-8 max-w-2xl space-y-6">
            {pricingFaqs.map(faq => <div key={faq.question}>
              <h3 className="font-display text-lg font-medium">{faq.question}</h3>
              <p className="mt-2 text-sm leading-relaxed text-charcoal-700">{faq.answer}</p>
            </div>)}
          </div>
          <p className="mt-8 max-w-2xl text-sm leading-relaxed text-forest-700">For family access online, select Sharing in your web vault and invite someone. Once they accept, compare safety codes and approve their access. On desktop, use Review &amp; share to prepare a recipient file or a readable offline packet. Keep your owner backup for your own recovery.</p>
          <p className="mt-4 text-sm text-charcoal-700">For personal and household records. No business or team plans.</p>
        </div>
      </section>

      <section id="download" className="border-t border-warm-200 bg-ivory-50">
        <div className="mx-auto max-w-6xl px-6 py-20 md:px-8 md:py-28">
          <div className="max-w-xl">
            <EverkeepMark size="lg" />
            <h2 className="mt-8 font-display text-3xl font-medium tracking-tight text-charcoal-900 md:text-4xl">
              Download Everkeep
            </h2>
            <p className="mt-4 text-lg leading-relaxed text-charcoal-700">
              Keep your records and files on your Mac or Windows PC. New desktop vaults require online email verification to create, unlock and restore. You can use up to {checkout.freeEntryCap} entries for free.
            </p>
            <div className="mt-8">
              <DownloadButtons downloads={downloads} placement="footer" />
            </div>
            <p className="mt-4 text-sm text-warm-500">
              Looking for an older build?{' '}
              <a href={downloads.releases} className="underline decoration-warm-300 underline-offset-4 hover:text-forest-700">
                Browse all releases
              </a>
              .
            </p>
          </div>
        </div>
      </section>

      <footer className="border-t border-warm-200 bg-ivory-100">
        <div className="mx-auto max-w-6xl px-6 py-12 md:px-8">
          <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
            <EverkeepMark size="sm" />
            <p className="max-w-xl text-sm leading-relaxed text-warm-500">{LEGAL_DISCLAIMER}</p>
          </div>
          <nav aria-label="More about Everkeep" className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-forest-700">
            <a className="inline-flex min-h-11 items-center underline" href="/share/">Open a shared vault or recipient file</a>
            <a className="inline-flex min-h-11 items-center underline" href="/vs/trustworthy">Everkeep vs Trustworthy</a>
            <a className="inline-flex min-h-11 items-center underline" href="/vs/local-legacy-vault">Everkeep vs Local Legacy Vault</a>
            <a className="inline-flex min-h-11 items-center underline" href="/vs/nokbox">Nokbox alternative</a>
            <a className="inline-flex min-h-11 items-center underline" href="/refunds">Refund terms</a>
            <a className="inline-flex min-h-11 items-center underline" href={downloads.releases}>Release history</a>
            <a className="inline-flex min-h-11 items-center underline" href="mailto:support@useeverkeep.com">Contact support</a>
          </nav>
          <p className="mt-10 text-sm text-warm-400">© {new Date().getFullYear()} Everkeep</p>
        </div>
      </footer>
    </div>
  )
}
