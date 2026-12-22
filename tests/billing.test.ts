import { VaultTransport } from '../src/shared/e2ee/transport'
import { testDevice } from './fixtures/test-device'
import { testVaultKeys, testTransaction } from './fixtures/vault-keys'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { createHmac, randomUUID } from 'crypto'
import { readFileSync } from 'fs'
import { createSharingHandler, type SharingEnv } from '../supabase/functions/_shared/sharing/handler'
import { authFixture } from './fixtures/sharing-auth'

let db: Database.Database, env: SharingEnv, handler: ReturnType<typeof createSharingHandler>
let session: Record<string, unknown>, stripeFails: boolean
const secret = 'whsec_test_only'
class Statement {
  constructor(readonly sql: string, readonly values: unknown[] = []) {}
  bind(...values: unknown[]) { return new Statement(this.sql, values) }
  async first<T>() { return (db.prepare(this.sql).get(...this.values) as T) ?? null }
  async all<T>() { return { results: db.prepare(this.sql).all(...this.values) as T[] } }
  async run() { return { meta: { changes: db.prepare(this.sql).run(...this.values).changes } } }
}
beforeEach(() => {
  db = new Database(':memory:'); db.exec(readFileSync('tests/fixtures/sharing-sqlite.sql', 'utf8'))
  session = { id: 'cs_purchase', livemode: false, mode: 'payment', status: 'complete', payment_status: 'paid', payment_intent: 'pi_purchase', created: 1790000000, customer_details: { email: ' Buyer@Example.com ' }, line_items: { has_more: false, data: [{ quantity: 1, price: { id: 'price_lifetime' } }] } }
  stripeFails = false
  env = {
    DB: { transaction: testTransaction(db), prepare: sql => new Statement(sql), batch: async () => [] }, AUTH: authFixture(() => {}),
    FILES: { put: async () => {}, get: async () => null, delete: async () => {} },
    PUBLIC_URL: 'https://everkeep.example/share', FROM_EMAIL: '', RESEND_API_KEY: '', VAULT_KEYS: testVaultKeys(), AUTH_SECRET: 'test-secret-'.repeat(5),
    STRIPE_WEBHOOK_SECRET: secret, STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_LIFETIME_PRICE_ID: 'price_lifetime', STRIPE_LIVEMODE: false, STRIPE_PAYMENT_LINK_URL: 'https://buy.stripe.com/test_fixture'
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions/cs_purchase?expand[]=line_items')
    expect(init.headers).toEqual({ Authorization: 'Bearer sk_test_fixture' })
    return Response.json(stripeFails ? { error: 'unavailable' } : session, { status: stripeFails ? 503 : 200 })
  }))
  handler = createSharingHandler(env)
})
afterEach(() => { db.close(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })
function call(path: string, token = '', method = 'GET', payload?: string, signature?: string) {
  return handler(new Request(`https://everkeep.example/api${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(signature ? { 'Stripe-Signature': signature } : {}) }, body: payload }))
}
async function signIn(email = 'buyer@example.com') {
  await env.AUTH.requestCode(email)
  return env.AUTH.verifyCode(email, '123456')
}
function webhook(type = 'checkout.session.completed', object: Record<string, unknown> = { id: 'cs_purchase' }, options: { age?: number; signingSecret?: string; live?: boolean; extraSignature?: boolean } = {}) {
  const payload = JSON.stringify({ id: `evt_${randomUUID().replaceAll('-', '')}`, type, livemode: options.live ?? false, data: { object } })
  const time = Math.floor(Date.now() / 1000) - (options.age ?? 0)
  const sig = createHmac('sha256', options.signingSecret ?? secret).update(`${time}.${payload}`).digest('hex')
  return call('/billing/webhook', '', 'POST', payload, `t=${time},v1=${sig}${options.extraSignature ? ',v1=' + '0'.repeat(64) : ''}`)
}
async function plan(token: string) { const response = await call('/billing/entitlement', token); expect(response.status).toBe(200); return response.json() }

describe('email billing', () => {
  it('grants a verified buyer automatically, deduplicates retries, and never trusts supplied email or metadata', async () => {
    const buyer = await signIn(), other = await signIn('other@example.com')
    expect((await webhook('checkout.session.completed', { id: 'cs_purchase', customer_details: { email: 'other@example.com' }, metadata: { product: 'family' } }, { extraSignature: true })).status).toBe(200)
    expect((await webhook()).status).toBe(200)
    expect(db.prepare('SELECT count(*) AS count FROM billing_orders').get()).toEqual({ count: 1 })
    expect((await call('/billing/entitlement')).status).toBe(401)
    expect(await plan(buyer.token)).toMatchObject({ product: 'lifetime', email: 'buyer@example.com', orderId: 'cs_purchase' })
    expect(await plan(other.token)).toMatchObject({ product: 'free', orderId: null })
    expect(await (await call('/billing/entitlement?email=buyer@example.com', other.token)).json()).toMatchObject({ product: 'free' })
    const checkout = await (await call('/billing/checkout', buyer.token)).json() as { url: string }
    expect(new URL(checkout.url).searchParams.get('locked_prefilled_email')).toBe('buyer@example.com')
    expect((await call('/billing/checkout')).status).toBe(401)
  })
  it('keeps a claimed purchase with its account ID after an email change', async () => {
    const buyer = await signIn(); await webhook(); await plan(buyer.token)
    env.AUTH.user = async token => token === buyer.token ? { id: buyer.account.id, email: 'changed@example.com' } : { id: randomUUID(), email: 'buyer@example.com' }
    expect(await plan(buyer.token)).toMatchObject({ product: 'lifetime', email: 'changed@example.com' })
    expect(await plan('replacement-account')).toMatchObject({ product: 'free' })
  })
  it('rejects forged, expired and wrong-mode events; fails closed without configuration', async () => {
    expect((await webhook(undefined, undefined, { signingSecret: 'wrong' })).status).toBe(400)
    expect((await webhook(undefined, undefined, { age: 301 })).status).toBe(400)
    expect((await webhook(undefined, undefined, { live: true })).status).toBe(400)
    env.STRIPE_WEBHOOK_SECRET = ''
    expect((await webhook()).status).toBe(503)
    expect(db.prepare('SELECT count(*) AS count FROM billing_orders').get()).toEqual({ count: 0 })
  })
  it('waits for settlement and only grants the configured one-time product', async () => {
    const buyer = await signIn()
    session.payment_status = 'unpaid'; await webhook()
    expect(await plan(buyer.token)).toMatchObject({ product: 'free' })
    session.payment_status = 'paid'; session.line_items = { has_more: false, data: [{ quantity: 1, price: { id: 'price_other' } }] }; await webhook()
    expect(await plan(buyer.token)).toMatchObject({ product: 'free' })
    session.line_items = { has_more: false, data: [{ quantity: 1, price: { id: 'price_lifetime' } }] }
    session.mode = 'subscription'; await webhook()
    expect(await plan(buyer.token)).toMatchObject({ product: 'free' })
    session.mode = 'payment'; expect((await webhook('checkout.session.async_payment_succeeded')).status).toBe(200)
    expect(await plan(buyer.token)).toMatchObject({ product: 'lifetime' })
  })
  it('retries Stripe outages without granting an unverified purchase', async () => {
    stripeFails = true; expect((await webhook()).status).toBe(502)
    expect(db.prepare('SELECT count(*) AS count FROM billing_orders').get()).toEqual({ count: 0 })
    stripeFails = false; expect((await webhook()).status).toBe(200)
  })
  it.each(['charge.refunded', 'charge.dispute.created'])('blocks %s even before checkout arrives, without letting retries reinstate it', async type => {
    const buyer = await signIn()
    expect((await webhook(type, { payment_intent: 'pi_purchase', amount_refunded: 7900 })).status).toBe(200)
    await webhook(); await webhook()
    expect(await plan(buyer.token)).toMatchObject({ product: 'free' })
  })
  it('removes refunded access but retains a separate valid purchase', async () => {
    const buyer = await signIn(); await webhook()
    expect(await plan(buyer.token)).toMatchObject({ product: 'lifetime' })
    await webhook('charge.refunded', { payment_intent: 'pi_purchase', amount_refunded: 7900 })
    expect(await plan(buyer.token)).toMatchObject({ product: 'free' })
    db.prepare('INSERT INTO billing_orders(session_id,payment_intent,email,account_id,created_at) VALUES(?,?,?,?,?)').run('cs_second', 'pi_second', 'buyer@example.com', null, '2026-09-30T12:00:00Z')
    expect(await plan(buyer.token)).toMatchObject({ product: 'lifetime', orderId: 'cs_second' })
  })
})

describe('consented first-party conversion ledger',()=>{
  function enableGrowth(){
    db.exec(readFileSync('supabase/migrations/20261222082822_growth.sql','utf8').split('ALTER TABLE growth_visitors ENABLE')[0])
    env.GROWTH_ENABLED=true
  }
  const today=()=>new Date().toISOString().slice(0,10)
  const run=(route:string,data:unknown,token='')=>call('/growth/'+route,token,'POST',JSON.stringify(data))
  it('reconciles signed paid sessions, actual amounts, late browser delivery and out-of-order partial refunds',async()=>{
    enableGrowth()
    const visitor=randomUUID(),reference=randomUUID(),touch={page:'/family',device:'mobile',source:'newsletter',campaign:'launch'}
    expect((await run('consent',{v:1,consent:true,visitor,touch})).status).toBe(200)
    const payload=(name:string,id=randomUUID())=>({id,v:1,consent:true,visitor,name,page:'/family',at:Date.now()})
    await run('events',{...payload('landing_page_viewed'),touch})
    session.client_reference_id='ek_'+reference;session.amount_total=6325;session.currency='usd'
    const refund=(amount:number)=>webhook('charge.refunded',{payment_intent:'pi_purchase',amount_refunded:amount,currency:'usd'})
    expect((await refund(1200)).ok).toBe(true)
    expect((await webhook()).ok).toBe(true)
    expect((await webhook('checkout.session.async_payment_succeeded')).ok).toBe(true)
    expect(db.prepare("SELECT COUNT(*) AS n FROM growth_events WHERE name='purchase_completed'").get()).toEqual({n:0})
    const open=payload('checkout_started',reference)
    expect((await run('events',open)).ok).toBe(true)
    expect((await refund(400)).ok).toBe(true)
    expect((await refund(1200)).ok).toBe(true)
    expect((await run('events',open)).ok).toBe(true)
    const earned=db.prepare('SELECT name,COUNT(*) AS n,SUM(cents) AS cents FROM growth_events GROUP BY name ORDER BY name').all()
    expect(earned).toEqual([
      {name:'checkout_completed',n:1,cents:null},{name:'checkout_started',n:1,cents:null},{name:'landing_page_viewed',n:1,cents:null},
      {name:'purchase_completed',n:1,cents:6325},{name:'purchase_refunded',n:2,cents:1200}
    ])
    const account=await signIn()
    const filters={from:today(),to:today(),dimension:'campaign'}
    expect((await run('admin/report',filters)).status).toBe(401)
    expect((await run('admin/report',filters,account.token)).status).toBe(403)
    expect((await run('admin/config',{revision:0,change:{action:'start',id:'cta-wording'}},account.token)).status).toBe(403)
    env.GROWTH_ADMIN_IDS=account.account.id
    for(const [kind,cents] of [['estimate',1800],['actual',2000]])expect((await run('admin/spend',{day:today(),source:'newsletter',campaign:'launch',kind,cents},account.token)).ok).toBe(true)
    const r=await (await run('admin/report',filters,account.token)).json()
    expect(r.current.overview).toMatchObject({visitors:1,purchases:1,gross:63.25,refunds:12,rpv:63.25})
    expect(r.current.segments[0]).toMatchObject({label:'launch',spend:20,estimated:18,actual:20,cac:20,roas:3.1625})
    expect(r.quality).toMatchObject({orders:1,unattributed:0,gross:63.25})
    expect(JSON.stringify(r)).not.toContain(reference);expect(JSON.stringify(r)).not.toContain(visitor);expect(JSON.stringify(r)).not.toContain('buyer@example')
    expect((await run('forget',{visitor})).ok).toBe(true)
    await run('consent',{v:1,consent:true,visitor,touch})
    expect((await run('events',open)).status).toBe(403)
    expect(db.prepare('SELECT COUNT(*) AS n FROM growth_events').get()).toEqual({n:0})
  })
  it('rejects arbitrary properties, forged paid events and denied browser privacy preferences',async()=>{
    enableGrowth()
    const visitor=randomUUID(),id=randomUUID(),e={v:1,consent:true,visitor,id,at:Date.now(),page:'/',name:'landing_page_viewed'}
    const touch={page:'/',device:'desktop'}
    expect((await run('events',e)).status).toBe(403)
    expect((await run('consent',{v:1,consent:true,visitor,touch:{...touch,email:'private@example.org'}})).status).toBe(400)
    expect((await run('consent',{v:1,consent:true,visitor,touch})).ok).toBe(true)
    expect((await run('events',{...e,name:'purchase_completed'})).status).toBe(400)
    expect((await run('events',{...e,filename:'private.pdf'})).status).toBe(400)
    expect((await handler(new Request('https://everkeep.example/api/growth/events',{method:'POST',headers:{'Sec-GPC':'1'},body:JSON.stringify(e)}))).status).toBe(403)
    expect(db.prepare('SELECT COUNT(*) AS n FROM growth_events').get()).toEqual({n:0})
    expect(db.prepare('SELECT reason,count FROM growth_quality').all()).toEqual([{reason:'unknown_schema',count:2}])
  })
})

describe('growth configuration and retention',()=>{
  const migration=readFileSync('supabase/migrations/20261222082822_growth.sql','utf8')
  beforeEach(()=>{db.exec(migration.split('ALTER TABLE growth_visitors ENABLE')[0]);env.GROWTH_ENABLED=true})
  const post=(path:string,input:unknown,token='')=>call('/growth/'+path,token,'POST',JSON.stringify(input))
  it('accepts only encountered eligible variants, protects concurrent edits, and rolls back a promoted default',async()=>{
    const user=await signIn('admin@example.org');env.GROWTH_ADMIN_IDS=user.account.id
    const visitor=randomUUID(),touch={page:'/',device:'desktop',source:'launch'}
    await post('consent',{visitor,v:1,consent:true,touch})
    const original=await (await call('/growth/admin/config',user.token)).json()
    const t=original.state.tests[0];t.start=Date.now();t.end=t.start+86400000
    const change=(revision:number,change:unknown)=>post('admin/config',{revision,change},user.token)
    expect((await change(0,{action:'save',test:t})).ok).toBe(true)
    expect((await change(0,{action:'start',id:t.id})).status).toBe(409)
    expect((await change(1,{action:'start',id:t.id})).ok).toBe(true)
    const read=async()=> (await post('experience',{visitor,page:'/'})).json()
    const exp=await read();expect(exp.exposures).toHaveLength(1)
    expect(db.prepare('SELECT COUNT(*) AS n FROM growth_events').get()).toEqual({n:0})
    const e={v:1,consent:true,visitor,id:randomUUID(),at:Date.now(),page:'/',name:'experiment_exposed',exposure:exp.exposures[0]}
    await post('events',{...e,exposure:{...e.exposure,variant:'wrong'}})
    await post('events',e);await post('events',{...e,id:randomUUID()})
    expect(db.prepare('SELECT COUNT(*) AS n FROM growth_events').get()).toEqual({n:1})
    expect(db.prepare("SELECT count FROM growth_quality WHERE reason='assignment_conflict'").get()).toEqual({count:1})
    await change(2,{action:'end',id:t.id});await change(3,{action:'promote',id:t.id,variant:'a'})
    expect((await read()).patch.headline).toBe(t.variants[1].patch.headline)
    await change(4,{action:'rollback',id:t.id})
    expect(await read()).toEqual({patch:{},exposures:[]})
  })
  it('removes old raw events, visitors and linked identifiers without deleting current events',async()=>{
    const old=randomUUID(),recent=randomUUID(),at=Date.now(),cutoff=at-90*86400000
    for(const visitor of [old,recent]){
      await post('consent',{v:1,consent:true,visitor,touch:{page:'/',device:'desktop'}})
      await post('events',{v:1,consent:true,name:'landing_page_viewed',visitor,page:'/',at,id:randomUUID()})
    }
    db.prepare('UPDATE growth_visitors SET born=? WHERE id=?').run(cutoff-1,old)
    db.prepare('INSERT INTO growth_accounts(account_id,visitor) VALUES(?,?)').run(randomUUID(),old)
    db.prepare('INSERT INTO growth_forget VALUES(?,?)').run(randomUUID(),cutoff-1)
    const retention = readFileSync('supabase/migrations/20261222103150_growth_retention.sql','utf8')
    const deletes = retention.match(/DELETE FROM public\.growth_(?:events|visitors|sync|forget) WHERE [^;]+;/g)!
    expect(deletes).toHaveLength(4)
    for (const sql of deletes) db.exec(sql.replace('public.', '').replaceAll("floor(extract(epoch from now() - interval '90 days') * 1000)", String(cutoff)))
    expect(db.prepare('SELECT visitor FROM growth_events').all()).toEqual([{visitor:recent}])
    expect(db.prepare('SELECT COUNT(*) AS n FROM growth_accounts').get()).toEqual({n:0})
    expect(db.prepare('SELECT COUNT(*) AS n FROM growth_forget').get()).toEqual({n:0})
    expect(retention).toContain("cron.schedule('everkeep-growth-retention'")
  })
})

it('distinguishes a completed asynchronous checkout from a settled payment',async()=>{
  db.exec(readFileSync('supabase/migrations/20261222082822_growth.sql','utf8').split('ALTER TABLE growth_visitors ENABLE')[0])
  env.GROWTH_ENABLED=true
  const visitor=randomUUID(),id=randomUUID()
  const post=(route:string,data:unknown)=>call('/growth/'+route,'','POST',JSON.stringify(data))
  await post('consent',{v:1,consent:true,visitor,touch:{page:'/',device:'desktop'}})
  await post('events',{v:1,consent:true,visitor,id,at:Date.now(),page:'/',name:'checkout_started'})
  Object.assign(session,{client_reference_id:'ek_'+id,payment_status:'unpaid',amount_total:7900,currency:'usd'})
  expect((await webhook()).ok).toBe(true)
  const names=()=>db.prepare("SELECT name FROM growth_events ORDER BY name").all() as {name:string}[]
  expect(names().map(r=>r.name)).toEqual(['checkout_completed','checkout_started'])
  session.payment_status='paid'
  expect((await webhook('checkout.session.async_payment_succeeded')).ok).toBe(true)
  expect(names().map(r=>r.name)).toEqual(['checkout_completed','checkout_started','purchase_completed'])
})

it('reconciles one acquired visitor through verified signup, encrypted activation and paid checkout', async () => {
  db.exec(readFileSync('supabase/migrations/20261222082822_growth.sql','utf8').split('ALTER TABLE growth_visitors ENABLE')[0])
  env.GROWTH_ENABLED = true
  const visitor = randomUUID(), reference = randomUUID(), page = '/family'
  const touch = { page, device: 'mobile', source: 'newsletter', campaign: 'household-launch' }
  const send = (route: string, data: unknown) => call('/growth/' + route, '', 'POST', JSON.stringify(data))
  const event = (name: string, extra = {}) => send('events', { v: 1, consent: true, visitor, id: randomUUID(), page, name, at: Date.now(), ...extra })
  await send('consent', { v: 1, consent: true, visitor, touch })
  await event('landing_page_viewed', { touch })
  await event('primary_cta_clicked')
  const owner = new VaultTransport('https://everkeep.example', () => {}, null, testDevice(), (input, init) => handler(new Request(input, init)))
  owner.growthVisitor = () => visitor
  const email = 'buyer@example.com'
  const challenge = await owner.request<{ challengeId: string }>('/auth/request','POST',{ email })
  await owner.verify(challenge.challengeId,email,'123456')
  await event('onboarding_started')
  const { id } = await owner.request<{ id: string }>('/web-vaults','POST',{ requestId:randomUUID(), name:'Fixture household' })
  await owner.saveWebRecord(id, {baseRevision:1, change:{action:'save',section:'Documents',values:{_title:'Private fixture title'},removeFiles:[]}})
  await event('upgrade_viewed')
  const checkout = await owner.request<{url:string}>('/billing/checkout')
  expect(new URL(checkout.url).origin).toBe('https://buy.stripe.com')
  await event('checkout_started', { id:reference })
  Object.assign(session,{client_reference_id:'ek_'+reference,amount_total:7900,currency:'usd'})
  expect((await webhook()).ok).toBe(true)
  expect((await webhook()).ok).toBe(true)
  const admin = await signIn('manager@example.org')
  env.GROWTH_ADMIN_IDS = admin.account.id
  const day = new Date().toISOString().slice(0,10)
  const r = await (await call('/growth/admin/report',admin.token,'POST',JSON.stringify({from:day,to:day,dimension:'campaign'}))).json()
  expect(r.current.funnel.map((s:{visitors:number}) => s.visitors)).toEqual([1,1,1,1,1,1,1])
  expect(r.current.segments).toHaveLength(1)
  expect(r.current.segments[0]).toMatchObject({label:'household-launch',visitors:1,registered:1,activated:1,purchases:1,gross:79,rpv:79})
  expect(r.quality).toMatchObject({orders:1,unattributed:0})
  expect(JSON.stringify(db.prepare('SELECT * FROM growth_events').all())).not.toMatch(/Private fixture title|buyer@example|Fixture household/)
})

it('grants paid access even if growth reporting needs a webhook retry', async () => {
  env.GROWTH_ENABLED = true
  const reference = randomUUID()
  Object.assign(session, {client_reference_id:'ek_'+reference,amount_total:7900,currency:'usd'})
  expect((await webhook()).status).toBe(500)
  const account=await signIn()
  expect(await plan(account.token)).toMatchObject({product:'lifetime',orderId:'cs_purchase'})
  db.exec(readFileSync('supabase/migrations/20261222082822_growth.sql','utf8').split('ALTER TABLE growth_visitors ENABLE')[0])
  expect((await webhook()).ok).toBe(true)
  expect(db.prepare('SELECT COUNT(*) AS n,SUM(paid_cents) AS cents FROM billing_orders').get()).toEqual({n:1,cents:7900})
})
