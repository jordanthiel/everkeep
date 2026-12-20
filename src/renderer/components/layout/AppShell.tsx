import { Outlet, useLocation } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { Menu, X } from 'lucide-react'
import { Sidebar } from './Sidebar'
import { TitleBar } from './TitleBar'

export function AppShell() {
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!menuOpen) return
    drawer.current?.showModal()
    const wide = window.matchMedia('(min-width: 768px)')
    const close = () => { if (wide.matches) drawer.current?.close() }
    wide.addEventListener('change', close)
    return () => wide.removeEventListener('change', close)
  }, [menuOpen])
  const mainRef = useRef<HTMLElement>(null)
  useEffect(() => {
    drawer.current?.close()
    mainRef.current?.scrollTo(0, 0)
    mainRef.current?.focus()
  }, [pathname])
  return (
    <div className="flex h-full overflow-hidden">
      <div className="hidden md:flex"><Sidebar /></div>
      {menuOpen && <dialog onClose={() => setMenuOpen(false)} ref={drawer} aria-label="Plan navigation" className="m-0 h-dvh max-h-dvh bg-ivory-50 p-0 backdrop:bg-black/30 md:hidden"
        onClick={event => { if (event.target === drawer.current || (event.target as Element).closest('a')) drawer.current?.close() }}>
        <button className="absolute right-1 top-1 p-3" aria-label="Close menu" onClick={() => drawer.current?.close()}><X size={20} /></button>
        <Sidebar />
      </dialog>}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative">
          <button className="absolute left-1 top-0 z-10 p-3 md:hidden" aria-label="Open plan menu" onClick={() => setMenuOpen(true)}><Menu /></button>
          <TitleBar />
        </div>
        <main ref={mainRef} tabIndex={-1} className="flex-1 overflow-y-auto focus:outline-none">
          <div className="mx-auto max-w-5xl px-4 py-5 md:px-8 md:py-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
