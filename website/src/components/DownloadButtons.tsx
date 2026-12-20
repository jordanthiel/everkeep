import { trackMarketing } from '../lib/analytics'
import { cn } from '../lib/utils'
import { type Downloads } from '../config/downloads'

interface DownloadButtonsProps {
  downloads: Downloads
  className?: string
  size?: 'md' | 'lg'
  placement: 'hero' | 'footer'
}

export function DownloadButtons({ downloads, className, size = 'lg', placement }: DownloadButtonsProps) {
  const isMac = typeof navigator !== 'undefined' && /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2
  const windows = { href: downloads.win, label: 'Download for Windows', platform: 'windows', architecture: 'x64' } as const
  const mac = [
    { href: downloads.mac, label: 'Mac · Apple Silicon', platform: 'mac', architecture: 'arm64' },
    { href: downloads.macIntel, label: 'Mac · Intel', platform: 'mac', architecture: 'x64' }
  ] as const
  // Browsers on both Mac architectures can identify as Intel. Keep both choices explicit.
  const installers = isMac ? [...mac, windows] : [windows, ...mac]
  return (
    <div className={cn('flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center', className)}>
      {installers.map(({ label, href, platform, architecture }, index) => (
        <a key={label} href={href}
          onClick={() => trackMarketing('download_clicked', { download_platform: platform, architecture, placement })}
          className={cn(
            'inline-flex min-h-11 items-center justify-center rounded-md font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass-400',
            index === 0 ? 'bg-forest-700 text-ivory-50 hover:bg-forest-600'
              : index === 1 ? 'border border-charcoal-900/15 bg-ivory-50/80 text-charcoal-800 hover:border-charcoal-900/25 hover:bg-ivory-50'
                : 'text-sm text-charcoal-700 underline underline-offset-4 hover:text-forest-700',
            index < 2 && (size === 'lg' ? 'px-6 py-3.5 text-base' : 'px-5 py-2.5 text-sm')
          )}>
          {label}
        </a>
      ))}
    </div>
  )
}
