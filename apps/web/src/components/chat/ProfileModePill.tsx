'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import clsx from 'clsx'

const PROFILES = [
  { id: 'base', label: 'General', desc: 'Balanced everyday companion' },
  { id: 'coder', label: 'Coder', desc: 'Strict guards, engineering focus' },
  { id: 'researcher', label: 'Research', desc: 'High-context synthesis & citations' },
  { id: 'cyber-defense', label: 'Cyber', desc: 'Defensive mode, strict PII/SSRF guards' },
] as const

export type HarnessProfileId = (typeof PROFILES)[number]['id']

const STORAGE_KEY = 'openagents:harness_profile'

export function getSavedHarnessProfile(): HarnessProfileId {
  if (typeof window === 'undefined') return 'base'
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (raw && PROFILES.some((p) => p.id === raw)) return raw as HarnessProfileId
  return 'base'
}

export function ProfileModePill() {
  const [open, setOpen] = useState(false)
  const [profile, setProfile] = useState<HarnessProfileId>('base')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setProfile(getSavedHarnessProfile())
  }, [])

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open])

  const select = (id: HarnessProfileId) => {
    setProfile(id)
    try {
      window.localStorage.setItem(STORAGE_KEY, id)
    } catch {
      // ignore storage errors
    }
    setOpen(false)
  }

  const current = PROFILES.find((p) => p.id === profile) || PROFILES[0]

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 items-center gap-1 rounded-full border border-[#e4e7ec] bg-white px-2.5 text-[12px] font-medium text-[#475467] transition hover:bg-[#f1f3f7] dark:border-[#2d3347] dark:bg-[#1a1f2e] dark:text-[#a1a1aa]"
        title="Switch assistant profile bundle"
      >
        <span>{current.label}</span>
        <ChevronDown size={10} className={clsx('transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="absolute left-0 bottom-full z-50 mb-2 w-56 overflow-hidden rounded-[14px] border border-[#e4e7ec] bg-white p-1.5 shadow-lg dark:border-[#2d3347] dark:bg-[#1a1f2e]">
          {PROFILES.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => select(p.id)}
              className={clsx(
                'flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left transition',
                p.id === profile
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-[#262c3d]',
              )}
            >
              <span className="text-[11.5px] font-semibold">{p.label}</span>
              <span className={clsx('text-[10px]', p.id === profile ? 'opacity-80' : 'text-slate-500 dark:text-slate-400')}>
                {p.desc}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
