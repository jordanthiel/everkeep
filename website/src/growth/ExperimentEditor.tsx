import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  experience,
  type Experiment,
  initialRegistry,
  type Metric,
  metrics,
  type Page,
  pages,
  type Patch,
  type Registry,
  sections,
  surfaces,
  type Variant,
} from '../../../supabase/functions/_shared/sharing/growth/model'
import { landingFor } from '../content/landings'
import { LandingPage } from './LandingPage'
type Props = {
  registry: Registry
  initial?: Experiment
  onSave: (t: Experiment) => Promise<void>
  onClose: () => void
}
const date = (ms: number) => ms ? new Date(ms).toISOString().slice(0, 10) : ''
const fresh = (): Experiment => ({
  ...initialRegistry().tests[0],
  id: '',
  name: '',
  description: '',
  hypothesis: '',
  start: Date.parse(new Date().toISOString().slice(0, 10)),
  end: Date.parse(new Date().toISOString().slice(0, 10)) + 28 * 86400000,
  variants: [{ id: 'control', name: 'Control', weight: 50, patch: {} }, {
    id: 'a',
    name: 'Treatment A',
    weight: 50,
    patch: {},
  }],
})
export function ExperimentEditor({ registry, initial, onSave, onClose }: Props) {
  const [t, set] = useState<Experiment>(() => structuredClone(initial ?? fresh())),
    [preview, choose] = useState(0),
    [page, setPage] = useState<Page>(t.pages[0]),
    [error, fail] = useState('')
  const update = <K extends keyof Experiment>(k: K, v: Experiment[K]) => set((old) => ({ ...old, [k]: v }))
  function variant(i: number, values: Partial<Variant>) {
    update('variants', t.variants.map((v, n) => n === i ? { ...v, ...values } : v))
  }
  function content(i: number, k: keyof Patch, value: unknown) {
    const patch = { ...t.variants[i].patch }
    if (value === '' || value === undefined) delete patch[k]
    else Object.assign(patch, { [k]: value })
    variant(i, { patch })
  }
  const metricList = (key: 'secondary' | 'guardrails') => (
    <fieldset>
      <legend>{key === 'secondary' ? 'Secondary metrics' : 'Guardrail metrics'}</legend>
      {metrics.map((m) => (
        <label key={m}>
          <input
            type='checkbox'
            checked={t[key].includes(m)}
            onChange={(e) => update(key, e.target.checked ? [...t[key], m] : t[key].filter((x) => x !== m))}
          />
          {m}
        </label>
      ))}
    </fieldset>
  )
  const keyFields = ['headline', 'support', 'primary', 'secondary', 'signup', 'onboarding'] as const
  const fieldNames = {
    headline: 'Headline',
    support: 'Supporting copy',
    primary: 'Primary CTA',
    secondary: 'Secondary CTA',
    signup: 'Signup heading',
    onboarding: 'Onboarding heading',
  }
  const patch = { ...experience(registry, page).patch, ...t.variants[preview]?.patch }
  const [previewBody, setPreviewBody] = useState<HTMLElement | null>(null)
  const [previewShell] = useState(() => {
    const css = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
      (link) => link.outerHTML,
    )
    const devStyles = Array.from(
      document.querySelectorAll('style[data-vite-dev-id]'),
      (style) => style.outerHTML,
    )
    return '<!doctype html><html lang="en"><head><meta charset="utf-8">' + css.join('') + devStyles.join('') +
      '</head><body></body></html>'
  })
  return (
    <section className='editor'>
      <h2>{initial ? 'Edit draft' : 'Create experiment'}</h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          fail('')
          try {
            await onSave(t)
          } catch (err) {
            fail(String((err as Error).message))
          }
        }}
      >
        <fieldset disabled={!!initial && initial.status !== 'draft'}>
          <div className='form-grid'>
            {(['id', 'name', 'description', 'hypothesis', 'group'] as const).map((k) => (
              <label key={k}>
                {k === 'id' ? 'Experiment ID' : k === 'group' ? 'Mutually exclusive group' : k}
                <input
                  required
                  readOnly={k === 'id' && !!initial}
                  pattern={['id', 'group'].includes(k) ? '[a-z0-9][a-z0-9_\\-]*' : undefined}
                  value={t[k]}
                  onChange={(e) => update(k, e.target.value)}
                />
              </label>
            ))}
            <label>
              Exposure surface<select
                value={t.surface}
                onChange={(e) => update('surface', e.target.value as Experiment['surface'])}
              >
                {surfaces.map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
            <label>
              Primary metric<select
                value={t.primary}
                onChange={(e) => update('primary', e.target.value as Metric)}
              >
                {metrics.map((m) => <option key={m}>{m}</option>)}
              </select>
            </label>
            <label>
              Baseline {t.primary === 'revenue' ? 'USD per visitor' : 'rate (0–1)'}
              <input
                type='number'
                step='any'
                min='0.00001'
                required
                value={t.baseline}
                onChange={(e) => update('baseline', +e.target.value)}
              />
            </label>
            <label>
              Minimum relative effect (0.25 = 25%)<input
                type='number'
                step='.01'
                min='.01'
                max='2'
                required
                value={t.mde}
                onChange={(e) => update('mde', +e.target.value)}
              />
            </label>
            {t.primary === 'revenue' && (
              <label>
                Baseline revenue standard deviation (USD)<input
                  type='number'
                  required
                  step='any'
                  min='.01'
                  value={t.revenueSd ?? ''}
                  onChange={(e) => update('revenueSd', +e.target.value)}
                />
              </label>
            )}
            {(['start', 'end'] as const).map((k) => (
              <label key={k}>
                {k} date (UTC, end exclusive)<input
                  type='date'
                  value={date(t[k])}
                  onChange={(e) => update(k, Date.parse(e.target.value) || 0)}
                />
              </label>
            ))}
            {(['source', 'campaign'] as const).map((k) => (
              <label key={k}>
                Eligible {k} (optional)<input
                  value={t[k] ?? ''}
                  onChange={(e) => update(k, e.target.value || undefined)}
                />
              </label>
            ))}
            <label>
              Device<select
                value={t.device ?? ''}
                onChange={(e) => update('device', e.target.value as Experiment['device'] || undefined)}
              >
                <option value=''>All devices</option>
                {['desktop', 'tablet', 'mobile'].map((x) => <option key={x}>{x}</option>)}
              </select>
            </label>
          </div>
          <fieldset>
            <legend>Eligible landing pages</legend>
            {pages.map((p) => (
              <label key={p}>
                <input
                  type='checkbox'
                  checked={t.pages.includes(p)}
                  onChange={(e) =>
                    update('pages', e.target.checked ? [...t.pages, p] : t.pages.filter((x) => x !== p))}
                />
                {p}
              </label>
            ))}
          </fieldset>
          {metricList('secondary')}
          {metricList('guardrails')}
          {t.variants.map((v, i) => (
            <fieldset key={v.id} className='variant-edit'>
              <legend>{v.id}</legend>
              <div className='form-grid'>
                <label>
                  Variant name<input
                    required
                    value={v.name}
                    onChange={(e) => variant(i, { name: e.target.value })}
                  />
                </label>
                <label>
                  Traffic %<input
                    type='number'
                    min='0'
                    max='100'
                    value={v.weight}
                    onChange={(e) => variant(i, { weight: +e.target.value })}
                  />
                </label>
                {keyFields.filter((k) =>
                  t.surface === 'hero'
                    ? ['headline', 'support', 'primary', 'secondary'].includes(k)
                    : t.surface === 'final'
                    ? ['primary', 'secondary'].includes(k)
                    : k === t.surface
                ).map((k) => (
                  <label key={k}>
                    {fieldNames[k]}
                    <input
                      placeholder='Use page default'
                      value={v.patch[k] ?? ''}
                      onChange={(e) => content(i, k, e.target.value)}
                    />
                  </label>
                ))}
                {t.surface === 'hero' && (
                  <>
                    <label>
                      Hero image<select
                        value={v.patch.image ?? ''}
                        onChange={(e) => content(i, 'image', e.target.value)}
                      >
                        <option value=''>Page default</option>
                        {['vault', 'library', 'illustration'].map((x) => <option key={x}>{x}</option>)}
                      </select>
                    </label>
                    <label>
                      Hero pricing<select
                        value={String(v.patch.heroPricing ?? '')}
                        onChange={(e) =>
                          content(
                            i,
                            'heroPricing',
                            e.target.value === '' ? undefined : e.target.value === 'true',
                          )}
                      >
                        <option value=''>Page default</option>
                        <option value='true'>Show near hero</option>
                        <option value='false'>Show in pricing section</option>
                      </select>
                    </label>
                    <label>
                      CTA placement<select
                        value={v.patch.heroCta ?? ''}
                        onChange={(e) => content(i, 'heroCta', e.target.value)}
                      >
                        <option value=''>Page default</option>
                        <option>before-image</option>
                        <option>after-image</option>
                      </select>
                    </label>
                  </>
                )}
                {t.surface === 'demo' && (
                  <label>
                    Demo format<select
                      value={v.patch.demo ?? ''}
                      onChange={(e) => content(i, 'demo', e.target.value)}
                    >
                      <option value=''>Page default</option>
                      <option>tour</option>
                      <option>video</option>
                    </select>
                  </label>
                )}
              </div>
              <details>
                <summary>Section order and length</summary>
                <label>
                  Sections in display order, separated by commas<input
                    defaultValue={v.patch.sections?.join(', ') ?? ''}
                    placeholder={sections.join(', ')}
                    onBlur={(e) =>
                      content(
                        i,
                        'sections',
                        e.target.value.trim() ? e.target.value.split(',').map((x) => x.trim()) : undefined,
                      )}
                  />
                </label>
                <small>
                  Keep privacy, pricing, FAQ and the final CTA. Place the exposure on the first affected
                  section.
                </small>
              </details>
            </fieldset>
          ))}
          {t.variants.length === 2 && (
            <button
              type='button'
              onClick={() =>
                update('variants', [...t.variants, { id: 'b', name: 'Treatment B', weight: 0, patch: {} }])}
            >
              Add third variant
            </button>
          )}
          {error && <p role='alert'>{error}</p>}
          <div className='controls'>
            <button type='submit'>Save draft</button>
          </div>
        </fieldset>
        <button type='button' onClick={onClose}>Close preview</button>
      </form>
      <h3>Variant preview</h3>
      <div className='controls'>
        <label>
          Page<select value={page} onChange={(e) => setPage(e.target.value as Page)}>
            {pages.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label>
          Variant<select value={preview} onChange={(e) => choose(+e.target.value)}>
            {t.variants.map((v, i) => <option key={v.id} value={i}>{v.name}</option>)}
          </select>
        </label>
      </div>
      {['signup', 'onboarding'].includes(t.surface)
        ? (
          <p className='preview-title'>
            {t.surface === 'signup' ? patch.signup ?? 'Open your web vault' : patch.onboarding ?? 'About you'}
          </p>
        )
        : (
          <>
            <iframe
              title='Landing page preview'
              sandbox='allow-same-origin'
              className='preview'
              srcDoc={previewShell}
              onLoad={(e) => setPreviewBody(e.currentTarget.contentDocument?.body ?? null)}
            />
            {previewBody && createPortal(
              <div inert>
                <LandingPage p={landingFor(page, patch)} checkoutUrl='#preview' />
              </div>,
              previewBody,
            )}
          </>
        )}
    </section>
  )
}
