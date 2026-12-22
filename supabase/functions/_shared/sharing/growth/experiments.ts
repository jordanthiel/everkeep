import { z } from 'zod'
import { HttpError } from '../http.ts'
import type { Queryable } from '../ports.ts'
import {
  type Experiment,
  initialRegistry,
  metrics,
  pages,
  type Patch,
  type Registry,
  sections,
  surfaces,
} from './model.ts'

const slug = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
const copy = z.string().trim().min(1).max(450)
const patch = z.object({
  headline: copy,
  support: copy,
  primary: copy.max(64),
  secondary: copy.max(64),
  image: z.enum(['vault', 'library', 'illustration']),
  heroPricing: z.boolean(),
  heroCta: z.enum(['before-image', 'after-image']),
  demo: z.enum(['tour', 'video']),
  sections: z.array(z.enum(sections)).min(1).max(sections.length).refine((a) =>
    new Set(a).size === a.length &&
    ['pricing', 'privacy', 'faq', 'final'].every((k) => a.some((s) => s === k))
  ),
  signup: copy.max(120),
  onboarding: copy.max(120),
}).partial().strict()
const spec = z.object({
  id: slug,
  version: z.number().int().positive(),
  name: copy.max(100),
  description: copy,
  hypothesis: copy,
  surface: z.enum(surfaces),
  group: slug,
  pages: z.array(z.enum(pages)).min(1).max(pages.length),
  source: slug.optional(),
  campaign: slug.optional(),
  device: z.enum(['mobile', 'tablet', 'desktop']).optional(),
  primary: z.enum(metrics),
  secondary: z.array(z.enum(metrics)).max(4),
  guardrails: z.array(z.enum(metrics)).min(1).max(4),
  baseline: z.number().positive(),
  mde: z.number().positive().max(2),
  revenueSd: z.number().positive().optional(),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  windows: z.array(z.object({ start: z.number(), end: z.number() })).optional(),
  endedEarly: z.boolean().optional(),
  status: z.enum(['draft', 'running', 'paused', 'completed']),
  variants: z.array(
    z.object({ id: slug, name: copy.max(70), weight: z.number().int().min(0).max(100), patch }).strict(),
  ).min(2).max(3),
}).strict().refine(
  (t) =>
    new Set(t.variants.map((v) => v.id)).size === t.variants.length && t.variants.reduce((n, v) =>
        n + v.weight, 0) === 100 &&
    t.variants.filter((v) => v.weight > 0).length >= 2 &&
    (t.primary === 'revenue' ? !!t.revenueSd : t.baseline * (1 + t.mde) < 1),
  'Check variant IDs, allocation, baseline and minimum effect.',
)
const fields: Record<keyof Patch, string[]> = {
  headline: ['hero'],
  support: ['hero'],
  primary: ['hero', 'final'],
  secondary: ['hero', 'final'],
  image: ['hero'],
  heroPricing: ['hero'],
  heroCta: ['hero'],
  sections: [...surfaces],
  demo: ['demo'],
  signup: ['signup'],
  onboarding: ['onboarding'],
}
const keys = (t: Experiment) => new Set(t.variants.flatMap((v) => Object.keys(v.patch)))
export const changeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), test: spec }),
  z.object({ action: z.literal('start'), id: slug }),
  z.object({ action: z.literal('pause'), id: slug }),
  z.object({ action: z.literal('end'), id: slug }),
  z.object({ action: z.literal('promote'), id: slug, variant: slug }),
  z.object({ action: z.literal('rollback'), id: slug }),
  z.object({
    action: z.literal('activation'),
    milestone: z.enum(['first_record_created', 'onboarding_completed']),
  }),
])
export function updateRegistry(input: Registry, raw: unknown, now = Date.now()): Registry {
  const state: Registry = structuredClone(input), change = changeSchema.parse(raw)
  const fail = (message: string): never => {
    throw new HttpError(409, message)
  }
  if (change.action === 'activation') {
    state.activation = change.milestone
    return state
  }
  if (change.action === 'save') {
    const test: Experiment = change.test
    if (![...keys(test)].every((k) => fields[k as keyof Patch].includes(test.surface))) {
      fail('Choose one exposure surface for the configured changes.')
    }
    const prior = state.tests.find((t) => t.id === test.id)
    if (prior && prior.status !== 'draft') fail('Create a new experiment ID to change a launched design.')
    delete test.windows
    delete test.endedEarly
    test.status = 'draft'
    test.version = prior ? prior.version + 1 : 1
    state.tests = state.tests.filter((t) => t.id !== test.id).concat(test)
    return state
  }
  const t = state.tests.find((test) => test.id === change.id)
  if (!t) throw new HttpError(404, 'Experiment unavailable.')
  if (change.action === 'start') {
    if (
      !['draft', 'paused'].includes(t.status) || !t.start ||
      t.end <= Math.max(now, t.start)
    ) fail('Set a future end and a start before running.')
    for (const other of state.tests) {
      if (
        other.id === t.id || !['running', 'paused'].includes(other.status) ||
        other.end <= Math.max(now, t.start) || other.start >= t.end || !t.pages.some((p) =>
          other.pages.includes(p)
        )
      ) continue
      if (
        (other.source && t.source && other.source !== t.source) ||
        (other.campaign && t.campaign && other.campaign !== t.campaign) ||
        (other.device && t.device && other.device !== t.device)
      ) continue
      if (
        t.group === other.group || t.surface === other.surface || [...keys(t)].some((k) =>
          keys(other).has(k)
        ) || keys(t).has('sections') || keys(other).has('sections')
      ) fail('An overlapping experiment reserves this group or element.')
    }
    if (t.status === 'draft') t.start = Math.max(now, t.start)
    t.windows = [...(t.windows ?? []), { start: Math.max(now, t.start), end: t.end }]
    t.status = 'running'
  } else if (change.action === 'pause') {
    if (t.status !== 'running') fail('Only running tests can be paused.')
    if (t.windows?.length) t.windows[t.windows.length - 1].end = Math.min(now, t.end)
    t.status = 'paused'
  } else if (change.action === 'end') {
    if (!['running', 'paused'].includes(t.status)) fail('Start the experiment first.')
    if (t.windows?.length) {
      t.windows[t.windows.length - 1].end = Math.min(t.windows[t.windows.length - 1].end, now)
    }
    t.endedEarly = now < t.end
    t.status = 'completed'
    t.end = Math.min(now, t.end)
  } else if (change.action === 'promote') {
    const v = t.variants.find((v) => v.id === change.variant && v.weight > 0)
    if (t.status !== 'completed' || !v) {
      throw new HttpError(409, 'End the experiment and select an eligible variant.')
    }
    if (state.promotions.some((p) => p.experiment === t.id)) fail('This experiment is already promoted.')
    state.promotions.push({
      experiment: t.id,
      version: t.version,
      variant: v.id,
      pages: t.pages,
      patch: v.patch,
    })
  } else {
    if (!state.promotions.some((p) => p.experiment === t.id)) fail('There is no promotion to roll back.')
    state.promotions = state.promotions.filter((p) => p.experiment !== t.id)
  }
  return state
}
export async function registry(db: Queryable): Promise<{ revision: number; state: Registry }> {
  const row = await db.prepare('SELECT revision, state FROM growth_config WHERE id=1').first<
    { revision: number; state: string }
  >()
  return row
    ? { revision: Number(row.revision), state: JSON.parse(row.state) }
    : { revision: 0, state: initialRegistry() }
}
export async function mutate(db: Queryable, rev: number, change: unknown) {
  const current = await registry(db)
  if (current.revision !== rev) throw new HttpError(409, 'Configuration changed. Refresh before saving.')
  const next = updateRegistry(current.state, change), args = JSON.stringify(next)
  const saved = rev
    ? await db.prepare('UPDATE growth_config SET state=?,revision=revision+1 WHERE id=1 AND revision=?').bind(
      args,
      rev,
    ).run()
    : await db.prepare(
      'INSERT INTO growth_config(id,revision,state) VALUES(1,1,?) ON CONFLICT(id) DO NOTHING',
    ).bind(args).run()
  if (!saved.meta.changes) throw new HttpError(409, 'Configuration changed. Refresh before saving.')
  return { revision: rev + 1, state: next }
}
