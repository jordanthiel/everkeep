import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const sdk = vi.hoisted(() => ({ track: vi.fn().mockResolvedValue({}), load: vi.fn(), catch: vi.fn() }))
vi.mock('../website/node_modules/@segment/analytics-next', () => ({ AnalyticsBrowser: { load: sdk.load } }))
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks()
  sdk.load.mockReturnValue({ track: sdk.track, catch: sdk.catch })
  vi.stubEnv('VITE_SEGMENT_WRITE_KEY', 'test-source')
  vi.stubEnv('PROD', true)
  vi.stubGlobal('window', { location: { origin: 'https://everkeep.app', pathname: '/', search: '?utm_source=newsletter&utm_medium=email&utm_campaign=launch&session_id=secret', hash: '#private' } })
  vi.stubGlobal('document', { referrer: 'https://example.com/private?token=secret' })
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
// Keep the website in its own TypeScript project; Vitest resolves this module at runtime.
const marketingModule = '../website/src/lib/analytics'
describe('marketing analytics', () => {
  it('sanitizes URL context while retaining campaign attribution', async () => {
    const service = await import(marketingModule)
    service.trackWebsiteVisit()
    expect(sdk.track).toHaveBeenCalledWith('website_viewed', { platform: 'web' }, {
      context: { page: { path: '/', url: 'https://everkeep.app/', title: 'Everkeep', search: '', referrer: 'https://example.com' }, campaign: { source: 'newsletter', medium: 'email', name: 'launch' } }
    })
    expect(JSON.stringify(sdk.track.mock.calls)).not.toContain('secret')
  })
  it('does not treat checkout return as a verified purchase', async () => {
    window.location.pathname = '/buy/success'
    const service = await import(marketingModule)
    service.trackWebsiteVisit()
    expect(sdk.track.mock.calls[0][0]).toBe('checkout_return_viewed')
  })
  it('sends nothing without a Segment source key', async () => {
    vi.stubEnv('VITE_SEGMENT_WRITE_KEY', '')
    const service = await import(marketingModule)
    service.trackWebsiteVisit()
    expect(sdk.load).not.toHaveBeenCalled()
    expect(sdk.track).not.toHaveBeenCalled()
  })
})
