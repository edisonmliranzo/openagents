'use client'

import { useCallback, useEffect, useState } from 'react'
import { sdk } from '@/stores/auth'
import { useUIStore } from '@/stores/ui'
import { CheckCircle2, Lock, ShieldAlert, ShieldCheck } from 'lucide-react'
import { HarnessRuntimePanel } from '@/components/approvals/HarnessRuntimePanel'

type NocaStatus = 'pending' | 'approved' | 'denied' | 'executed' | 'uncertain' | 'failed'

interface NocaApproval {
  id: string
  toolName: string
  toolInput: Record<string, unknown>
  toolInputPreview?: string
  inputKeys?: string[]
  argsHash?: string
  observationHash?: string
  observationSummary?: string | null
  status: NocaStatus
  expired?: boolean
  requiresApprovalByPolicy?: boolean
  autonomyWithinWindow?: boolean
  risk?: { level: 'low' | 'medium' | 'high'; score: number; reason?: string }
  evidence?: string | null
  resolutionNote?: string | null
  expiresAt?: string
  createdAt: string
}

interface NocaControl {
  id: string
  title: string
  status: string
  description: string
}

const STATUS_COLORS: Record<NocaStatus, string> = {
  pending: 'bg-amber-100 text-amber-700',
  approved: 'bg-sky-100 text-sky-700',
  executed: 'bg-emerald-100 text-emerald-700',
  denied: 'bg-red-100 text-red-700',
  uncertain: 'bg-orange-100 text-orange-700',
  failed: 'bg-rose-100 text-rose-700',
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}

function riskClass(level?: 'low' | 'medium' | 'high') {
  if (level === 'high') return 'bg-red-100 text-red-700'
  if (level === 'medium') return 'bg-amber-100 text-amber-700'
  return 'bg-emerald-100 text-emerald-700'
}

function renderValue(value: unknown) {
  if (value == null) return 'null'
  if (typeof value === 'string') return value.length > 120 ? `${value.slice(0, 120)}...` : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    const serialized = JSON.stringify(value)
    return serialized.length > 120 ? `${serialized.slice(0, 120)}...` : serialized
  } catch {
    return String(value).slice(0, 120)
  }
}

