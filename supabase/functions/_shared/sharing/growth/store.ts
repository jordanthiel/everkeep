import { z } from 'zod'
import type { Queryable, SharingEnv } from '../ports.ts'
import { HttpError } from '../http.ts'
import { registry } from './experiments.ts'
import {
  clientEvents,
  type EventName,
  experience,
  type Exposure,
  hasCampaign,
  marketingPage,
  type PublicPage,
  publicPages,
  surfaces,
  validId,
} from './model.ts'
const slug = z.string().max(64).regex(/^[a-z0-9][a-z0-9_-]*$/)
export const touchSchema = z.object({
  page: z.enum(publicPages),
  device: z.enum(['desktop', 'mobile', 'tablet']),
  source: slug.optional(),
  medium: slug.optional(),
  campaign: slug.optional(),
  content: slug.optional(),
  term: slug.optional(),
  referrer: z.string().max(100).regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/).optional(),
  click: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  network: z.enum(['google', 'meta', 'microsoft']).optional(),
}).strict()
const exposureSchema = z.object({
  experiment: slug,
  version: z.number().int().positive(),
  variant: slug,
  surface: z.enum(surfaces),
  element: z.enum([
    'headline',
    'support',
    'primary',
    'secondary',
    'image',
    'heroPricing',
    'heroCta',
    'demo',
    'signup',
    'onboarding',
  ]).optional(),
}).strict()
const eventSchema = z.object({
  v: z.literal(1),
  consent: z.literal(true),
  visitor: z.string().uuid(),
  id: z.string().uuid(),
  name: z.enum(clientEvents),
  at: z.number().int(),
  page: z.enum(publicPages),
  touch: touchSchema.optional(),
  context: touchSchema.optional(),
  exposure: exposureSchema.optional(),
  retries: z.number().int().min(0).max(20).optional(),
  dropped: z.number().int().min(1).max(200).optional(),
}).strict()
type Visitor = { id: string; first_touch: string; last_touch: string }
export const dayMs = 86400000
export async function quality(db: Queryable, reason: string, count = 1) {
  await db.prepare(
    'INSERT INTO growth_quality(day,reason,count) VALUES(?,?,?) ON CONFLICT(day,reason) DO UPDATE SET count=growth_quality.count+excluded.count',
  ).bind(new Date().toISOString().slice(0, 10), reason, count).run()
}
// Conflicting webhook, browser and refund transactions acquire the same row before
// looking for their counterpart. PostgreSQL resolves both delivery orders.
export async function syncLock(db: Queryable, key: string) {
  await db.prepare(
    'INSERT INTO growth_sync(key,touched) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET touched=excluded.touched',
  ).bind(key, Date.now()).run()
}
async function visitorRow(db: Queryable, id: string) {
  return db.prepare('SELECT id,first_touch,last_touch FROM growth_visitors WHERE id=? AND born>?').bind(
    id,
    Date.now() - 90 * dayMs,
  ).first<Visitor>()
}
export async function publicExperience(db: Queryable, page: PublicPage, id?: string) {
  const eligible = marketingPage(page)
  if (!eligible) return { patch: {}, exposures: [] }
  const row = id && validId(id) ? await visitorRow(db, id) : null
  return experience(
    (await registry(db)).state,
    eligible,
    row?.id,
    row ? JSON.parse(row.first_touch) : undefined,
  )
}
export async function consent(db: Queryable, raw: unknown) {
  const { visitor, touch } = z.object({
    v: z.literal(1),
    consent: z.literal(true),
    visitor: z.string().uuid(),
    touch: touchSchema,
  }).strict().parse(raw)
  await syncLock(db, 'consent/' + visitor)
  const encoded = JSON.stringify(touch), now = Date.now()
  await db.prepare(
    'INSERT INTO growth_visitors(id,first_touch,last_touch,touched,seen,born) SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM growth_forget WHERE id=?) ON CONFLICT(id) DO NOTHING',
  ).bind(visitor, encoded, encoded, now, now, now, visitor).run()
}
export async function forget(db: Queryable, id: string) {
  await syncLock(db, 'consent/' + id)
  await db.prepare(
    'INSERT INTO growth_forget(id,at) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at',
  ).bind(id, Date.now()).run()
  await db.prepare('DELETE FROM growth_visitors WHERE id=?').bind(id).run()
}
async function record(
  db: Queryable,
  row: Visitor,
  id: string,
  name: EventName,
  at: number,
  page: PublicPage,
  ex?: Exposure,
  cents?: number | null,
  currency?: string | null,
) {
  const r = await db.prepare(
    'INSERT INTO growth_events(id,visitor,name,at,page,touch,experiment,version,variant,cents,currency) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',
  ).bind(
    id,
    row.id,
    name,
    at,
    page,
    row.last_touch,
    ex?.experiment ?? null,
    ex?.version ?? null,
    ex?.variant ?? null,
    cents ?? null,
    currency ?? null,
  ).run()
  return r.meta.changes === 1
}
export async function receive(env: SharingEnv, raw: unknown) {
  const parsed = eventSchema.safeParse(raw)
  if (!parsed.success) {
    await quality(env.DB, 'unknown_schema')
    throw new HttpError(400, 'Unsupported event schema.')
  }
  const e = parsed.data, now = Date.now()
  if (
    (e.touch && e.touch.page !== e.page) || e.at < now - dayMs || e.at > now + 60000 ||
    Boolean(e.exposure) !== (e.name === 'experiment_exposed') || (e.touch && e.name !== 'landing_page_viewed')
  ) throw new HttpError(400, 'Invalid event context.')
  return env.DB.transaction(async (db) => {
    const row = await visitorRow(db, e.visitor)
    if (!row) throw new HttpError(403, 'Analytics consent required.')
    const existed = await db.prepare('SELECT 1 FROM growth_events WHERE id=?').bind(e.id).first()
    if (existed) {
      await quality(db, 'duplicate')
      return
    }
    if (e.touch && hasCampaign(e.touch)) {
      await db.prepare('UPDATE growth_visitors SET last_touch=?,touched=? WHERE id=? AND touched<=?').bind(
        JSON.stringify(e.touch),
        e.at,
        row.id,
        e.at,
      ).run()
      row.last_touch = JSON.stringify(e.touch)
    }
    if (e.exposure) {
      const test = (await registry(db)).state.tests.find((t) =>
        t.id === e.exposure!.experiment && t.version === e.exposure!.version
      )
      // Accept queued exposures from a run that has since ended, only within its exposure window.
      const eligible = marketingPage(e.page)
      const allowed = eligible && test && test.status !== 'draft' && test.windows?.some((w) =>
        e.at >= w.start && e.at < w.end
      ) &&
        experience(
          { tests: [{ ...test, status: 'running' }], promotions: [], activation: 'first_record_created' },
          eligible,
          row.id,
          JSON.parse(row.first_touch),
          e.at,
        ).exposures[0]
      if (
        !allowed || allowed.variant !== e.exposure.variant || allowed.surface !== e.exposure.surface ||
        allowed.element !== e.exposure.element
      ) {
        await quality(db, 'assignment_conflict')
        return
      }
    }
    const snapshot = e.context ? { ...row, last_touch: JSON.stringify(e.context) } : row
    const inserted = await record(db, snapshot, e.id, e.name, Math.min(now, e.at), e.page, e.exposure)
    if (!inserted) await quality(db, 'duplicate')
    if (e.dropped && inserted) await quality(db, 'expired_client_deliveries', e.dropped)
    if (e.retries && inserted) await quality(db, 'recovered_delivery')
    await db.prepare('UPDATE growth_visitors SET seen=? WHERE id=?').bind(now, row.id).run()
    if (e.name === 'checkout_started') await reconcile(db, e.id)
  })
}
export function consentedId(request: Request) {
  if (request.headers.get('Sec-GPC') === '1' || request.headers.get('DNT') === '1') return
  const id = request.headers.get('X-Everkeep-Growth')
  return validId(id) ? id : undefined
}
export async function signupStarted(env: SharingEnv, req: Request) {
  const id = consentedId(req)
  if (!env.GROWTH_ENABLED || !id) return
  try {
    const row = await visitorRow(env.DB, id)
    if (!row) return
    await record(
      env.DB,
      row,
      'signup-start/' + id,
      'signup_started',
      Date.now(),
      JSON.parse(row.last_touch).page,
    )
  } catch {
    await quality(env.DB, 'milestone_delivery_failed').catch(() => {})
  }
}
type Milestone = 'signup_completed' | 'onboarding_completed' | 'first_record_created'
export async function milestone(env: SharingEnv, req: Request, account: string, name: Milestone | 'signin') {
  const id = consentedId(req)
  if (!env.GROWTH_ENABLED || !id) return
  // The core operation has committed. A measurement outage must not invalidate it.
  try {
    await env.DB.transaction(async (db) => {
      const row = await visitorRow(db, id)
      if (!row) return
      if (name === 'signup_completed' || name === 'signin') {
        await db.prepare(
          'INSERT INTO growth_accounts(account_id,visitor,activation) VALUES(?,?,?) ON CONFLICT(account_id) DO NOTHING',
        ).bind(account, id, (await registry(db)).state.activation).run()
      }
      const link = await db.prepare('SELECT visitor,activation FROM growth_accounts WHERE account_id=?').bind(
        account,
      ).first<{ visitor: string; activation: string }>()
      if (!link || name === 'signin') return
      const canonical = link.visitor === id ? row : await visitorRow(db, link.visitor)
      if (!canonical) return
      const page = JSON.parse(canonical.first_touch).page, at = Date.now()
      await record(db, canonical, name + '/' + account, name, at, page)
      if (name !== 'signup_completed' && link.activation === name) {
        await record(db, canonical, 'activation/' + account, 'activation_completed', at, page)
      }
    })
  } catch {
    await quality(env.DB, 'milestone_delivery_failed').catch(() => {})
  }
}
// Only Stripe-verified lifetime orders with a consented checkout reference enter analytics.
export async function reconcile(db: Queryable, reference: string) {
  await syncLock(db, 'reference/' + reference)
  const sessions = await db.prepare(
    "SELECT v.id,v.first_touch,e.touch AS last_touch,e.at AS opened,e.page,c.session_id,c.completed_at FROM growth_events e JOIN growth_visitors v ON v.id=e.visitor JOIN billing_growth_checkouts c ON c.reference=e.id WHERE e.id=? AND e.name='checkout_started'",
  ).bind(reference).all<
    Visitor & { page: PublicPage; opened: number; session_id: string; completed_at: number }
  >()
  for (const c of sessions.results) {
    const id = 'checkout/' + c.session_id, at = Math.max(Number(c.opened), Number(c.completed_at))
    await record(db, c, id, 'checkout_completed', at, c.page)
    await db.prepare('UPDATE growth_events SET at=? WHERE id=? AND at>?').bind(at, id, at).run()
  }
  const join = await db.prepare(
    "SELECT v.id,v.first_touch,e.touch AS last_touch,e.page,e.at AS opened,b.session_id,b.payment_intent,b.paid_at,b.paid_cents,b.paid_currency FROM growth_events e JOIN growth_visitors v ON v.id=e.visitor JOIN billing_orders b ON b.checkout_reference=e.id WHERE e.name='checkout_started' AND e.id=? AND b.paid_at IS NOT NULL",
  ).bind(reference).all<
    Visitor & {
      page: PublicPage
      opened: number
      session_id: string
      payment_intent: string
      paid_at: number
      paid_cents: number | null
      paid_currency: string | null
    }
  >()
  for (const o of join.results) {
    const at = Math.max(Number(o.opened), Number(o.paid_at))
    await record(
      db,
      o,
      'purchase/' + o.session_id,
      'purchase_completed',
      at,
      o.page,
      undefined,
      o.paid_cents,
      o.paid_currency,
    )
    const refunds = await db.prepare(
      'SELECT cumulative,currency,at FROM billing_refund_totals WHERE payment_intent=? ORDER BY cumulative',
    ).bind(o.payment_intent).all<{ cumulative: number; currency: string; at: number }>()
    let total = 0
    for (const r of refunds.results) {
      const id = 'refund/' + o.session_id + '/' + r.cumulative, delta = r.cumulative - total
      await record(
        db,
        o,
        id,
        'purchase_refunded',
        Math.max(at, Number(r.at)),
        o.page,
        undefined,
        delta,
        r.currency,
      )
      // A smaller cumulative total can arrive later. Recompute deltas on replay.
      await db.prepare('UPDATE growth_events SET cents=? WHERE id=?').bind(delta, id).run()
      total = r.cumulative
    }
  }
}
