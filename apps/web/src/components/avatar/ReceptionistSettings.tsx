'use client'

import { useEffect, useState } from 'react'
import { Check, Copy, Download, Loader2, RefreshCw } from 'lucide-react'
import { sdk } from '@/stores/auth'

export interface LibraryDoc {
  id: string
  title: string
  chunkCount?: number
}

export interface ReceptionistFields {
  documentIds: string[]
  captureLeads: boolean
  leadInstruction: string
  webhookUrl: string
  bookingUrl: string
}

interface Lead {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  intent: string | null
  createdAt: string
}

/** AI receptionist section inside the Share panel: knowledge, lead capture, notifications, embed, leads list. */
export function ReceptionistSettings({
  avatarId,
  slug,
  enabled,
  value,
  docs,
  onChange,
}: {
  avatarId: string
  slug: string
  enabled: boolean
  value: ReceptionistFields
  docs: LibraryDoc[]
  onChange: (patch: Partial<ReceptionistFields>) => void
}) {
  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [loadingLeads, setLoadingLeads] = useState(false)
  const [copied, setCopied] = useState(false)

  const origin = typeof window !== 'undefined' && !/localhost|127\.0\.0\.1/.test(window.location.host) ? window.location.origin : 'https://openagents.us'
  const embedCode = `<script src="${origin}/widget.js" data-avatar="${slug || 'your-slug'}"></script>`

  async function loadLeads() {
    setLoadingLeads(true)
    try {
      const out = await sdk.client.get<{ leads: Lead[] }>(`/api/v1/avatars/${avatarId}/share/leads`)
      setLeads(out.leads || [])
    } catch {
      setLeads([])
    } finally {
      setLoadingLeads(false)
    }
  }

  useEffect(() => {
    setLeads(null)
    if (value.captureLeads) void loadLeads()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avatarId, value.captureLeads])

  function downloadCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const rows = [['createdAt', 'name', 'email', 'phone', 'intent'].join(',')]
    for (const l of leads || []) rows.push([l.createdAt, l.name, l.email, l.phone, l.intent].map(esc).join(','))
    const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `leads-${slug || avatarId}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const toggleDoc = (id: string) =>
    onChange({ documentIds: value.documentIds.includes(id) ? value.documentIds.filter((d) => d !== id) : [...value.documentIds, id] })

  return (
    <div className="space-y-3 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">AI receptionist</div>

      <div>
        <span className="font-medium text-slate-700">Knowledge</span>
        <p className="text-slate-500">Answers come from these library documents.</p>
        {docs.length === 0 ? (
          <p className="mt-1 text-slate-400">No library documents yet. Upload some in your workspace Library.</p>
        ) : (
          <div className="mt-1 max-h-32 space-y-1 overflow-y-auto">
            {docs.map((d) => (
              <label key={d.id} className="flex items-center gap-2 text-slate-700">
                <input type="checkbox" checked={value.documentIds.includes(d.id)} onChange={() => toggleDoc(d.id)} />
                <span className="truncate">{d.title}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="flex items-center gap-2 font-medium text-slate-700">
          <input type="checkbox" checked={value.captureLeads} onChange={(e) => onChange({ captureLeads: e.target.checked })} />
          Capture leads
        </label>
        {value.captureLeads && (
          <>
            <input
              value={value.leadInstruction}
              onChange={(e) => onChange({ leadInstruction: e.target.value })}
              maxLength={500}
              placeholder="Ask for name, email, and what they need"
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none"
            />
            <input
              value={value.webhookUrl}
              onChange={(e) => onChange({ webhookUrl: e.target.value })}
              maxLength={500}
              placeholder="Webhook URL (optional, https://…)"
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none"
            />
            <p className="text-slate-400">New leads are POSTed to the webhook and sent to your linked Telegram, if any.</p>
          </>
        )}
      </div>

      <label className="block space-y-1">
        <span className="font-medium text-slate-700">Booking link (Calendly / Cal.com)</span>
        <input
          type="url"
          value={value.bookingUrl}
          onChange={(e) => onChange({ bookingUrl: e.target.value })}
          maxLength={300}
          placeholder="https://cal.com/your-name/intro"
          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 outline-none"
        />
        <p className="text-slate-400">Optional https:// link shown as a &ldquo;Book a Call&rdquo; button on your public avatar &amp; widget.</p>
      </label>

      {enabled && slug && (
        <div>
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-700">Embed on your website</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(embedCode)
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              }}
              className="inline-flex items-center gap-1 text-rose-600 hover:underline"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy embed code
            </button>
          </div>
          <code className="mt-1 block break-all rounded-lg bg-slate-900 px-2.5 py-2 font-mono text-[11px] text-slate-100">{embedCode}</code>
        </div>
      )}

      {value.captureLeads && (
        <div>
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-700">Leads {leads ? `(${leads.length})` : ''}</span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => void loadLeads()} className="text-slate-500 hover:text-slate-800" aria-label="Refresh leads">
                {loadingLeads ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              </button>
              {!!leads?.length && (
                <button type="button" onClick={downloadCsv} className="inline-flex items-center gap-1 text-rose-600 hover:underline">
                  <Download className="h-3.5 w-3.5" /> CSV
                </button>
              )}
            </div>
          </div>
          {leads && leads.length === 0 && <p className="mt-1 text-slate-400">No leads yet.</p>}
          {!!leads?.length && (
            <ul className="mt-1 max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">
              {leads.map((l) => (
                <li key={l.id} className="px-2.5 py-1.5">
                  <div className="flex justify-between gap-2">
                    <span className="truncate font-medium text-slate-800">{l.name || l.email || l.phone}</span>
                    <span className="shrink-0 text-slate-400">{new Date(l.createdAt).toLocaleDateString()}</span>
                  </div>
                  <div className="truncate text-slate-500">{[l.email, l.phone].filter(Boolean).join(' · ')}</div>
                  {l.intent && <div className="truncate text-slate-500">{l.intent}</div>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

export default ReceptionistSettings
