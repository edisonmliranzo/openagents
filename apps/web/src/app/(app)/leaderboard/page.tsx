'use client'

import { useEffect, useState } from 'react'
import { Trophy } from 'lucide-react'
import { sdk } from '@/stores/auth'

interface Leader {
  rank: number
  userId: string
  name: string
  messages: number
  conversations: number
}

interface LeaderboardResponse {
  periodDays: number
  generatedAt: string
  leaders: Leader[]
}

export default function LeaderboardPage() {
  const [data, setData] = useState<LeaderboardResponse | null>(null)
  const [days, setDays] = useState(7)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setData(null)
    void sdk.client
      .get<LeaderboardResponse>(`/api/v1/leaderboard?days=${days}`)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message ?? 'Could not load leaderboard')
      })
    return () => {
      cancelled = true
    }
  }, [days])

  return (
    <div className="mx-auto max-w-[900px] space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
            <Trophy className="h-7 w-7 text-amber-500" /> Leaderboard
          </h1>
          <p className="mt-1 text-sm text-slate-500">Most active agents and builders on OpenAgents.</p>
        </div>
        <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                days === d ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </header>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 dark:bg-slate-800/50">
            <tr>
              <th className="px-4 py-3 font-semibold">#</th>
              <th className="px-4 py-3 font-semibold">Builder</th>
              <th className="px-4 py-3 text-right font-semibold">Messages</th>
              <th className="px-4 py-3 text-right font-semibold">Conversations</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {(data?.leaders ?? []).map((row) => (
              <tr key={row.userId}>
                <td className="px-4 py-3 font-mono text-slate-500">{row.rank}</td>
                <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">{row.name}</td>
                <td className="px-4 py-3 text-right font-mono text-slate-700 dark:text-slate-300">{row.messages}</td>
                <td className="px-4 py-3 text-right font-mono text-slate-500">{row.conversations}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.leaders.length === 0 && (
          <p className="p-8 text-center text-sm text-slate-500">No activity in this period yet.</p>
        )}
      </div>
    </div>
  )
}
