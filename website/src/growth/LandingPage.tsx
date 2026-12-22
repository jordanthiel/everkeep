import { testimonials } from '../content/trust'
import { ConsentPrompt, ConsentSettings } from './Consent'
import { EverkeepMark } from '../components/EverkeepMark'
import { HeroScene } from '../components/HeroScene'
import { Testimonials } from '../components/TrustEvidence'
import { downloads } from '../config/downloads'
import type { Landing } from '../content/landings'
import type { Section } from '../../../supabase/functions/_shared/sharing/growth/model'
const signup = '/app/'
function Preview({ image }: Pick<Landing, 'image'>) {
  if (image === 'illustration') {
    return (
      <div className='product-photo illustration'>
        <HeroScene />
      </div>
    )
  }
  if (image === 'library') {
    return (
      <div className='product-photo phone'>
        <img
          src='/preview/family-library.webp'
          width='390'
          height='816'
          alt='Shared web vault library with fictional family records'
        />
      </div>
    )
  }
  return (
    <div className='product-photo'>
      <picture>
        <source media='(max-width: 540px)' srcSet='/preview/household-small.webp' />
        <img
          src='/preview/household.webp'
          width='1240'
          height='720'
          fetchPriority='high'
          alt='The Morgan household’s fictional vault showing electricity bill instructions and the location of the water shutoff'
        />
      </picture>
    </div>
  )
}
function Actions({ p }: { p: Landing }) {
  const secondary = p.sections.includes(p.secondaryTarget)
    ? p.secondaryTarget
    : p.sections.includes('steps')
    ? 'steps'
    : 'privacy'
  return (
    <div className='action-row' data-element='heroCta'>
      <a className='action' data-element='primary' data-event='primary_cta_clicked' href={p.primaryTarget}>
        {p.primary} <span aria-hidden='true'>→</span>
      </a>
      <a className='quiet' data-element='secondary' data-event='secondary_cta_clicked' href={'#' + secondary}>
        {p.secondary} <span aria-hidden='true'>↓</span>
      </a>
    </div>
  )
}
function Tour({ video }: { video: boolean }) {
  const slides = [
    [
      'family-vault-mobile',
      'Open the family’s shared vault',
      'The person you invite can start with a welcome letter and the records you chose for them.',
    ],
    [
      'family-library',
      'Find the information you need',
      'The library groups the shared contacts, documents and other records in one place.',
    ],
    [
      'family-letter',
      'Read a personal letter',
      'Open a letter alongside the practical information your family can use.',
    ],
  ]
  return (
    <>
      <h2>See what your family opens.</h2>
      {video
        ? (
          <>
            <video
              controls
              playsInline
              preload='none'
              poster='/demo/household-poster.jpg'
              aria-label='Fictional household walkthrough in the desktop app'
            >
              <source src='/demo/household-walkthrough.mp4' type='video/mp4' />
            </video>
            <p>
              Desktop walkthrough with written instructions on each screen. Jamie adds a household bill and
              prepares an offline packet for Alex.
            </p>
          </>
        )
        : (
          <div className='tour'>
            <div>
              <p>Follow a fictional family invitation through the web app.</p>
              <div className='tour-buttons' aria-label='Walkthrough steps'>
                {slides.map((s, i) => (
                  <button key={s[0]} type='button' data-tour-step={i} aria-pressed={i === 0}>{s[1]}</button>
                ))}
              </div>
            </div>
            {slides.map(([src, title, desc], i) => (
              <figure key={src} data-tour-panel={i} hidden={i !== 0}>
                <picture>
                  {i === 0 && <source media='(min-width:780px)' srcSet='/preview/family-vault.webp' />}
                  <img
                    loading='lazy'
                    width='390'
                    height='816'
                    src={'/preview/' + src + '.webp'}
                    alt={title + ' in the example web vault'}
                  />
                </picture>
                <figcaption>{desc}</figcaption>
              </figure>
            ))}
          </div>
        )}
    </>
  )
}
export function LandingPage({ p, checkoutUrl }: { p: Landing; checkoutUrl: string }) {
  const content: Record<Section, React.ReactNode> = {
    reassurance: (
      <>
        <div className='facts'>
          <span>Start free, without a credit card</span>
          <span>End-to-end encrypted new vaults</span>
          <span>You choose who has access</span>
        </div>
        <ConsentPrompt />
      </>
    ),
    problem: (
      <>
        <h2>Someone knows where everything is. Often, it’s just you.</h2>
        <p>
          The policy is in a drawer. The plumber’s number is on your phone. Your partner knows a bill is due,
          but you’re the one who pays it. Write down one detail today that would spare someone a search
          tomorrow.
        </p>
      </>
    ),
    steps: (
      <>
        <h2>Start with one thing only you know.</h2>
        <ol className='steps'>
          <li>
            <h3>Create your vault</h3>
            <p>Verify your email and save your recovery key somewhere safe.</p>
          </li>
          <li>
            <h3>Add one useful detail</h3>
            <p>Try a utility bill, a document location or the person your family should call first.</p>
          </li>
          <li>
            <h3>Choose who can open it</h3>
            <p>Pick their records and send a private invitation when you’re ready.</p>
          </li>
        </ol>
      </>
    ),
    benefits: (
      <>
        <h2>{p.benefit}</h2>
        <div className='benefits'>
          {p.benefits.map(([title, body]) => (
            <article key={title}>
              <h3>{title}</h3>
              <p>{body}</p>
            </article>
          ))}
        </div>
      </>
    ),
    demo: <Tour video={p.demo === 'video'} />,
    privacy: (
      <>
        <h2>Private while you prepare. Accessible to the people you choose.</h2>
        <div className='trust-grid'>
          <div>
            <h3>Encryption starts on your device</h3>
            <p>
              New vaults encrypt records, filenames and files before upload. The service stores encrypted data
              and operational details such as account email and sharing permissions. Earlier vaults use
              server-managed encryption until the owner upgrades.
            </p>
          </div>
          <div>
            <h3>You control the handoff</h3>
            <p>
              Recipients accept a private link with their invited email. Keep your recovery key for new
              devices. Export a readable ZIP while you have access and store it securely. Online access
              depends on Everkeep’s service.
            </p>
          </div>
        </div>
        <a className='quiet' href='#faq'>Read about recovery and backups ↓</a>
      </>
    ),
    proof: <Testimonials />,
    founder: (
      <>
        <p className='overline'>From the founder</p>
        <h2>Meet Jordan Thiel.</h2>
        <p>
          Jordan built Everkeep to help families organize the practical side of a handoff. If you have a
          question about sharing, recovery or what to put in your first record, you can{' '}
          <a href='mailto:support@useeverkeep.com'>write to Everkeep</a>.
        </p>
      </>
    ),
    pricing: (
      <>
        <h2>Start free. Keep building at your own pace.</h2>
        <div className='price-grid'>
          <article>
            <h3>Free</h3>
            <p className='price'>$0</p>
            <p>
              Five entries and five attachments. Read and export existing records at the limit. Free desktop
              HTML reports carry a watermark.
            </p>
            <a className='action' data-event='pricing_cta_clicked' data-free='yes' href={signup}>
              {p.primary}
            </a>
          </article>
          <article>
            <h3>Lifetime</h3>
            <p className='price'>
              $79 <small>once</small>
            </p>
            <p>
              Remove the entry and attachment count caps on web and desktop and export clean reports. Sign in
              with the same email to restore your purchase.
            </p>
            <a className='quiet' data-event='pricing_cta_clicked' data-checkout='yes' href={checkoutUrl}>
              Buy Lifetime for $79 →
            </a>
          </article>
        </div>
        <p className='fine'>
          Both plans have a web upload limit of 10 MB per file and 100 MB per vault. Personal desktop files
          stay on your computer. <a href='/refunds'>30-day refund policy</a>.
        </p>
      </>
    ),
    faq: (
      <>
        <h2>Before you start.</h2>
        <div className='questions'>
          {p.faqs.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </>
    ),
    final: (
      <>
        <h2>Give your family one less thing to search for.</h2>
        <Actions p={p} />
      </>
    ),
  }
  return (
    <div className='landing' data-page={p.page}>
      <a className='skip' href='#main'>Skip to content</a>
      <header className='site-head wrap'>
        <a aria-label='Everkeep home' href='/'>
          <EverkeepMark />
        </a>
        <nav aria-label='Main'>
          <a href='#privacy'>Privacy</a>
          <a href='#pricing'>Pricing</a>
          <a href='/app/'>Sign in</a>
        </nav>
      </header>
      <main id='main'>
        <section className='hero wrap' data-surface='hero'>
          <div className='hero-copy'>
            <p className='overline'>{p.angle}</p>
            <h1 data-element='headline'>{p.headline}</h1>
            <p data-element='support' className='lede'>{p.support}</p>
            {p.heroCta === 'before-image' && <Actions p={p} />}
            <p data-element='heroPricing' className='fine'>
              {p.heroPricing
                ? 'Free to start · $79 lifetime upgrade · No monthly fee'
                : 'No credit card required.'}
            </p>
          </div>
          <figure data-element='image' className='hero-figure'>
            <Preview image={p.image} />
            {p.image !== 'illustration' && (
              <figcaption>
                Inside Everkeep <span aria-hidden='true'>·</span> Fictional household
              </figcaption>
            )}
          </figure>
          {p.heroCta === 'after-image' && <Actions p={p} />}
        </section>
        {p.sections.filter((s) => s !== 'proof' || testimonials.length > 0).map((s) => (
          <section key={s} id={s} data-surface={s} className={'block block-' + s}>
            <div className='wrap'>{content[s]}</div>
          </section>
        ))}
      </main>
      <footer className='wrap foot'>
        <div>
          <EverkeepMark size='sm' />
          <p>
            Everkeep organizes information. It does not create legal documents or provide legal, tax or
            financial advice.
          </p>
        </div>
        <div id='download'>
          <h2>Desktop apps</h2>
          <a data-download='mac' href={downloads.mac}>Mac · Apple silicon</a>
          <a data-download='macIntel' href={downloads.macIntel}>Mac · Intel</a>
          <a data-download='win' href={downloads.win}>Windows</a>
        </div>
        <div>
          <h2>Everkeep</h2>
          <a href='/refunds'>Refund terms</a>
          <a href='mailto:support@useeverkeep.com'>Support</a>
          <a href='/vs/trustworthy'>Compare options</a>
          <a href='#analytics-settings'>Analytics settings</a>
        </div>
        <ConsentSettings />
      </footer>
    </div>
  )
}
