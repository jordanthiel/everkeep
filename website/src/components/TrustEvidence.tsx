import type { Downloads } from '../config/downloads'
import { testimonials } from '../content/trust'

export function ReleaseEvidence({ downloads }: { downloads: Downloads }) {
  if (downloads.downloadCount === null || downloads.downloadCount === 0) return null
  return <a href={downloads.releases} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full border border-forest-700/20 bg-ivory-50 px-4 py-2 text-sm text-forest-700">
    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-forest-500" />
    Latest release downloaded {downloads.downloadCount.toLocaleString('en-US')} times
  </a>
}

export function Testimonials() {
  if (!testimonials.length) return null
  return <section aria-labelledby="testimonials-title" className="border-t border-warm-200 bg-ivory-100">
    <div className="mx-auto max-w-6xl px-6 py-20 md:px-8">
      <h2 id="testimonials-title" className="font-display text-3xl font-medium">How families use Everkeep</h2>
      <div className="mt-8 grid gap-6 md:grid-cols-3">
        {testimonials.map(person => <figure key={person.name} className="rounded-lg border border-warm-200 bg-ivory-50 p-6">
          <blockquote className="leading-relaxed">“{person.quote}”</blockquote>
          <figcaption className="mt-6 flex items-center gap-3">
            <img src={person.photo} alt={`${person.name}, Everkeep user`} width="48" height="48" loading="lazy" className="h-12 w-12 rounded-full object-cover" />
            <span><strong className="block">{person.name}</strong><span className="text-sm text-charcoal-700">{person.context}</span></span>
          </figcaption>
        </figure>)}
      </div>
    </div>
  </section>
}
