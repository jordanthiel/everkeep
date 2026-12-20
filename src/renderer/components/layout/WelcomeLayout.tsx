import type { ReactNode } from 'react'
import { EverkeepMark } from '@renderer/components/brand/EverkeepMark'
import { LEGAL_DISCLAIMER } from '@shared/constants'

export function WelcomeLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-full items-center justify-center px-6 py-16">
      <div className="absolute inset-0 overflow-hidden">
        <div className="absolute -left-24 top-10 h-72 w-72 rounded-full bg-brass-400/10 blur-3xl" />
        <div className="absolute bottom-0 right-0 h-96 w-96 rounded-full bg-forest-600/10 blur-3xl" />
      </div>

      <div className="relative w-full max-w-xl">
        <EverkeepMark size="lg" className="mb-10 justify-center" />

        <div className="text-center">
          <h1 className="font-display text-4xl font-medium leading-tight tracking-tight text-charcoal-900 sm:text-5xl">
            Everything they’ll need, when they need it.
          </h1>
          <p className="mx-auto mt-5 max-w-md text-lg leading-relaxed text-warm-500">
            Organize the important information your family would need if you couldn’t be there to
            explain it.
          </p>
        </div>

        {children}
        <p className="mx-auto mt-12 max-w-lg text-center text-xs leading-relaxed text-warm-400">
          {LEGAL_DISCLAIMER}
        </p>
      </div>
    </div>
  )
}
