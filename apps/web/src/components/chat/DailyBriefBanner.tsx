'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'

function todayKey() {
  return `openagents:brief_dismissed:${new Date().toISOString().slice(0, 10)}`
}

function greetingWord() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

export function DailyBriefBanner({ onRun }: { onRun: (prompt: string) => void }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    try {
      if (!window.localStorage.getItem(todayKey())) setVisible(true)
    } catch {
      setVisible(false)
    }
  }, [])

  if (!visible) return null

  const dismiss = () => {
    try {
      window.localStorage.setItem(todayKey(), '1')
    } catch {
      // ignore
    }
    setVisible(false)
  }

  return (
    <div className="mb-3 flex items-center justify-between gap-3 rounded-full border border-slate-200/80 bg-white/80 px-4 py-1.5 text-[12px] text-slate-600 shadow-sm backdrop-blur dark:border-[#2d3347] dark:bg-[#1a1f2e]/80 dark:text-slate-300">
      <div className="flex min-w-0 items-center gap-2">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
        <span className="truncate">{greetingWord()} — want a quick daily brief of your tasks &amp; focus?</span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            dismiss()
            onRun('/briefing')
          }}
          className="rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-900"
        >
          Run brief
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss daily brief"
          className="rounded-full p-0.5 text-slate-400 transition hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  )
}
