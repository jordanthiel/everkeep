import { type FormEvent, useEffect, useState } from 'react'
import { SharingTransport } from '../../../src/shared/sharingTransport'
import type { Experiment, Registry } from '../../../supabase/functions/_shared/sharing/growth/model'
import type {
  Dimension,
  experimentReport,
  period,
  Spend,
} from '../../../supabase/functions/_shared/sharing/growth/report'
import { ExperimentEditor } from './ExperimentEditor'
import '../index.css'
import './landing.css'
import './admin.css'

type Config = { revision: number; state: Registry }
type Report = {
  current: ReturnType<typeof period>
  previous: ReturnType<typeof period>
  previousTruncated: boolean
  spend: Spend[]
  experiments: ReturnType<typeof experimentReport>[]
  quality: {
    counts: { reason: string; count: number }[]
    orders: number
    gross: number
    unattributed: number
    unknownValue: number
    withoutCampaign: number
    srm: number
  }
}
const url = (import.meta.env.VITE_SHARING_ENDPOINT || import.meta.env.VITE_SHARING_API_URL || '').replace(
  /\/$/,
  '',
)
const sessionKey = 'everkeep-growth-admin:' + url
function session() {
  try {
    return JSON.parse(sessionStorage.getItem(sessionKey) || 'null')
  } catch {
    return null
  }
}
const auth = new SharingTransport(url, (s) => {
  try {
    if (s) sessionStorage.setItem(sessionKey, JSON.stringify(s))
    else sessionStorage.removeItem(sessionKey)
  } catch { /* In-memory sign in. */ }
}, session())
const send = <T,>(route: string, data?: unknown) =>
  auth.request<T>('/growth/admin/' + route, data === undefined ? 'GET' : 'POST', data)
