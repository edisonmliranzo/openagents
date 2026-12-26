'use client'

import { useCallback, useEffect, useState } from 'react'
import { sdk } from '@/stores/auth'
import { useUIStore } from '@/stores/ui'
import { CheckSquare, Database, Layers, Play, Shield, Trash2 } from 'lucide-react'

type HarnessTab = 'profiles' | 'guard' | 'spills' | 'compactions' | 'plans'

interface HarnessProfile {
  name: string
  label: string
  description: string
  model: string
  provider: string
  temperature: number
  maxTokens: number
  guardMode: 'strict' | 'balanced' | 'permissive'
  spillThresholdChars: number
  autoCompactAtTokens: number
  memoryScope: 'conversation' | 'workspace' | 'global' | 'none'
  systemPromptPatch: string
  activeTools: string[]
  disabledTools: string[]
  layers: string[]
  hasUserPatch?: boolean
}

interface GuardEvent {
  id: string
  profileName: string
  toolName: string
  decision: 'allow' | 'deny' | 'require_approval'
  riskLevel: string
  reasons: string[]
  createdAt: string
}

interface SpillItem {
  id: string
  handle: string
  toolName?: string | null
  title?: string | null
  preview: string
  byteLength: number
  lineCount: number
  createdAt: string
}

interface CompactionItem {
  id: string
  conversationId: string
  sourceMessageCount: number
  sourceChars: number
  checkpoint: {
    goal?: string
    summary?: string
    decisions?: string[]
    artifacts?: string[]
  }
  createdAt: string
}

interface PlanStep {
  id: string
  title: string
  status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed'
}

interface PlanItem {
  id: string
  title: string
  status: string
  steps: PlanStep[]
  updatedAt: string
}

interface DeliverableItem {
  id: string
  title: string
  kind: string
  uri?: string | null
  summary?: string | null
  createdAt: string
}

