import { useEffect, useRef, useState } from 'react'
import type { Experience } from '../../../supabase/functions/_shared/sharing/growth/model'
import { appExperience, seeSurface } from './client'
export function FlowTitle({ surface, fallback }: { surface: 'signup' | 'onboarding'; fallback: string }) {
  const [exp, setExp] = useState<Experience>(), ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let live = true
    void appExperience().then((x) => {
      if (live) setExp(x)
    })
    return () => {
      live = false
    }
  }, [surface])
  useEffect(() => {
    if (ref.current && exp) return seeSurface(ref.current, surface, exp)
  }, [surface, exp])
  return (
    <span ref={ref} style={{ display: 'inline-block', minHeight: '1em' }}>
      {exp
        ? (exp.patch[surface] ?? fallback)
        : <span style={{ visibility: 'hidden' }} aria-hidden='true'>{fallback}</span>}
    </span>
  )
}
