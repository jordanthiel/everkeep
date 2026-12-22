import { z } from 'zod'
import { body, HttpError, json } from '../http.ts'
import type { SharingEnv } from '../ports.ts'
import { type EventName, publicPages, type Touch } from './model.ts'
import { consent, dayMs, forget, publicExperience, receive } from './store.ts'
import { mutate, registry } from './experiments.ts'
import { dimensions, experimentReport, period, type Row, type Spend } from './report.ts'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) =>
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s)
)
const tag = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
const range = z.object({
  from: day,
  to: day,
  dimension: z.enum(dimensions).default('source'),
  touch: z.enum(['first', 'last']).default('first'),
  campaign: tag.optional(),
}).strict()
type Limiter = (env: SharingEnv, key: string, max: number, ms: number) => Promise<void>
export async function growthRoute(
  env: SharingEnv,
  req: Request,
  path: string,
  user: () => Promise<{ id: string }>,
  limit: Limiter,
) {
  if (!env.GROWTH_ENABLED) throw new HttpError(404, 'Growth reporting is unavailable.')
  const route = path.slice('/api/growth/'.length)
  if (!route.startsWith('admin/')) {
    if (req.method !== 'POST') throw new HttpError(405, 'Use POST.')
    if (
      route !== 'experience' && route !== 'forget' &&
      (req.headers.get('Sec-GPC') === '1' || req.headers.get('DNT') === '1')
    ) throw new HttpError(403, 'Privacy preference active.')
    const input = await body(req, 3072)
    if (route === 'experience') {
      const { page, visitor } = z.object({ page: z.enum(publicPages), visitor: z.string().uuid().optional() })
        .strict().parse(input)
      return json(
        await publicExperience(
          env.DB,
          page,
          req.headers.get('Sec-GPC') === '1' || req.headers.get('DNT') === '1' ? undefined : visitor,
        ),
      )
    }
    if (!['consent', 'events', 'forget'].includes(route)) throw new HttpError(404, 'Not found.')
    await limit(env, 'growth/' + route, route === 'events' ? 18000 : 3000, 60000)
    if (route === 'consent') await env.DB.transaction((db) => consent(db, input))
    if (route === 'events') await receive(env, input)
    if (route === 'forget') {
      const { visitor } = z.object({ visitor: z.string().uuid() }).strict().parse(input)
      await env.DB.transaction((db) => forget(db, visitor))
    }
    return json({ ok: true })
  }
  const who = await user()
  if (
    !new Set((env.GROWTH_ADMIN_IDS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)).has(
      who.id.toLowerCase(),
    )
  ) throw new HttpError(403, 'Growth administrator access required.')
  if (route === 'admin/config' && req.method === 'GET') return json(await registry(env.DB))
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST.')
  const input = await body(req, 24000)
  if (route === 'admin/config') {
    const { revision, change } = z.object({ revision: z.number().int().nonnegative(), change: z.unknown() })
      .strict().parse(input)
    return json(await env.DB.transaction((db) => mutate(db, revision, change)))
  }
  if (route === 'admin/spend') {
    const s = z.object({
      day,
      source: tag,
      campaign: tag,
      kind: z.enum(['estimate', 'actual']),
      cents: z.number().int().nonnegative().max(100000000),
    }).strict().parse(input)
    await env.DB.prepare(
      'INSERT INTO growth_spend(day,source,campaign,kind,cents) VALUES(?,?,?,?,?) ON CONFLICT(day,source,campaign,kind) DO UPDATE SET cents=excluded.cents',
    ).bind(s.day, s.source, s.campaign, s.kind, s.cents).run()
    return json({ ok: true })
  }
  if (route !== 'admin/report') throw new HttpError(404, 'Report unavailable.')
  const filters = range.parse(input),
    from = Date.parse(filters.from),
    to = Date.parse(filters.to) + dayMs,
    now = Date.now(),
    today = Math.floor(now / dayMs) * dayMs
  if (to <= from || from < today - 89 * dayMs || to > today + dayMs) {
    throw new HttpError(400, 'Choose dates within the last 90 UTC days.')
  }
  const prev = from - (to - from)
  const allStates = (await registry(env.DB)).state
  const launched = allStates.tests.filter((t) =>
    t.status !== 'draft' && t.start < now && t.end + 7 * dayMs > today - 90 * dayMs
  )
  const earliest = Math.max(today - 90 * dayMs, Math.min(prev, ...launched.map((t) => t.start)))
  const latest = Math.max(to, ...launched.map((t) => Math.min(now + 1, t.end + 7 * dayMs)))
  type Stored = {
    id: string
    visitor: string
    name: EventName
    at: number
    page: string
    first_touch: string
    touch: string
    experiment?: string
    version?: number
    variant?: string
    cents?: number
    currency?: string
  }
  const rows: Row[] = []
  let cursor = earliest, lastId = ''
  for (;;) {
    const batch = await env.DB.prepare(
      'SELECT e.id,e.visitor,e.name,e.at,e.page,e.experiment,e.version,e.variant,e.cents,e.currency,v.first_touch,e.touch FROM growth_events e JOIN growth_visitors v ON v.id=e.visitor WHERE (e.at>? OR (e.at=? AND e.id>?)) AND e.at<? ORDER BY e.at,e.id LIMIT 4000',
    ).bind(cursor, cursor, lastId, latest).all<Stored>()
    for (const r of batch.results) {
      rows.push({
        visitor: r.visitor,
        name: r.name,
        page: r.page,
        at: Number(r.at),
        experiment: r.experiment,
        version: r.version,
        variant: r.variant,
        cents: r.cents,
        currency: r.currency,
        first: JSON.parse(r.first_touch) as Touch,
        last: JSON.parse(r.touch) as Touch,
      })
    }
    if (batch.results.length < 4000) break
    const tail = batch.results[batch.results.length - 1]
    cursor = Number(tail.at)
    lastId = tail.id
  }
  const spend = (await env.DB.prepare(
    'SELECT day,source,campaign,kind,cents FROM growth_spend WHERE day>=? AND day<=? ORDER BY day DESC',
  ).bind(new Date(prev).toISOString().slice(0, 10), filters.to).all<Spend>()).results.filter((s) =>
    !filters.campaign || s.campaign === filters.campaign
  )
  const counts = (await env.DB.prepare(
    'SELECT reason,SUM(count) AS count FROM growth_quality WHERE day>=? AND day<=? GROUP BY reason',
  ).bind(filters.from, filters.to).all<{ reason: string; count: number }>()).results
  const billing = await env.DB.prepare(
    "SELECT COUNT(*) AS orders, COALESCE(SUM(CASE WHEN b.paid_currency='USD' THEN b.paid_cents ELSE 0 END),0) AS gross_cents, COALESCE(SUM(CASE WHEN e.id IS NULL THEN 1 ELSE 0 END),0) AS unattributed, COALESCE(SUM(CASE WHEN b.paid_cents IS NULL OR b.paid_currency IS NULL OR b.paid_currency<>'USD' THEN 1 ELSE 0 END),0) AS unknown_value FROM billing_orders b LEFT JOIN growth_events e ON e.id='purchase/'||b.session_id WHERE b.paid_at>=? AND b.paid_at<?",
  ).bind(from, to).first<Record<string, number>>()
  const experiments = allStates.tests.map((t) =>
    experimentReport(t, t.status === 'draft' ? [] : rows, now, filters.campaign, filters.touch)
  )
  const inRange = rows.filter((r) => r.at >= from && r.at < to),
    land = inRange.filter((r) => r.name === 'landing_page_viewed')
  return json({
    current: period(rows, from, to, filters.dimension, filters.touch, spend, filters.campaign),
    previous: period(rows, prev, from, filters.dimension, filters.touch, spend, filters.campaign),
    previousTruncated: prev < today - 89 * dayMs,
    spend,
    experiments,
    quality: {
      counts,
      orders: Number(billing?.orders ?? 0),
      gross: Number(billing?.gross_cents ?? 0) / 100,
      unattributed: Number(billing?.unattributed ?? 0),
      unknownValue: Number(billing?.unknown_value ?? 0),
      withoutCampaign: land.filter((r) => !r.last.source && !r.last.campaign && !r.last.referrer).length,
      srm: experiments.filter((x) => x.srm).length,
    },
  })
}
