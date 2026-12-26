'use client'

import { useState } from 'react'
import { Play, Loader2 } from 'lucide-react'
import { sdk } from '@/stores/auth'

interface TestResult {
  ok?: boolean
  error?: string
  model?: string
  reply?: string
  [key: string]: unknown
}

const SAMPLES = [
  { label: 'Test my key', path: '/api/v1/agent/test-llm', method: 'POST', body: { provider: 'apisrouter' } },
  { label: 'Trial status', path: '/api/v1/trial', method: 'GET', body: null },
  { label: 'My plan', path: '/api/v1/billing/plan', method: 'GET', body: null },
  { label: 'My keys (masked)', path: '/api/v1/users/me/llm-keys', method: 'GET', body: null },
  { label: 'Models on my key', path: '/api/v1/agent/models/apisrouter', method: 'POST', body: {} },
]

export default function PlaygroundPage() {
  const [method, setMethod] = useState<'GET' | 'POST'>('GET')
  const [path, setPath] = useState('/api/v1/trial')
  const [body, setBody] = useState('')
  const [result, setResult] = useState<TestResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function run() {
    setLoading(true)
    setError('')
    setResult(null)
    try {
      let parsed: unknown = undefined
      if (method === 'POST' && body.trim()) {
        try {
          parsed = JSON.parse(body)
        } catch {
          throw new Error('Request body is not valid JSON')
        }
      }
      const res =
        method === 'GET'
          ? await sdk.client.get<TestResult>(path)
          : await sdk.client.post<TestResult>(path, parsed)
      setResult(res as TestResult)
    } catch (err: any) {
      setError(err?.message ?? 'Request failed')
    } finally {
      setLoading(false)
    }
  }

  function loadSample(sample: (typeof SAMPLES)[number]) {
    setMethod(sample.method as 'GET' | 'POST')
    setPath(sample.path)
    setBody(sample.body ? JSON.stringify(sample.body, null, 2) : '')
    setResult(null)
    setError('')
  }

  return (
    <div className="mx-auto max-w-[1100px] space-y-5">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">API Playground</h1>
        <p className="mt-1 text-sm text-slate-500">Test the OpenAgents API against your own account.</p>
      </header>

      <div className="flex flex-wrap gap-2">
        {SAMPLES.map((s) => (
          <button
            key={s.path}
            onClick={() => loadSample(s)}
            className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-rose-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex gap-2">
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as 'GET' | 'POST')}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <option value="GET">GET</option>
            <option value="POST">POST</option>
          </select>
          <input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
          <button
            onClick={() => void run()}
            disabled={loading || !path.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Send
          </button>
        </div>

        {method === 'POST' && (
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder='{"key": "value"}'
            rows={6}
            className="mt-3 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
        )}
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      {result && (
        <div className="rounded-2xl border border-slate-200 bg-slate-950 p-4">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Response</p>
          <pre className="overflow-x-auto text-xs leading-relaxed text-emerald-300">
            {JSON.stringify(result, null, 2)}
          </pre>
        </div>
      )}
    </div>
  )
}