export default function ApprovalsPage() {
  const [approvals, setApprovals] = useState<NocaApproval[]>([])
  const [controls, setControls] = useState<NocaControl[]>([])
  const [filter, setFilter] = useState<'all' | NocaStatus>('all')
  const [isLoading, setIsLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [evidenceDraft, setEvidenceDraft] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const addToast = useUIStore((s) => s.addToast)

  const load = useCallback(async () => {
    setIsLoading(true)
    setError('')
    try {
      const qs = filter === 'all' ? '' : `?status=${encodeURIComponent(filter)}`
      const [list, ctrl] = await Promise.all([
        sdk.client.get<NocaApproval[]>(`/api/v1/approvals${qs}`),
        sdk.client.get<{ controls: NocaControl[] }>('/api/v1/noca/controls').catch(() => ({ controls: [] })),
      ])
      setApprovals(Array.isArray(list) ? list : [])
      setControls(Array.isArray(ctrl?.controls) ? ctrl.controls : [])
    } catch (err: any) {
      const message = err?.message ?? 'Failed to load approvals'
      setError(message)
      addToast('error', message)
    } finally {
      setIsLoading(false)
    }
  }, [filter, addToast])

  useEffect(() => {
    void load()
  }, [load])

  async function handleAction(
    id: string,
    action: 'approve' | 'deny' | 'execute' | 'reconcile',
    payload: Record<string, unknown> = {},
    successMsg = 'Updated',
  ) {
    setBusyId(id)
    setError('')
    try {
      const updated = await sdk.client.post<NocaApproval>(`/api/v1/approvals/${id}/${action}`, payload)
      setApprovals((prev) => prev.map((a) => (a.id === id ? updated : a)))
      addToast('success', successMsg)
    } catch (err: any) {
      const message = err?.message ?? `Failed to ${action}`
      setError(message)
      addToast('error', message)
    } finally {
      setBusyId(null)
    }
  }

  const pendingCount = approvals.filter((a) => a.status === 'pending').length
  const uncertainCount = approvals.filter((a) => a.status === 'uncertain').length

  return (
    <div className="mx-auto max-w-[1150px] space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-3xl font-semibold tracking-tight text-slate-900">
            Approvals &amp; NOCA Controls
            {pendingCount > 0 && (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-sm font-medium text-amber-700">
                {pendingCount} pending
              </span>
            )}
            {uncertainCount > 0 && (
              <span className="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-sm font-medium text-orange-700">
                {uncertainCount} need reconcile
              </span>
            )}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Deterministic out-of-model governance modeled on{' '}
            <a
              href="https://github.com/NVIDIA/NOCA"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
            >
              NVIDIA NOCA
            </a>
            : exact-call approvals, observation-bound checks, reconciliation over replay, and evidence-gated completion.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-600 outline-none focus:border-red-200"
          >
            <option value="all">All</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="uncertain">Uncertain</option>
            <option value="executed">Executed</option>
            <option value="denied">Denied</option>
            <option value="failed">Failed</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            disabled={isLoading}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </header>

      {controls.length > 0 && (
        <section className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {controls.map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <ShieldCheck size={14} />
                <span>Enforced</span>
              </div>
              <p className="mt-1 text-xs font-semibold text-slate-900">{c.title}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{c.description}</p>
            </div>
          ))}
        </section>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        {approvals.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {isLoading ? 'Loading...' : 'No approvals queued. High-impact agent actions will appear here with exact-call hashes.'}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {approvals.map((a) => (
              <li key={a.id} className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                      <ShieldAlert size={16} />
                    </div>
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_COLORS[a.status]}`}>
                          {a.status}
                        </span>
                        {a.risk && (
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${riskClass(a.risk.level)}`}>
                            {a.risk.level} risk {a.risk.score}
                          </span>
                        )}
                        {a.expired && (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                            expired
                          </span>
                        )}
                      </div>
                      <div>
                        <p className="font-mono text-sm font-semibold text-slate-800">{a.toolName}</p>
                        <p className="mt-1 text-xs text-slate-400">{formatDate(a.createdAt)}</p>
                      </div>
                    </div>
                  </div>
                  {a.status === 'pending' && !a.expired && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleAction(
                            a.id,
                            'approve',
                            { argsHash: a.argsHash, observationHash: a.observationHash },
                            'Exact call approved',
                          )
                        }
                        disabled={busyId === a.id}
                        className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
                      >
                        Approve exact call
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAction(a.id, 'deny', {}, 'Approval denied')}
                        disabled={busyId === a.id}
                        className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-100 disabled:opacity-50"
                      >
                        Deny
                      </button>
                    </div>
                  )}
                </div>

                {(a.argsHash || a.observationHash) && (
                  <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-500">
                    {a.argsHash && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5">
                        <Lock size={11} /> args: {a.argsHash.slice(0, 16)}…
                      </span>
                    )}
                    {a.observationHash && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5">
                        <CheckCircle2 size={11} /> obs: {a.observationHash.slice(0, 16)}…
                      </span>
                    )}
                  </div>
                )}

                {a.risk?.reason && (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {a.risk.reason}
                  </p>
                )}

                <div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 md:grid-cols-2">
                  {Object.entries(a.toolInput || {}).slice(0, 8).map(([key, value]) => (
                    <div key={key} className="rounded-lg bg-white px-3 py-2 text-xs text-slate-600">
                      <p className="font-semibold text-slate-700">{key}</p>
                      <p className="mt-1 break-words">{renderValue(value)}</p>
                    </div>
                  ))}
                  {Object.keys(a.toolInput || {}).length === 0 && (
                    <p className="text-xs text-slate-500">No structured tool input was captured.</p>
                  )}
                </div>

                {(a.status === 'approved' || a.status === 'uncertain') && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <input
                      type="text"
                      value={evidenceDraft[a.id] ?? ''}
                      onChange={(e) => setEvidenceDraft((prev) => ({ ...prev, [a.id]: e.target.value }))}
                      placeholder="Attach verification evidence (required by NOCA)…"
                      className="h-8 min-w-[240px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-slate-400"
                    />
                    {a.status === 'approved' ? (
                      <button
                        type="button"
                        disabled={busyId === a.id || !(evidenceDraft[a.id] ?? '').trim()}
                        onClick={() =>
                          void handleAction(
                            a.id,
                            'execute',
                            { outcome: 'succeeded', evidence: (evidenceDraft[a.id] ?? '').trim() },
                            'Completed with verified evidence',
                          )
                        }
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        Mark Executed
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busyId === a.id || !(evidenceDraft[a.id] ?? '').trim()}
                          onClick={() =>
                            void handleAction(
                              a.id,
                              'reconcile',
                              { resolution: 'succeeded', evidence: (evidenceDraft[a.id] ?? '').trim() },
                              'Reconciled as succeeded',
                            )
                          }
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          Reconcile: Succeeded
                        </button>
                        <button
                          type="button"
                          disabled={busyId === a.id || !(evidenceDraft[a.id] ?? '').trim()}
                          onClick={() =>
                            void handleAction(
                              a.id,
                              'reconcile',
                              { resolution: 'failed', evidence: (evidenceDraft[a.id] ?? '').trim() },
                              'Reconciled as failed',
                            )
                          }
                          className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 disabled:opacity-50"
                        >
                          Reconcile: Failed
                        </button>
                      </>
                    )}
                  </div>
                )}

                {a.evidence && (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
                    <b>Evidence:</b> {a.evidence}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <HarnessRuntimePanel />
    </div>
  )
}
