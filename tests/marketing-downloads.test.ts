import { describe, expect, it } from 'vitest'
import { downloads, downloadsFromRelease } from '../website/src/config/downloads'

const prefix = 'https://github.com/jordanthiel/everkeep/releases/download/v0.4.6/'
const asset = (name: string, count: number) => ({ name, state: 'uploaded', download_count: count, browser_download_url: prefix + name })
describe('marketing release evidence', () => {
  it('counts only stable release installers, not updates or metadata', () => {
    const result = downloadsFromRelease({ draft: false, prerelease: false, tag_name: 'v0.4.6', assets: [
      asset('Everkeep-0.4.6-arm64.dmg', 2), asset('Everkeep-0.4.6.dmg', 3), asset('Everkeep-win-x64.exe', 4),
      asset('latest.yml', 90), asset('Everkeep-0.4.6-arm64-mac.zip', 40), null
    ] })
    expect(result.downloadCount).toBe(9)
    expect(result.win).toBe(prefix + 'Everkeep-win-x64.exe')
  })
  it('ignores invalid counters and preserves missing-artifact fallbacks', () => {
    const result = downloadsFromRelease({ draft: false, prerelease: false, tag_name: 'v0.4.6', assets: [
      asset('Everkeep-0.4.6-arm64.dmg', -1), asset('Everkeep-0.4.6.dmg', 1.5)
    ] })
    expect(result.downloadCount).toBe(0)
    expect(result.win).toBe(downloads.win)
    expect(downloads.downloadCount).toBeNull()
  })
  it('rejects draft and prerelease evidence', () => {
    for (const flags of [{ draft: true, prerelease: false }, { draft: false, prerelease: true }]) {
      expect(() => downloadsFromRelease({ ...flags, tag_name: 'v0.4.6', assets: [] })).toThrow()
    }
  })
})