export function HarnessRuntimePanel() {
  const [tab, setTab] = useState<HarnessTab>('profiles')
  const [profiles, setProfiles] = useState<HarnessProfile[]>([])
  const [selectedProfile, setSelectedProfile] = useState('base')
  const [guardMode, setGuardMode] = useState<'strict' | 'balanced' | 'permissive'>('balanced')
  const [spillThreshold, setSpillThreshold] = useState(4000)
  const [memoryScope, setMemoryScope] = useState<'conversation' | 'workspace' | 'global' | 'none'>('workspace')
  const [promptPatch, setPromptPatch] = useState('')
  const [showEffectiveJson, setShowEffectiveJson] = useState(false)

  const [guardTool, setGuardTool] = useState('shell_exec')
  const [guardInput, setGuardInput] = useState('{"cmd":"ls -la"}')
  const [guardEvents, setGuardEvents] = useState<GuardEvent[]>([])
  const [spills, setSpills] = useState<SpillItem[]>([])
  const [compactions, setCompactions] = useState<CompactionItem[]>([])
  const [plans, setPlans] = useState<PlanItem[]>([])
  const [deliverables, setDeliverables] = useState<DeliverableItem[]>([])
  const [newPlanTitle, setNewPlanTitle] = useState('')
  const [newPlanSteps, setNewPlanSteps] = useState('')
  const [newDeliverableTitle, setNewDeliverableTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const addToast = useUIStore((s) => s.addToast)

  const loadAll = useCallback(async () => {
    try {
      const [pRes, gRes, sRes, cRes, plRes, dRes] = await Promise.all([
        sdk.client.get<{ profiles: HarnessProfile[] }>('/api/v1/harness/profiles'),
        sdk.client.get<{ events: GuardEvent[] }>('/api/v1/harness/guard/events?limit=20'),
        sdk.client.get<{ spills: SpillItem[] }>('/api/v1/harness/spills?limit=20'),
        sdk.client.get<{ compactions: CompactionItem[] }>('/api/v1/harness/compactions?limit=15'),
        sdk.client.get<{ plans: PlanItem[] }>('/api/v1/harness/plans'),
        sdk.client.get<{ deliverables: DeliverableItem[] }>('/api/v1/harness/deliverables'),
      ])
      const list = Array.isArray(pRes?.profiles) ? pRes.profiles : []
      setProfiles(list)
      const active = list.find((x) => x.name === selectedProfile) || list[0]
      if (active) {
        setGuardMode(active.guardMode)
        setSpillThreshold(active.spillThresholdChars)
        setMemoryScope(active.memoryScope)
        setPromptPatch(active.systemPromptPatch || '')
      }
      setGuardEvents(Array.isArray(gRes?.events) ? gRes.events : [])
      setSpills(Array.isArray(sRes?.spills) ? sRes.spills : [])
      setCompactions(Array.isArray(cRes?.compactions) ? cRes.compactions : [])
      setPlans(Array.isArray(plRes?.plans) ? plRes.plans : [])
      setDeliverables(Array.isArray(dRes?.deliverables) ? dRes.deliverables : [])
    } catch {
      // keep existing UI calm if offline
    }
  }, [selectedProfile])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const activeProfile = profiles.find((p) => p.name === selectedProfile) || profiles[0]

  const selectProfile = (name: string) => {
    setSelectedProfile(name)
    const next = profiles.find((p) => p.name === name)
    if (next) {
      setGuardMode(next.guardMode)
      setSpillThreshold(next.spillThresholdChars)
      setMemoryScope(next.memoryScope)
      setPromptPatch(next.systemPromptPatch || '')
    }
  }

  const savePatch = async () => {
    setBusy(true)
    try {
      await sdk.client.put(`/api/v1/harness/profiles/${encodeURIComponent(selectedProfile)}/patch`, {
        guardMode,
        spillThresholdChars: Number(spillThreshold) || 4000,
        memoryScope,
        systemPromptPatch: promptPatch,
      })
      addToast('success', `Saved patch for profile "${selectedProfile}"`)
      await loadAll()
    } catch (err: any) {
      addToast('error', err?.message || 'Failed to save profile patch')
    } finally {
      setBusy(false)
    }
  }

  const resetPatch = async () => {
    setBusy(true)
    try {
      await sdk.client.delete(`/api/v1/harness/profiles/${encodeURIComponent(selectedProfile)}/patch`)
      addToast('success', `Reset "${selectedProfile}" to base bundle`)
      await loadAll()
    } catch (err: any) {
      addToast('error', err?.message || 'Failed to reset patch')
    } finally {
      setBusy(false)
    }
  }

  const runGuardCheck = async () => {
    setBusy(true)
    try {
      let parsed: unknown = guardInput
      try {
        parsed = JSON.parse(guardInput)
      } catch {
        parsed = guardInput
      }
      const res = await sdk.client.post<{ decision: string; reasons: string[] }>('/api/v1/harness/guard/check', {
        toolName: guardTool,
        toolInput: parsed,
        profileName: selectedProfile,
      })
      addToast(res.decision === 'allow' ? 'success' : 'info', `Guard: ${res.decision}`)
      await loadAll()
    } catch (err: any) {
      addToast('error', err?.message || 'Guard denied tool invocation')
      await loadAll()
    } finally {
      setBusy(false)
    }
  }

  const deleteSpill = async (id: string) => {
    try {
      await sdk.client.delete(`/api/v1/harness/spills/${encodeURIComponent(id)}`)
      setSpills((prev) => prev.filter((s) => s.id !== id))
    } catch (err: any) {
      addToast('error', err?.message || 'Failed to delete spill')
    }
  }

  const createPlan = async () => {
    if (!newPlanTitle.trim()) return
    setBusy(true)
    try {
      const steps = newPlanSteps
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((title) => ({ title, status: 'pending' }))
      await sdk.client.post('/api/v1/harness/plans', { title: newPlanTitle.trim(), steps })
      setNewPlanTitle('')
      setNewPlanSteps('')
      await loadAll()
    } catch (err: any) {
      addToast('error', err?.message || 'Failed to create plan')
    } finally {
      setBusy(false)
    }
  }

  const toggleStep = async (plan: PlanItem, idx: number) => {
    const nextSteps = plan.steps.map((st, i) =>
      i === idx ? { ...st, status: st.status === 'done' ? 'pending' : 'done' } : st,
    )
    try {
      await sdk.client.patch(`/api/v1/harness/plans/${encodeURIComponent(plan.id)}`, { steps: nextSteps })
      await loadAll()
    } catch (err: any) {
      addToast('error', err?.message || 'Failed to update step')
    }
  }

  const createDeliverable = async () => {
    if (!newDeliverableTitle.trim()) return
    setBusy(true)
    try {
      await sdk.client.post('/api/v1/harness/deliverables', { title: newDeliverableTitle.trim(), kind: 'output' })
      setNewDeliverableTitle('')
      await loadAll()
    } catch (err: any) {
      addToast('error', err?.message || 'Failed to log deliverable')
    } finally {
      setBusy(false)
    }
  }

  const tabs: { id: HarnessTab; label: string; count?: number; icon: typeof Layers }[] = [
    { id: 'profiles', label: 'Profiles', count: profiles.length, icon: Layers },
    { id: 'guard', label: 'Guard', count: guardEvents.length, icon: Shield },
    { id: 'spills', label: 'Spills', count: spills.length, icon: Database },
    { id: 'compactions', label: 'Compaction', count: compactions.length, icon: Database },
    { id: 'plans', label: 'Plans & Outputs', count: plans.length + deliverables.length, icon: CheckSquare },
  ]

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">DeepSeek Harness Runtime (`dsh`-compatible)</h2>
          <p className="text-xs text-slate-500">
            Composable profile patches, unified tool guards, oversized output spill, structured compaction, and plan deliverables.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
                {typeof t.count === 'number' && (
                  <span className={`rounded px-1 text-[10px] ${active ? 'bg-white/20' : 'bg-white text-slate-600'}`}>
                    {t.count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {tab === 'profiles' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {profiles.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => selectProfile(p.name)}
                className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                  selectedProfile === p.name
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <div className="font-semibold">{p.label}</div>
                {p.hasUserPatch && <div className="text-[10px] opacity-80">patched</div>}
              </button>
            ))}
          </div>

          {activeProfile && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs text-slate-600">{activeProfile.description}</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-xs font-medium text-slate-700">
                  Guard Mode
                  <select
                    value={guardMode}
                    onChange={(e) => setGuardMode(e.target.value as 'strict' | 'balanced' | 'permissive')}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="strict">strict</option>
                    <option value="balanced">balanced</option>
                    <option value="permissive">permissive</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Spill Threshold (chars)
                  <input
                    type="number"
                    min={500}
                    max={100000}
                    value={spillThreshold}
                    onChange={(e) => setSpillThreshold(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Memory Scope
                  <select
                    value={memoryScope}
                    onChange={(e) => setMemoryScope(e.target.value as 'conversation' | 'workspace' | 'global' | 'none')}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="conversation">conversation</option>
                    <option value="workspace">workspace</option>
                    <option value="global">global</option>
                    <option value="none">none</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs font-medium text-slate-700">
                System Prompt Patch
                <textarea
                  rows={2}
                  value={promptPatch}
                  onChange={(e) => setPromptPatch(e.target.value)}
                  placeholder="Optional override layered on top of this bundle..."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void savePatch()}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Patch
                </button>
                <button
                  type="button"
                  disabled={busy || !activeProfile.hasUserPatch}
                  onClick={() => void resetPatch()}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  Reset to Base
                </button>
                <button
                  type="button"
                  onClick={() => setShowEffectiveJson((v) => !v)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                >
                  {showEffectiveJson ? 'Hide' : 'Show'} dump-config
                </button>
              </div>
              {showEffectiveJson && (
                <pre className="max-h-60 overflow-auto rounded-lg bg-slate-900 p-3 text-[11px] text-emerald-300">
                  {JSON.stringify(activeProfile, null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'guard' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className="min-w-[160px] flex-1 text-xs font-medium text-slate-700">
              Tool Name
              <input
                value={guardTool}
                onChange={(e) => setGuardTool(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="min-w-[220px] flex-[2] text-xs font-medium text-slate-700">
              Tool Input (JSON or text)
              <input
                value={guardInput}
                onChange={(e) => setGuardInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runGuardCheck()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" /> Test Guard
            </button>
          </div>
          <ul className="space-y-2">
            {guardEvents.length === 0 && <li className="text-xs text-slate-500">No guard checks recorded yet.</li>}
            {guardEvents.map((ev) => (
              <li key={ev.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {ev.toolName} <span className="font-normal text-slate-500">({ev.profileName})</span>
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      ev.decision === 'allow'
                        ? 'bg-emerald-100 text-emerald-700'
                        : ev.decision === 'deny'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {ev.decision}
                  </span>
                </div>
                <p className="mt-1 text-slate-600">{ev.reasons.join(' · ')}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'spills' && (
        <ul className="space-y-2">
          {spills.length === 0 && <li className="text-xs text-slate-500">No spilled tool outputs stored yet.</li>}
          {spills.map((s) => (
            <li key={s.id} className="rounded-lg border border-slate-200 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-slate-900">
                  {s.title || s.toolName || s.id}{' '}
                  <span className="font-mono text-[11px] font-normal text-slate-500">{s.handle}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void deleteSpill(s.id)}
                  className="text-slate-400 hover:text-red-600"
                  aria-label="Delete spill"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                {s.byteLength} bytes · {s.lineCount} lines
              </p>
              <pre className="mt-1.5 max-h-24 overflow-hidden rounded bg-slate-50 p-2 text-[11px] text-slate-700">
                {s.preview}
              </pre>
            </li>
          ))}
        </ul>
      )}

      {tab === 'compactions' && (
        <ul className="space-y-2">
          {compactions.length === 0 && <li className="text-xs text-slate-500">No thread compactions saved yet.</li>}
          {compactions.map((c) => (
            <li key={c.id} className="rounded-lg border border-slate-200 p-3 text-xs">
              <div className="font-semibold text-slate-900">
                {c.conversationId} · {c.sourceMessageCount} msgs ({c.sourceChars} chars)
              </div>
              {c.checkpoint?.goal && <p className="mt-1 text-slate-700"><b>Goal:</b> {c.checkpoint.goal}</p>}
              {c.checkpoint?.summary && <p className="mt-0.5 text-slate-600">{c.checkpoint.summary}</p>}
            </li>
          ))}
        </ul>
      )}

      {tab === 'plans' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">Run Plans</h3>
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input
                placeholder="Plan title"
                value={newPlanTitle}
                onChange={(e) => setNewPlanTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              />
              <textarea
                rows={2}
                placeholder="One step per line"
                value={newPlanSteps}
                onChange={(e) => setNewPlanSteps(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={busy || !newPlanTitle.trim()}
                onClick={() => void createPlan()}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Add Plan
              </button>
            </div>
            {plans.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{p.title}</span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                    {p.status}
                  </span>
                </div>
                <ul className="mt-2 space-y-1">
                  {p.steps.map((st, idx) => (
                    <li key={st.id}>
                      <button
                        type="button"
                        onClick={() => void toggleStep(p, idx)}
                        className="flex items-center gap-2 text-left text-xs text-slate-700 hover:text-slate-900"
                      >
                        <input type="checkbox" readOnly checked={st.status === 'done'} />
                        <span className={st.status === 'done' ? 'line-through opacity-60' : ''}>{st.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">Deliverables</h3>
            <div className="flex gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input
                placeholder="Deliverable title"
                value={newDeliverableTitle}
                onChange={(e) => setNewDeliverableTitle(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={busy || !newDeliverableTitle.trim()}
                onClick={() => void createDeliverable()}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                Log
              </button>
            </div>
            <ul className="space-y-1.5">
              {deliverables.length === 0 && <li className="text-xs text-slate-500">No deliverables logged yet.</li>}
              {deliverables.map((d) => (
                <li key={d.id} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  <div className="font-semibold text-slate-900">{d.title}</div>
                  {d.summary && <p className="text-slate-600">{d.summary}</p>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  )
}
