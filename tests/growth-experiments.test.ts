import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  type EventName,
  experience,
  type Experiment,
  initialRegistry,
  type Touch,
  variantFor,
} from '../supabase/functions/_shared/sharing/growth/model'
import { updateRegistry } from '../supabase/functions/_shared/sharing/growth/experiments'
import { experimentReport, period, type Row, week } from '../supabase/functions/_shared/sharing/growth/report'
const now = Date.now(),
  touch: Touch = { page: '/family', device: 'mobile', source: 'newsletter', campaign: 'launch' }
const event = (visitor: string, name: EventName, at: number, extra: Partial<Row> = {}): Row => ({
  visitor,
  name,
  at,
  first: touch,
  last: touch,
  page: '/family',
  ...extra,
})
function design(): Experiment {
  return {
    ...initialRegistry().tests[0],
    start: now,
    end: now + week,
    pages: ['/family'],
    source: 'newsletter',
  }
}
describe('growth experiments and reporting', () => {
  it('keeps five drafts, assigns eligible traffic consistently, locks conflicting surfaces, pauses, promotes and rolls back', () => {
    let state = initialRegistry()
    expect(state.tests).toHaveLength(5)
    expect(state.tests.every((t) => t.status === 'draft')).toBe(true)
    const id = randomUUID(), t = design()
    state = updateRegistry(state, { action: 'save', test: t }, now)
    state = updateRegistry(state, { action: 'start', id: t.id }, now)
    const current = experience(state, '/family', id, touch, now + 1)
    expect(current.exposures).toHaveLength(1)
    expect(experience(state, '/family', id, touch, now + 400)).toEqual(current)
    expect(experience(state, '/family', undefined, touch, now + 1).exposures).toHaveLength(0)
    expect(experience(state, '/family', id, { ...touch, source: 'different' }, now + 1).exposures)
      .toHaveLength(0)
    expect(experience(state, '/', id, touch, now + 1).exposures).toHaveLength(0)
    expect(variantFor(t, id).weight).toBeGreaterThan(0)
    const conflicting = {
      ...state.tests[1],
      id: 'overlap',
      group: 'other',
      start: now,
      end: now + week,
      pages: ['/family'],
    }
    state = updateRegistry(state, { action: 'save', test: conflicting }, now)
    expect(() => updateRegistry(state, { action: 'start', id: 'overlap' }, now)).toThrow('overlapping')
    expect(() => updateRegistry(state, { action: 'save', test: t }, now)).toThrow('new experiment ID')
    state = updateRegistry(state, { action: 'pause', id: t.id }, now + 2)
    expect(experience(state, '/family', id, touch, now + 3).exposures).toHaveLength(0)
    state = updateRegistry(state, { action: 'start', id: t.id }, now + 10)
    expect(experience(state, '/family', id, touch, now + 11)).toEqual(current)
    state = updateRegistry(state, { action: 'end', id: t.id }, now + 12)
    expect(state.tests.find((x) => x.id === t.id)?.endedEarly).toBe(true)
    state = updateRegistry(state, { action: 'promote', id: t.id, variant: 'a' }, now + 14)
    expect(experience(state, '/family').patch.headline).toBe(t.variants[1].patch.headline)
    state = updateRegistry(state, { action: 'rollback', id: t.id }, now + 15)
    expect(experience(state, '/family').patch).toEqual({})
    expect(() =>
      updateRegistry(state, {
        action: 'save',
        test: { ...t, id: 'bad', variants: [{ ...t.variants[0], weight: 90 }, t.variants[1]] },
      })
    ).toThrow()
  })
  it('counts ordered visitors once, uses the right spend denominator and separates activity from landing cohorts', () => {
    const from = Date.parse('2026-12-14'),
      to = from + 86400000,
      stages: EventName[] = [
        'landing_page_viewed',
        'primary_cta_clicked',
        'signup_started',
        'signup_completed',
        'activation_completed',
        'checkout_started',
        'purchase_completed',
      ]
    const later: Touch = { ...touch, source: 'partner', campaign: 'second' }
    const rows = stages.map((n, i) =>
      event('one', n, from + i, {
        last: i > 4 ? later : touch,
        ...(n === 'purchase_completed' ? { cents: 7900, currency: 'USD' } : {}),
      })
    ).concat([
      event('two', 'signup_started', from),
      event('two', 'landing_page_viewed', from + 2),
      event('two', 'primary_cta_clicked', from + 3),
      event('one', 'landing_page_viewed', from + 10),
      event('old', 'purchase_refunded', from + 20, { cents: 1245, currency: 'USD' }),
    ])
    const r = period(rows, from, to, 'source', 'first', [{
      day: '2026-12-14',
      source: 'newsletter',
      campaign: 'launch',
      kind: 'actual',
      cents: 1000,
    }])
    expect(r.funnel.map((s) => s.visitors)).toEqual([2, 2, 1, 1, 1, 1, 1])
    expect(r.overview).toMatchObject({
      visitors: 2,
      views: 3,
      registered: 1,
      activated: 1,
      purchases: 1,
      refunds: 12.45,
      visitorRegistration: .5,
      registrationActivation: 1,
      visitorPaid: .5,
      rpv: 39.5,
    })
    expect(r.segments[0]).toMatchObject({ cac: 10, costRegistration: 10, roas: 7.9 })
    const last = period(rows, from, to, 'source', 'last', [])
    expect(last.segments.find((a) => a.label === 'partner')).toMatchObject({ visitors: 1, gross: 79 })
  })
  it('uses seven-day post-exposure outcomes and flags a sample ratio mismatch without picking a winner', () => {
    const t = design(), rows: Row[] = []
    for (let i = 0; i < 100; i++) {
      const who = String(i), variant = i < 88 ? 'control' : 'a'
      rows.push(
        event(who, 'signup_completed', now - 1),
        event(who, 'experiment_exposed', now, { experiment: t.id, version: t.version, variant }),
      )
      if (i % 2 === 0) {
        rows.push(event(who, 'signup_completed', now + 100), event(who, 'activation_completed', now + 101))
      }
      rows.push(event(who, 'purchase_completed', now + week + 1, { currency: 'USD', cents: 7900 }))
    }
    expect(experimentReport(t, rows, now + 1000).results[0].mature).toBe(0)
    const r = experimentReport(t, rows, now + 2 * week)
    expect(r.srm).toBe(true)
    expect(r.ready).toBe(false)
    expect(r.required).toBeGreaterThan(100)
    expect(r.results[0]).toMatchObject({
      exposed: 88,
      mature: 88,
      registration: 44,
      purchase: 0,
      registrationRate: 0.5,
      rpv: 0,
    })
    expect(r.results[1].interval?.[0]).toBeLessThan(0)
    expect(r.results[1].interval?.[1]).toBeGreaterThan(0)
  })
})
