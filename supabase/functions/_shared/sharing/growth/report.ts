import type { EventName, Experiment, Metric, Touch } from './model.ts'
export type Row = {
  visitor: string
  name: EventName
  at: number
  page: string
  first: Touch
  last: Touch
  experiment?: string
  version?: number
  variant?: string
  cents?: number | null
  currency?: string | null
}
export type Spend = {
  day: string
  source: string
  campaign: string
  kind: 'actual' | 'estimate'
  cents: number
}
export const dimensions = ['source', 'campaign', 'content', 'page', 'device'] as const
export type Dimension = typeof dimensions[number]
export const week = 7 * 86400000
const stages: EventName[][] = [
  ['landing_page_viewed'],
  ['primary_cta_clicked', 'pricing_cta_clicked'],
  ['signup_started'],
  ['signup_completed'],
  ['activation_completed'],
  ['checkout_started'],
  ['purchase_completed'],
]
export const rate = (a: number, b: number) => b ? a / b : null
const sum = (items: number[]) => items.reduce((a, b) => a + b, 0)
const eventRank = (name: EventName) => stages.findIndex((stage) => stage.includes(name))
function group(rows: Row[]) {
  const map = new Map<string, Row[]>()
  for (const r of [...rows].sort((a, b) => a.at - b.at || eventRank(a.name) - eventRank(b.name))) {
    const list = map.get(r.visitor) ?? []
    list.push(r)
    map.set(r.visitor, list)
  }
  return map
}
const money = (r: Row) => r.currency === 'USD' && r.cents != null ? r.cents / 100 : 0
function measures(rows: Row[]) {
  const unique = (names: EventName[]) =>
    new Set(rows.filter((r) => names.includes(r.name)).map((r) => r.visitor)).size
  const count = (n: EventName) => rows.filter((r) => r.name === n).length
  const revenue = (n: EventName) => sum(rows.filter((r) => r.name === n).map(money))
  const visitors = unique(['landing_page_viewed']),
    registered = unique(['signup_completed']),
    activated = unique(['activation_completed']),
    buyers = unique(['purchase_completed']),
    gross = revenue('purchase_completed')
  const people = group(rows)
  const after = (from: EventName, to: EventName) =>
    [...people.values()].filter((rs) => {
      const a = rs.find((r) => r.name === from)
      return a && rs.some((r) => r.name === to && r.at >= a.at)
    }).length
  return {
    visitors,
    views: count('landing_page_viewed'),
    clicks: unique(stages[1]),
    registered,
    activated,
    buyers,
    purchases: count('purchase_completed'),
    gross,
    refunds: revenue('purchase_refunded'),
    ctr: rate(unique(stages[1]), visitors),
    visitorRegistration: rate(after('landing_page_viewed', 'signup_completed'), visitors),
    registrationActivation: rate(after('signup_completed', 'activation_completed'), registered),
    freePaid: rate(after('signup_completed', 'purchase_completed'), registered),
    visitorPaid: rate(after('landing_page_viewed', 'purchase_completed'), visitors),
    rpv: rate(gross, visitors),
  }
}
export function period(
  rows: Row[],
  from: number,
  to: number,
  dimension: Dimension,
  touch: 'first' | 'last',
  spend: Spend[],
  campaign?: string,
) {
  const inRange = rows.filter((r) => r.at >= from && r.at < to)
  const included = campaign
    ? [...group(inRange).values()].filter((events) => {
      const conversion = events.find((r) => r.name === 'purchase_completed') ?? events[events.length - 1]
      return conversion[touch].campaign === campaign
    }).flat()
    : inRange
  const people = group(included), counts = stages.map(() => 0), cohorts: Row[] = []
  const breakdown = new Map<string, Row[]>(), landing = new Map<string, Row[]>()
  function add(map: Map<string, Row[]>, key: string, events: Row[]) {
    map.set(key, (map.get(key) ?? []).concat(events))
  }
  for (const list of people.values()) {
    const entry = list.find((r) => r.name === 'landing_page_viewed')
    if (!entry) continue
    const events = list.filter((r) => r.at >= entry.at)
    cohorts.push(...events)
    let stage = 0
    for (const e of events) if (stage < stages.length && stages[stage].includes(e.name)) counts[stage++]++
    // Assign each visitor to exactly one segment, using the last touch at conversion
    // (or last observed event for an unconverted visitor) in this reporting period.
    const sale = events.find((r) => r.name === 'purchase_completed'),
      t = (sale ?? events[events.length - 1])[touch]
    add(
      breakdown,
      String(t[dimension] ?? (dimension === 'source' ? t.referrer || 'direct' : '(none)')),
      events,
    )
    add(landing, entry.page, events)
  }
  const expenses = spend.filter((s) =>
    s.day >= new Date(from).toISOString().slice(0, 10) && s.day < new Date(to).toISOString().slice(0, 10)
  )
  const segmentKeys = new Set(breakdown.keys())
  if (dimension === 'source' || dimension === 'campaign') {
    for (const s of expenses) segmentKeys.add(s[dimension])
  }
  const segments = [...segmentKeys].map((label) => {
    const m = measures(breakdown.get(label) ?? [])
    const matching = dimension === 'source' || dimension === 'campaign'
      ? expenses.filter((s) => s[dimension] === label)
      : []
    const actual = matching.filter((s) => s.kind === 'actual'),
      estimated = matching.filter((s) => s.kind === 'estimate')
    const keys = new Set(actual.map((s) => JSON.stringify([s.day, s.source, s.campaign])))
    const cost = matching.length
      ? sum(
        actual.concat(estimated.filter((s) => !keys.has(JSON.stringify([s.day, s.source, s.campaign])))).map(
          (s) => s.cents,
        ),
      ) / 100
      : null
    return {
      label,
      ...m,
      actual: actual.length ? sum(actual.map((s) => s.cents)) / 100 : null,
      estimated: estimated.length ? sum(estimated.map((s) => s.cents)) / 100 : null,
      spend: cost,
      costRegistration: cost === null ? null : rate(cost, m.registered),
      costActivation: cost === null ? null : rate(cost, m.activated),
      cac: cost === null ? null : rate(cost, m.buyers),
      roas: cost === null ? null : rate(m.gross, cost),
    }
  }).sort((a, b) => b.visitors - a.visitors)
  const cohort = measures(cohorts), activity = measures(included)
  const overview = {
    ...cohort,
    registered: activity.registered,
    activated: activity.activated,
    buyers: activity.buyers,
    purchases: activity.purchases,
    gross: activity.gross,
    refunds: activity.refunds,
  }
  return {
    overview,
    funnel: counts.map((visitors, i) => ({
      stage: stages[i][0],
      visitors,
      previous: i ? rate(visitors, counts[i - 1]) : null,
      first: rate(visitors, counts[0]),
      drop: i && counts[i - 1] ? 1 - visitors / counts[i - 1] : null,
    })),
    segments,
    landing: [...landing].map(([label, events]) => ({ label, ...measures(events) })).sort((a, b) =>
      b.visitors - a.visitors
    ),
  }
}
const metricEvent: Record<Exclude<Metric, 'revenue'>, EventName> = {
  registration: 'signup_completed',
  activation: 'activation_completed',
  purchase: 'purchase_completed',
}
function wilson(x: number, n: number, z: number) {
  if (!n) return [0, 1]
  const p = x / n,
    z2 = z * z,
    den = 1 + z2 / n,
    center = (p + z2 / (2 * n)) / den,
    half = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / den
  return [center - half, center + half]
}
export function experimentReport(
  t: Experiment,
  rows: Row[],
  now = Date.now(),
  campaign?: string,
  touch: 'first' | 'last' = 'first',
) {
  const variants = t.variants.filter((v) => v.weight > 0),
    z = variants.length > 2 ? 2.2414 : 1.959964,
    sd = t.primary === 'revenue' ? (t.revenueSd ?? 0) : Math.sqrt(t.baseline * (1 - t.baseline))
  const effect = t.baseline * t.mde
  const required = Math.ceil(
    (z + 0.84162) ** 2 * sd ** 2 * (1 / variants[0].weight + Math.max(
      ...variants.slice(1).map((v) => 1 / v.weight),
    )) * 100 / (effect ** 2),
  )
  const people = group(rows),
    arms = variants.map((v) => {
      const values: number[] = [],
        gross: number[] = [],
        conversions = { registration: 0, activation: 0, purchase: 0 }
      let exposed = 0
      for (const rs of people.values()) {
        const e = rs.find((r) =>
          r.name === 'experiment_exposed' && r.experiment === t.id && Number(r.version) === t.version &&
          r.variant === v.id
        )
        if (!e || (campaign && e[touch].campaign !== campaign)) continue
        exposed++
        if (now < e.at + week) continue
        const outcomes = rs.filter((r) => r.at >= e.at && r.at < e.at + week),
          revenue = sum(outcomes.filter((r) => r.name === 'purchase_completed').map(money))
        gross.push(revenue)
        for (
          const metric of ['registration', 'activation', 'purchase'] as const
        ) if (outcomes.some((r) => r.name === metricEvent[metric])) conversions[metric]++
        values.push(
          t.primary === 'revenue'
            ? revenue
            : Number(outcomes.some((r) => r.name === metricEvent[t.primary as Exclude<Metric, 'revenue'>])),
        )
      }
      const n = values.length,
        avg = rate(sum(values), n),
        variance = n > 1 ? sum(values.map((x) => (x - (avg ?? 0)) ** 2)) / (n - 1) : 0
      return {
        variant: v.id,
        weight: v.weight,
        exposed,
        mature: n,
        ...conversions,
        registrationRate: rate(conversions.registration, n),
        activationRate: rate(conversions.activation, n),
        purchaseRate: rate(conversions.purchase, n),
        rpv: rate(sum(gross), n),
        metric: avg,
        variance,
      }
    })
  const exposures = sum(arms.map((a) => a.exposed)),
    chi = sum(arms.map((a) => {
      const expect = exposures * a.weight / 100
      return expect ? (a.exposed - expect) ** 2 / expect : 0
    }))
  const testable = arms.every((a) => exposures * a.weight / 100 >= 5),
    srm = testable && chi > (arms.length === 2 ? 6.635 : 9.21)
  const control = arms[0],
    results = arms.map((a, i) => {
      const lift = a.metric === null || control.metric === null ? null : a.metric - control.metric
      let interval: number[] | null = null
      if (i && lift !== null && a.mature > 1 && control.mature > 1) {
        if (t.primary === 'revenue') {
          const se = Math.sqrt(a.variance / a.mature + control.variance / control.mature)
          interval = [lift - z * se, lift + z * se]
        } else {
          const l = wilson(a.metric! * a.mature, a.mature, z),
            c = wilson(control.metric! * control.mature, control.mature, z)
          interval = [
            lift - Math.hypot(a.metric! - l[0], c[1] - control.metric!),
            lift + Math.hypot(l[1] - a.metric!, control.metric! - c[0]),
          ]
        }
      }
      return {
        ...a,
        lift: i ? lift : null,
        relative: i && lift !== null ? rate(lift, control.metric ?? 0) : null,
        interval,
      }
    })
  const adequate = arms.every((a) => a.mature >= Math.ceil(required * a.weight / 100))
  const ready = t.start > now - 90 * 86400000 && now >= t.end + week && !t.endedEarly && adequate &&
    testable && !srm
  return { id: t.id, version: t.version, primary: t.primary, required, srm, testable, ready, results }
}