const clean = (err: unknown) => err instanceof Error ? err.message : 'Request failed.'
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const usd = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const labels: Record<string, string> = {
  visitors: 'Visitors',
  views: 'Landing views',
  registered: 'Registrations',
  activated: 'Activated users',
  buyers: 'Buyers',
  purchases: 'Purchases',
  gross: 'Gross revenue',
  refunds: 'Refunds',
  rpv: 'Revenue / visitor',
  ctr: 'CTA click-through',
  visitorRegistration: 'Visitor → registration',
  registrationActivation: 'Registration → activation',
  freePaid: 'Free → paid',
  visitorPaid: 'Visitor → paid',
  label: 'Segment',
  stage: 'Funnel stage',
  previous: 'From previous',
  first: 'From landing',
  drop: 'Drop-off',
  costRegistration: 'Cost / registration',
  costActivation: 'Cost / activation',
  cac: 'Acquisition cost',
  roas: 'Gross ROAS',
  spend: 'Blended spend',
  actual: 'Actual spend',
  estimated: 'Estimated spend',
  registrationRate: 'Registration rate',
  activationRate: 'Activation rate',
  purchaseRate: 'Purchase rate',
  relative: 'Relative lift',
  lift: 'Absolute lift',
  mature: 'Mature visitors',
  exposed: 'Exposed visitors',
  interval: 'Lift interval',
  withoutCampaign: 'Views without a campaign or referrer',
  unattributed: 'Unattributed verified orders',
  unknownValue: 'Orders without a usable USD value',
  orders: 'Verified Stripe orders',
  srm: 'Experiments with sample ratio mismatch',
}
const dollars = new Set([
  'gross',
  'refunds',
  'rpv',
  'costRegistration',
  'costActivation',
  'cac',
  'spend',
  'actual',
  'estimated',
])
const percents = new Set([
  'ctr',
  'visitorRegistration',
  'registrationActivation',
  'freePaid',
  'visitorPaid',
  'previous',
  'first',
  'drop',
  'registrationRate',
  'activationRate',
  'purchaseRate',
  'relative',
])
function fmt(k: string, v: unknown) {
  if (v === null || v === undefined) return '—'
  if (Array.isArray(v)) return v.map((x) => Number(x).toFixed(3)).join(' to ')
  if (typeof v !== 'number') return String(v).replaceAll('_', ' ')
  if (dollars.has(k)) return usd(v)
  if (percents.has(k)) return (v * 100).toFixed(1) + '%'
  return Number.isInteger(v) ? String(v) : v.toFixed(3)
}
function Grid({ cols, rows, caption }: { cols: string[]; rows: object[]; caption: string }) {
  return (
    <div className='grid-scroll'>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>{cols.map((k) => <th key={k} scope='col'>{labels[k] ?? k}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((o, i) => (
            <tr key={i}>{cols.map((k) => <td key={k}>{fmt(k, (o as Record<string, unknown>)[k])}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>No observations in this selection.</p>}
    </div>
  )
}
function Login({ done }: { done: () => void }) {
  const [email, setEmail] = useState(''),
    [code, setCode] = useState(''),
    [challenge, setChallenge] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    wait(true)
    fail('')
    try {
      if (!challenge) {
        const r = await auth.request<{ challengeId: string }>('/auth/request', 'POST', { email })
        setChallenge(r.challengeId)
      } else {
        await auth.verify(challenge, email, code)
        done()
      }
    } catch (err) {
      fail(clean(err))
    } finally {
      wait(false)
    }
  }
  return (
    <form onSubmit={submit}>
      <h2>Administrator sign-in</h2>
      {challenge
        ? (
          <label>
            Email verification code<input
              autoComplete='one-time-code'
              inputMode='numeric'
              pattern='[0-9]{6}'
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        )
        : (
          <label>
            Account email<input
              type='email'
              autoComplete='email'
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        )}
      <button disabled={busy}>{challenge ? 'Verify code' : 'Send sign-in code'}</button>
      {error && <p role='alert'>{error}</p>}
    </form>
  )
}
const tabs = ['Overview', 'Funnel', 'Acquisition', 'Landing pages', 'Experiments', 'Data quality'] as const
export function Admin() {
  const [signed, sign] = useState(Boolean(auth.session)),
    [config, cfg] = useState<Config>(),
    [report, show] = useState<Report>(),
    [error, fail] = useState(''),
    [notice, notify] = useState(''),
    [busy, wait] = useState(false),
    [tab, select] = useState<typeof tabs[number]>('Overview')
  const [from, start] = useState(iso(Date.now() - 13 * 86400000)),
    [to, end] = useState(iso(Date.now())),
    [dimension, group] = useState<Dimension>('source'),
    [touch, setTouch] = useState<'first' | 'last'>('first'),
    [campaign, setCampaign] = useState('')
  const [edit, setEdit] = useState<Experiment | 'new' | null>(null),
    [tick, refresh] = useState(0),
    [winner, pick] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!signed) return
    let active = true
    fail('')
    wait(true)
    void Promise.all([
      send<Config>('config'),
      send<Report>('report', { from, to, dimension, touch, campaign: campaign.trim() || undefined }),
    ]).then(([c, r]) => {
      if (active) {
        cfg(c)
        show(r)
      }
    }).catch((e) => {
      if (active) {
        if (e.status === 401 || e.status === 403) {
          cfg(undefined)
          show(undefined)
        }
        fail(clean(e))
      }
    }).finally(() => {
      if (active) wait(false)
    })
    return () => {
      active = false
    }
  }, [signed, from, to, dimension, touch, campaign, tick])
  async function change(action: unknown) {
    if (!config) throw new Error('Load configuration first.')
    const c = await send<Config>('config', { revision: config.revision, change: action })
    cfg(c)
    refresh((n) => n + 1)
    notify('Configuration saved.')
  }
  const act = (action: unknown) => void change(action).catch((e) => fail(clean(e)))
  const overview = report?.current.overview
  return (
    <main className='growth-admin'>
      <header>
        <p>Everkeep</p>
        <h1>Growth dashboard</h1>
        {signed && (
          <button
            onClick={async () => {
              try {
                await auth.logout()
              } finally {
                auth.setSession(null)
                cfg(undefined)
                show(undefined)
                sign(false)
              }
            }}
          >
            Sign out
          </button>
        )}
      </header>
      {!signed ? <Login done={() => sign(true)} /> : (
        <>
          <p role='alert'>{error}</p>
          {!config && busy && <p role='status'>Checking administrator access…</p>}
          {config && report && overview && (
            <>
              <nav aria-label='Reports'>
                {tabs.map((x) => (
                  <button
                    key={x}
                    aria-current={tab === x ? 'page' : undefined}
                    onClick={() => select(x)}
                  >
                    {x}
                  </button>
                ))}
              </nav>
              <div className='controls'>
                <label>
                  From (UTC)<input type='date' value={from} onChange={(e) => start(e.target.value)} />
                </label>
                <label>
                  Through (UTC)<input type='date' value={to} onChange={(e) => end(e.target.value)} />
                </label>
                <label>
                  Campaign filter<input
                    placeholder='All campaigns'
                    defaultValue={campaign}
                    onBlur={(e) => setCampaign(e.target.value)}
                  />
                </label>
                <button onClick={() => refresh((n) => n + 1)}>Refresh</button>
              </div>
              <p role='status'>{busy ? 'Loading report…' : notice}</p>
              {tab === 'Overview' && (
                <>
                  <h2>Acquisition overview</h2>
                  <p>
                    Counts and gross USD are consented activity during the selected dates. Conversion rates
                    and revenue per visitor follow browsers that landed in the period through its end.
                  </p>
                  <Grid
                    caption='Selected and previous period'
                    cols={['measure', 'selected', 'prior']}
                    rows={Object.entries(overview).filter(([k]) => !['clicks', 'buyers', 'ctr'].includes(k))
                      .map(([k, v]) => ({
                        measure: labels[k],
                        selected: fmt(k, v),
                        prior: fmt(k, report.previous.overview[k as keyof typeof overview]),
                      }))}
                  />
                  {report.previousTruncated && <p>The prior period extends beyond retained data.</p>}
                </>
              )}
              {tab === 'Funnel' && (
                <>
                  <h2>Ordered visitor funnel</h2>
                  <p>Each browser must complete every earlier stage in order, during the selected dates.</p>
                  <ol className='bars'>
                    {report.current.funnel.map((s) => (
                      <li key={s.stage}>
                        <span>{fmt('', s.stage)}</span>
                        <meter min='0' max='1' value={s.first ?? 0} />
                        <strong>{s.visitors}</strong>
                      </li>
                    ))}
                  </ol>
                  <Grid
                    caption='Conversion and drop-off by stage'
                    cols={['stage', 'visitors', 'previous', 'first', 'drop']}
                    rows={report.current.funnel}
                  />
                </>
              )}
              {tab === 'Acquisition' && (
                <>
                  <h2>Acquisition</h2>
                  <div className='controls'>
                    <label>
                      Group by<select
                        value={dimension}
                        onChange={(e) => group(e.target.value as Dimension)}
                      >
                        {['source', 'campaign', 'content', 'page', 'device'].map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Attribution<select
                        value={touch}
                        onChange={(e) => setTouch(e.target.value as 'first' | 'last')}
                      >
                        <option value='first'>First touch</option>
                        <option value='last'>Last touch</option>
                      </select>
                    </label>
                  </div>
                  <Grid
                    caption='Acquisition by segment'
                    cols={[
                      'label',
                      'visitors',
                      'registered',
                      'activated',
                      'purchases',
                      'visitorRegistration',
                      'visitorPaid',
                      'gross',
                      'rpv',
                      'actual',
                      'estimated',
                      'spend',
                      'costRegistration',
                      'costActivation',
                      'cac',
                      'roas',
                    ]}
                    rows={report.current.segments}
                  />
                  <p>
                    Costs match source or campaign. Actual spend replaces the estimate for the same UTC day,
                    source and campaign.
                  </p>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault()
                      const f = new FormData(e.currentTarget)
                      try {
                        await send('spend', {
                          day: f.get('day'),
                          source: f.get('source'),
                          campaign: f.get('campaign'),
                          kind: f.get('kind'),
                          cents: Math.round(Number(f.get('amount')) * 100),
                        })
                        notify('Spend saved.')
                        refresh((n) => n + 1)
                      } catch (err) {
                        fail(clean(err))
                      }
                    }}
                  >
                    <h3>Enter daily campaign spend</h3>
                    <div className='controls'>
                      <label>
                        Day<input type='date' name='day' defaultValue={to} required />
                      </label>
                      {['source', 'campaign'].map((k) => (
                        <label key={k}>
                          {k}
                          <input required name={k} maxLength={64} />
                        </label>
                      ))}
                      <label>
                        Spend type<select name='kind'>
                          <option>actual</option>
                          <option>estimate</option>
                        </select>
                      </label>
                      <label>
                        USD<input type='number' min='0' step='.01' name='amount' required />
                      </label>
                      <button>Save spend</button>
                    </div>
                  </form>
                  <Grid
                    caption='Spend entries'
                    cols={['day', 'source', 'campaign', 'kind', 'amount']}
                    rows={report.spend.map((s) => ({ ...s, amount: usd(s.cents / 100) }))}
                  />
                </>
              )}
              {tab === 'Landing pages' && (
                <>
                  <h2>Landing pages</h2>
                  <Grid
                    caption='By first landing in the selected period'
                    cols={[
                      'label',
                      'visitors',
                      'ctr',
                      'registered',
                      'activated',
                      'purchases',
                      'gross',
                      'rpv',
                    ]}
                    rows={report.current.landing}
                  />
                </>
              )}
              {tab === 'Experiments' && (
                <>
                  <h2>Experiments</h2>
                  <div className='controls'>
                    <button onClick={() => setEdit('new')}>Create experiment</button>
                    <label>
                      Activation milestone<select
                        value={config.state.activation}
                        onChange={(e) => act({ action: 'activation', milestone: e.target.value })}
                      >
                        <option value='first_record_created'>First saved record</option>
                        <option value='onboarding_completed'>Completed vault setup</option>
                      </select>
                    </label>
                  </div>
                  <p>
                    Results use each experiment’s full retained exposure period and a seven-day conversion
                    window. Date filters above apply to the other reports.
                  </p>
                  {edit && (
                    <ExperimentEditor
                      registry={config.state}
                      key={edit === 'new' ? 'new' : edit.id}
                      initial={edit === 'new' ? undefined : edit}
                      onClose={() => setEdit(null)}
                      onSave={async (t) => {
                        await change({ action: 'save', test: t })
                        setEdit(null)
                      }}
                    />
                  )}
                  {config.state.tests.map((t) => {
                    const a = report.experiments.find((x) => x.id === t.id)!,
                      promoted = config.state.promotions.find((p) => p.experiment === t.id)
                    return (
                      <article key={t.id} className='test'>
                        <h3>{t.name}</h3>
                        <p>{t.status} · Version {t.version} · Primary metric {t.primary}</p>
                        <p>{t.hypothesis}</p>
                        <p>
                          Secondary metrics {t.secondary.join(', ') || 'none'}. Guardrails{' '}
                          {t.guardrails.join(', ')}. Planned baseline{' '}
                          {t.primary === 'revenue' ? usd(t.baseline) : fmt('ctr', t.baseline)}{' '}
                          and minimum relative effect {fmt('relative', t.mde)}.
                        </p>
                        <div className='controls'>
                          <button onClick={() => setEdit(t)}>
                            {t.status === 'draft' ? 'Edit or preview' : 'Preview design'}
                          </button>
                          {['draft', 'paused'].includes(t.status) && (
                            <button onClick={() => act({ action: 'start', id: t.id })}>
                              {t.status === 'paused' ? 'Resume' : 'Start'}
                            </button>
                          )}
                          {t.status === 'running' && (
                            <button onClick={() => act({ action: 'pause', id: t.id })}>Pause</button>
                          )}
                          {['running', 'paused'].includes(t.status) && (
                            <button onClick={() => act({ action: 'end', id: t.id })}>End test</button>
                          )}
                          {t.status === 'completed' && !promoted && (
                            <>
                              <label>
                                Default variant<select
                                  value={winner[t.id] ?? t.variants[0].id}
                                  onChange={(e) => pick({ ...winner, [t.id]: e.target.value })}
                                >
                                  {t.variants.filter((v) => v.weight).map((v) => (
                                    <option key={v.id} value={v.id}>{v.name}</option>
                                  ))}
                                </select>
                              </label>
                              <button
                                onClick={() =>
                                  act({
                                    action: 'promote',
                                    id: t.id,
                                    variant: winner[t.id] ?? t.variants[0].id,
                                  })}
                              >
                                Promote default
                              </button>
                            </>
                          )}
                          {promoted && (
                            <button onClick={() => act({ action: 'rollback', id: t.id })}>
                              Roll back {promoted.variant}
                            </button>
                          )}
                        </div>
                        <details>
                          <summary>Results and sample guidance</summary>
                          <p>
                            {a.ready
                              ? 'Fixed horizon and sample requirements met. Inspect confidence intervals and guardrails.'
                              : 'Preliminary. The fixed horizon, maturity, or sample requirements have not been met.'}
                            {' '}
                            Planned sample {a.required.toLocaleString()} visitors. {a.srm
                              ? 'Sample ratio mismatch detected.'
                              : a.testable
                              ? 'Allocation passes the 1% mismatch check.'
                              : 'Too few exposures for the mismatch check.'}
                          </p>
                          <Grid
                            caption='Seven-day outcomes after first exposure'
                            cols={[
                              'variant',
                              'exposed',
                              'mature',
                              'registration',
                              'registrationRate',
                              'activation',
                              'activationRate',
                              'purchase',
                              'purchaseRate',
                              'rpv',
                              'lift',
                              'relative',
                              'interval',
                            ]}
                            rows={a.results}
                          />
                        </details>
                      </article>
                    )
                  })}
                </>
              )}
              {tab === 'Data quality' && (
                <>
                  <h2>Reconciliation and delivery</h2>
                  <p>
                    Stripe totals include every verified lifetime order recorded during the period, including
                    buyers who declined analytics. A missing campaign can also be a direct visit.
                  </p>
                  <Grid
                    caption='Billing and attribution'
                    cols={['measure', 'value']}
                    rows={Object.entries(report.quality).filter(([k]) => k !== 'counts').map(([k, v]) => ({
                      measure: labels[k] ?? k,
                      value: fmt(k, v),
                    }))}
                  />
                  <Grid
                    caption='Recorded delivery and validation signals'
                    cols={['reason', 'count']}
                    rows={report.quality.counts}
                  />
                  <p>A browser that never reconnects cannot report its failed delivery.</p>
                </>
              )}
            </>
          )}
          {!config && !busy && <button onClick={() => refresh((n) => n + 1)}>Retry access</button>}
        </>
      )}
    </main>
  )
}
