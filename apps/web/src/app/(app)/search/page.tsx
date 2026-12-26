'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { Search, MessageSquare, ArrowRight } from 'lucide-react'
import { sdk } from '@/stores/auth'
import type { ConversationSearchResponse } from '@openagents/shared'

export default function SearchPage() {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<ConversationSearchResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const runSearch = useCallback(async () => {
    const q = query.trim()
    if (!q) return
    setLoading(true)
    setError('')
    try {
      const res = await sdk.conversations.search(q, { limit: 50 })
      setResult(res)
    } catch (err: any) {
      setError(err?.message ?? 'Search failed')
      setResult(null)
    } finally {
      setLoading(false)
    }
  }, [query])

  return (
    <div className="mx-auto max-w-[1100px] space-y-5">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">Search conversations</h1>
        <p className="mt-1 text-sm text-slate-500">Find any message across all your conversations.</p>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void runSearch()
        }}
        className="flex gap-2"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search messages…"
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-rose-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
        >
          {loading ? 'Searching…' : 'Search'}
        </button>
      </form>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      {result && (
        <div className="space-y-2">
          <p className="text-xs text-slate-500">
            {result.total} result{result.total === 1 ? '' : 's'}
          </p>
          {result.results.map((hit) => (
            <Link
              key={hit.messageId}
              href={`/chat?conversation=${encodeURIComponent(hit.conversationId)}`}
              className="block rounded-xl border border-slate-200 bg-white p-4 transition hover:border-rose-300 dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {hit.conversationTitle || 'Untitled conversation'} · {hit.role}
                </span>
                <ArrowRight className="h-4 w-4 text-slate-400" />
              </div>
              <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300">{hit.snippet}</p>
            </Link>
          ))}
          {result.results.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900">
              <MessageSquare className="mx-auto mb-2 h-6 w-6 text-slate-400" />
              No messages match “{query}”.
            </div>
          )}
        </div>
      )}
    </div>
  )
}
