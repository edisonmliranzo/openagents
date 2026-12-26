'use client'
/* eslint-disable @next/next/no-img-element -- renders agent screenshots/data URLs from arbitrary origins */

import { useCallback, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import Link from 'next/link'
import { sdk } from '@/stores/auth'
import { useChatStore } from '@/stores/chat'
import { openArtifact } from '@/stores/canvas'
import type { DataLineageRecord, Message, MessageArtifact, MessageMeta } from '@openagents/shared'
import { Brain, Check, ChevronDown, ChevronRight, Columns, Copy, ExternalLink, FileText, Film, Globe, ImageIcon, Link2, Music4, Pencil, RotateCcw, ShieldAlert, ShieldCheck, ThumbsDown, ThumbsUp, Wrench, X } from 'lucide-react'
import { BranchButton } from '@/components/branch-button'
import { GenerativeUIWidget } from './GenerativeUIWidget'
import { MessageFeedbackRow } from './MessageFeedbackRow'
import { BrowserPreview } from './BrowserPreview'
import { WarRoomPanel } from './WarRoomPanel'

function formatLeakedToolDump(text: string): string {
  const trimmed = text.trim()
  const looksLeaked =
    /^External content warning for\s+[a-z0-9_.-]+:/i.test(trimmed) ||
    /^Tool result for\s+[a-z0-9_.-]+:/i.test(trimmed) ||
    /^\[SYSTEM TOOL (?:OBSERVATION|NOTICE|ERROR)/i.test(trimmed) ||
    (trimmed.includes('External content warning for ') && trimmed.includes('Tool result for '))

  if (!looksLeaked) return trimmed

  const cleaned = trimmed
    .replace(/External content warning for [^\n]+/gi, '')
    .replace(/\[SYSTEM TOOL [^\]]+\]/gi, '')
    .replace(/\[INSTRUCTION:[^\]]+\]/gi, '')
    .replace(/Tool result for [a-z0-9_.-]+:\s*/gi, '')
    .trim()

  const jsonMatch = cleaned.match(/\{[\s\S]*\}/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>
      const url = typeof parsed.url === 'string' ? parsed.url.trim() : ''
      const content =
        (typeof parsed.content === 'string' && parsed.content.trim()) ||
        (typeof parsed.text === 'string' && parsed.text.trim()) ||
        (typeof parsed.snippet === 'string' && parsed.snippet.trim()) ||
        ''

      if (content) {
        const sentences = content
          .split(/(?<=[.!?])\s+(?=[A-Z])/)
          .map((s) => s.trim())
          .filter(Boolean)
        const lead = sentences.slice(0, 2).join(' ')
        const bullets = sentences.slice(2, 9).map((b) => `- ${b}`)
        return [
          lead,
          bullets.length > 0 ? `\n**Key Details:**\n${bullets.join('\n')}` : '',
          url ? `\n**Source:** [${url}](${url})` : '',
        ]
          .filter(Boolean)
          .join('\n')
      }
    } catch {
      // Fall through to cleaned text
    }
  }

  return cleaned || trimmed
}

// Strip <think>/<thinking> blocks out of visible content and return them separately.
// Models use both variants — handle both.
function extractThinkingBlocks(raw: string): { thinking: string[]; visible: string } {
  const thinking: string[] = []
  // Match <think>...</think> AND <thinking>...</thinking> (case-insensitive, multiline)
  const stripped = raw
    .replace(/^(\[(?:BIG BRAIN REASONING|DOTS MoE ROUTER|GROK DEEPSEARCH MODE|HERMES-3 COGNITIVE STEER):[^\]]*\]\s*)+/gi, '')
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, (match: string) => {
      const inner = match.replace(/^<think(?:ing)?>/i, '').replace(/<\/think(?:ing)?>$/i, '')
      thinking.push(inner.trim())
      return ''
    })
    // Also strip any unclosed <think> block that might be mid-stream
    .replace(/<think(?:ing)?>[\s\S]*/gi, (match: string) => {
      const inner = match.replace(/^<think(?:ing)?>/i, '')
      if (inner.trim()) thinking.push(inner.trim())
      return ''
    })
    .trim()
  const visible = formatLeakedToolDump(stripped)
  return { thinking, visible }
}

function ThinkingBlock({ content }: { content: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="my-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[11px] font-semibold text-[var(--muted)] transition hover:text-[var(--tone-default)]"
      >
        <Brain size={12} className="shrink-0" />
        <span className="flex-1">Thinking</span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {open && (
        <pre className="border-t border-[var(--border)] px-3 py-2 text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--tone-soft)]">
          {content}
        </pre>
      )}
    </div>
  )
}

function formatClock(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function parseMetadata(metadata: Message['metadata'] | undefined): MessageMeta | null {
  if (!metadata) return null
  if (typeof metadata === 'string') {
    try {
      return JSON.parse(metadata) as MessageMeta
    } catch {
      return null
    }
  }
  return metadata
}

function artifactIcon(type: MessageArtifact['type']) {
  switch (type) {
    case 'image':
      return <ImageIcon size={13} />
    case 'video':
      return <Film size={13} />
    case 'audio':
      return <Music4 size={13} />
    case 'link':
      return <Link2 size={13} />
    default:
      return <FileText size={13} />
  }
}

function formatBytes(sizeBytes?: number) {
  if (!Number.isFinite(sizeBytes)) return null
  const value = Number(sizeBytes)
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

function ProgressCard({ metadata, isStreaming }: { metadata: MessageMeta | null; isStreaming: boolean }) {
  // Hidden by design: run progress internals are not shown to users.
  void metadata
  void isStreaming
  return null
}

const ARTIFACT_ID_PATTERNS = [
  /\/artifacts\/([A-Za-z0-9_-]{8,})/,
  /[?&]artifact(?:Id)?=([A-Za-z0-9_-]{8,})/,
  /artifact:\/\/([A-Za-z0-9_-]{8,})/,
]

/** Extract a Canvas-openable artifact id from a URL/href, if present. */
function artifactIdFromHref(href?: string | null): string | null {
  if (!href) return null
  for (const re of ARTIFACT_ID_PATTERNS) {
    const m = href.match(re)
    if (m) return m[1]
  }
  return null
}

/** Find artifact ids referenced in message text (links, `artifactId: x`, tool results). */
function artifactIdsFromText(text: string): string[] {
  const ids = new Set<string>()
  const global = [
    /\/artifacts\/([A-Za-z0-9_-]{8,})/g,
    /artifact:\/\/([A-Za-z0-9_-]{8,})/g,
    /"?artifact_?id"?\s*[:=]\s*"?([A-Za-z0-9_-]{8,})/gi,
  ]
  for (const re of global) {
    for (const m of text.matchAll(re)) ids.add(m[1])
  }
  return [...ids]
}

function artifactIdOf(artifact: MessageArtifact): string | null {
  const loose = artifact as MessageArtifact & { id?: string; artifactId?: string }
  return loose.artifactId || loose.id || artifactIdFromHref(artifact.url)
}

function ArtifactGallery({ artifacts }: { artifacts: MessageArtifact[] }) {
  if (artifacts.length === 0) return null
  return (
    <div className="mb-3 space-y-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#98a2b3]">Outputs</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {artifacts.map((artifact, index) => {
          const preview = artifact.previewUrl || artifact.url || null
          const sizeLabel = formatBytes(artifact.sizeBytes)
          return (
            <article
              key={`${artifact.name}-${artifact.type}-${index}`}
              className="overflow-hidden rounded-2xl border border-[#e4e7ec] bg-[#f9fafb] dark:border-[#2d3347] dark:bg-[#1a1f2e]"
            >
              {artifact.type === 'image' && preview && (
                // eslint-disable-next-line @next/next/no-img-element
                <div className="bg-black/5 dark:bg-black/20">
                  <img src={preview} alt={artifact.name || 'Generated agent image artifact'} className="max-h-[22rem] w-full object-contain" />
                </div>
              )}
              {artifact.type === 'video' && preview && (
                <video controls preload="metadata" className="max-h-[22rem] w-full bg-black object-contain">
                  <source src={preview} type={artifact.mimeType || 'video/mp4'} />
                </video>
              )}
              {artifact.type === 'audio' && preview && (
                <div className="border-b border-[#e4e7ec] bg-[#fcfcfd] px-3 py-3 dark:border-[#2d3347] dark:bg-[#141824]">
                  <audio controls preload="metadata" className="w-full">
                    <source src={preview} type={artifact.mimeType || 'audio/mpeg'} />
                  </audio>
                </div>
              )}
              <div className="p-3">
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 text-[#667085] dark:text-[#98a2b3]">{artifactIcon(artifact.type)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#101828] dark:text-white">{artifact.name}</p>
                    <p className="mt-1 text-[11px] text-[#667085] dark:text-[#98a2b3]">
                      {artifact.type}{sizeLabel ? ` • ${sizeLabel}` : ''}
                    </p>
                    {artifact.summary && (
                      <p className="mt-1 text-[11px] text-[#667085] dark:text-[#98a2b3]">{artifact.summary}</p>
                    )}
                  </div>
                </div>
                {artifact.url && (
                  <a
                    href={artifact.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 inline-flex items-center gap-1 rounded-full border border-[#e4e7ec] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#344054] transition hover:bg-[#f2f4f7] dark:border-[#2d3347] dark:bg-[#141824] dark:text-[#c9d1e0]"
                  >
                    <Link2 size={11} />
                    Open file
                  </a>
                )}
                {artifactIdOf(artifact) && (
                  <button
                    type="button"
                    onClick={() => openArtifact(artifactIdOf(artifact)!)}
                    className="ml-2 mt-3 inline-flex items-center gap-1 rounded-full border border-[#e4e7ec] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#344054] transition hover:bg-[#f2f4f7] dark:border-[#2d3347] dark:bg-[#141824] dark:text-[#c9d1e0]"
                  >
                    <Columns size={11} />
                    Open in Canvas
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}

function WorkflowCard({ metadata }: { metadata: MessageMeta | null }) {
  // Hidden by design: workflow step internals are not shown to users.
  void metadata
  return null
}

function roleLabel(role: Message['role']) {
  if (role === 'tool') return 'Tool'
  if (role === 'system') return 'System'
  if (role === 'user') return 'You'
  return 'OpenAgents'
}

interface CodeBlock {
  language?: string
  content: string
}

function extractCodeBlocks(text: string): CodeBlock[] {
  const blocks: CodeBlock[] = []
  const regex = /```([a-zA-Z0-9_-]+)?\n?([\s\S]*?)```/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) != null) {
    blocks.push({
      language: (match[1] ?? '').trim() || undefined,
      content: match[2].replace(/\n$/, ''),
    })
  }
  return blocks
}

function isHtmlSnippet(lang: string | undefined, content: string): boolean {
  const normalizedLang = (lang ?? '').trim().toLowerCase()
  if (normalizedLang === 'html' || normalizedLang === 'html-live') return true
  return /<!doctype\s+html/i.test(content) || /<html[\s>]/i.test(content)
}

function extractHtmlTitle(html: string, fallback: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const raw = match?.[1]?.replace(/\s+/g, ' ').trim()
  return raw ? raw.slice(0, 120) : fallback
}

function extractPublishableHtml(text: string): string | null {
  const blocks = extractCodeBlocks(text)
  const htmlBlock = blocks.find((b) => isHtmlSnippet(b.language, b.content))
  if (htmlBlock?.content.trim()) return htmlBlock.content
  if (/<!doctype\s+html/i.test(text) || /<html[\s>]/i.test(text)) {
    const startIdx = text.search(/<!doctype\s+html|<html[\s>]/i)
    if (startIdx >= 0) return text.slice(startIdx).trim()
  }
  return null
}

async function copyToClipboard(text: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  if (typeof document === 'undefined') return
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()
  document.execCommand('copy')
  document.body.removeChild(textarea)
}

export function MessageBubble({
  message,
  conversationId,
  messageIndex,
  isLast = false,
}: {
  message: Message
  conversationId?: string
  messageIndex?: number
  isLast?: boolean
}) {
  const isUser = message.role === 'user'
  const isStreaming = useChatStore((s) => s.isStreaming)
  const editAndResend = useChatStore((s) => s.editAndResend)
  const regenerateLast = useChatStore((s) => s.regenerateLast)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [vote, setVote] = useState<'up' | 'down' | null>(null)
  const { thinking, visible } = useMemo(
    () => extractThinkingBlocks(message.content ?? ''),
    [message.content],
  )
  const codeBlocks = useMemo(() => extractCodeBlocks(visible).map((b) => b.content), [visible])
  const parsedMetadata = useMemo(() => parseMetadata(message.metadata), [message.metadata])
  const artifacts = parsedMetadata?.artifacts ?? []
  const uiComponents = parsedMetadata?.uiComponents ?? []
  const pendingTool = parsedMetadata?.pendingTool

  /** Best-effort pretty-print of the tool arguments as they stream in. */
  const pendingToolArgs = useMemo(() => {
    if (!pendingTool?.args) return ''
    try {
      const parsed = JSON.parse(pendingTool.args)
      return Object.entries(parsed)
        .slice(0, 3)
        .map(([key, value]) => `${key}=${typeof value === 'string' ? value.slice(0, 40) : JSON.stringify(value)?.slice(0, 40)}`)
        .join(', ')
    } catch {
      // The JSON is incomplete while it streams — show the raw prefix.
      return pendingTool.args.slice(0, 60)
    }
  }, [pendingTool?.args])
  const referencedArtifactIds = useMemo(() => {
    const galleryIds = new Set(artifacts.map(artifactIdOf).filter(Boolean) as string[])
    return artifactIdsFromText(message.content ?? '').filter((id) => !galleryIds.has(id))
  }, [artifacts, message.content])
  const [copiedCodeIndex, setCopiedCodeIndex] = useState<number | null>(null)
  const [copiedAll, setCopiedAll] = useState(false)
  const [publishingKey, setPublishingKey] = useState<string | null>(null)
  const [publishedArtifacts, setPublishedArtifacts] = useState<Record<string, { url: string; copied: boolean }>>({})
  const [publishError, setPublishError] = useState<string | null>(null)
  const [lineage, setLineage] = useState<DataLineageRecord | null>(null)
  const [lineageOpen, setLineageOpen] = useState(false)
  const [lineageLoading, setLineageLoading] = useState(false)
  const [lineageError, setLineageError] = useState('')
  const canShowLineage = message.role === 'agent' && message.status !== 'streaming'
  const primaryPublishableHtml = useMemo(
    () => (message.role === 'agent' ? extractPublishableHtml(visible) : null),
    [message.role, visible],
  )

  const handlePublishHtml = useCallback(async (key: string, html: string) => {
    if (!html.trim() || publishingKey) return
    setPublishingKey(key)
    setPublishError(null)
    try {
      const title = extractHtmlTitle(html, `OpenAgents Artifact (${formatClock(message.createdAt)})`)
      const res = await sdk.client.post<{ slug: string; url: string; title: string }>(
        '/api/v1/artifacts/publish',
        { title, html },
      )
      if (res?.url) {
        let copied = false
        try {
          await copyToClipboard(res.url)
          copied = true
        } catch {
          copied = false
        }
        setPublishedArtifacts((prev) => ({ ...prev, [key]: { url: res.url, copied } }))
      }
    } catch (err: any) {
      setPublishError(err?.message ?? 'Failed to publish artifact.')
    } finally {
      setPublishingKey(null)
    }
  }, [message.createdAt, publishingKey])

  const tokenInfo = useMemo(() => {
    if (!message.metadata) return null
    try {
      const meta = typeof message.metadata === 'string' ? JSON.parse(message.metadata) : message.metadata
      return meta?.tokens ?? null
    } catch {
      return null
    }
  }, [message.metadata])

  const handleCopyBlock = useCallback(async (index: number, content: string) => {
    try {
      await copyToClipboard(content)
      setCopiedCodeIndex(index)
      window.setTimeout(
        () => setCopiedCodeIndex((current) => (current === index ? null : current)),
        1200,
      )
    } catch {
      setCopiedCodeIndex(null)
    }
  }, [])

  const handleCopyAll = useCallback(async () => {
    const combined = codeBlocks.join('\n\n')
    if (!combined.trim()) return
    try {
      await copyToClipboard(combined)
      setCopiedAll(true)
      window.setTimeout(() => setCopiedAll(false), 1200)
    } catch {
      setCopiedAll(false)
    }
  }, [codeBlocks])

  const handleToggleLineage = useCallback(async () => {
    if (lineageOpen) {
      setLineageOpen(false)
      return
    }
    setLineageOpen(true)
    if (lineage || lineageLoading) return
    setLineageLoading(true)
    setLineageError('')
    try {
      const result = await sdk.lineage.byMessage(message.id)
      setLineage(result)
      if (!result) setLineageError('No lineage recorded for this response.')
    } catch (error: any) {
      setLineageError(error?.message ?? 'Failed to load lineage.')
    } finally {
      setLineageLoading(false)
    }
  }, [lineage, lineageLoading, lineageOpen, message.id])

  // ── User bubble ──────────────────────────────────────────────────────────────
  if (isUser) {
    if (editing) {
      return (
        <div className="flex flex-col items-end gap-2">
          <div className="w-full max-w-[90%] sm:max-w-[75%] xl:max-w-[62%]">
            <textarea
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (draft.trim()) {
                    setEditing(false)
                    void editAndResend(message.id, draft)
                  }
                }
                if (e.key === 'Escape') setEditing(false)
              }}
              rows={Math.min(6, Math.max(2, draft.split('\n').length))}
              className="oa-composer w-full resize-none px-4 py-3 text-sm text-slate-800 outline-none dark:text-slate-100"
            />
            <div className="mt-1.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-full px-3 py-1.5 text-[12px] font-medium text-slate-500 transition hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!draft.trim() || isStreaming}
                onClick={() => {
                  setEditing(false)
                  void editAndResend(message.id, draft)
                }}
                className="oa-send-button rounded-full px-4 py-1.5 text-[12px] font-semibold"
              >
                Save & resend
              </button>
            </div>
          </div>
        </div>
      )
    }
    return (
      <div className="oa-message-enter group flex flex-col items-end gap-1.5">
        <div className="oa-bubble-user max-w-[90%] px-4 py-2.5 text-sm shadow-none sm:max-w-[75%] xl:max-w-[62%]">
          <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
        </div>
        <span className="oa-meta-row flex items-center gap-1.5 pr-1">
          {roleLabel(message.role)} · {formatClock(message.createdAt)}
          <button
            type="button"
            title="Edit & resend"
            onClick={() => {
              setDraft(message.content)
              setEditing(true)
            }}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-300 opacity-0 transition hover:bg-slate-100 hover:text-slate-600 group-hover:opacity-100 dark:hover:bg-slate-800"
          >
            <Pencil size={11} />
          </button>
        </span>
      </div>
    )
  }

  const isTool = message.role === 'tool'
  const isSystem = message.role === 'system'

  // ── Tool / System bubble (hidden from user chat) ─────────────────────────
  if (isTool || isSystem) {
    return null
  }

  // ── Agent bubble ─────────────────────────────────────────────────────────────
  return (
    <div className="oa-message-enter group flex flex-col items-start gap-1.5">
      <div className="w-full max-w-full xl:max-w-[92%]">
        {thinking.map((block, idx) => (
          <ThinkingBlock key={`thinking-${idx}`} content={block} />
        ))}

        <ProgressCard metadata={parsedMetadata} isStreaming={message.status === 'streaming'} />

        <WorkflowCard metadata={parsedMetadata} />

        <ArtifactGallery artifacts={artifacts} />

        {referencedArtifactIds.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {referencedArtifactIds.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => openArtifact(id)}
                className="inline-flex items-center gap-1 rounded-full border border-[#e4e7ec] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#344054] transition hover:bg-[#f2f4f7] dark:border-[#2d3347] dark:bg-[#141824] dark:text-[#c9d1e0]"
              >
                <Columns size={11} />
                Open artifact in Canvas
              </button>
            ))}
          </div>
        )}

        <div className="oa-bubble-agent px-4 py-3 text-[14px] leading-relaxed">
          {visible ? (
            (() => {
              let codeIdx = -1
              return (
                <>
                  {visible.includes('[WAR_ROOM:') && (
                    <WarRoomPanel agents={['Architect', 'DevOps', 'Frontend']} topic={visible.split('[WAR_ROOM:')[1].split(']')[0]} />
                  )}
                  {visible.includes('[BROWSER:') && (
                    <BrowserPreview sessionId={message.id} url={visible.split('[BROWSER:')[1].split(']')[0]} status="active" />
                  )}
                  <ReactMarkdown
                  components={{
                    p: ({ children }) => (
                      <p className="mb-2 text-[14px] leading-6 text-[#101828] dark:text-white">
                        {children}
                      </p>
                    ),
                    ul: ({ children }) => (
                      <ul className="mb-2 ml-5 list-disc space-y-1 text-[14px] leading-6 text-[#101828] dark:text-white">
                        {children}
                      </ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="mb-2 ml-5 list-decimal space-y-1 text-[14px] leading-6 text-[#101828] dark:text-white">
                        {children}
                      </ol>
                    ),
                    li: ({ children }) => (
                      <li className="text-[14px] leading-6 text-[#101828] dark:text-white">{children}</li>
                    ),
                    strong: ({ children }) => (
                      <strong className="font-semibold text-[#101828] dark:text-white">{children}</strong>
                    ),
                    em: ({ children }) => <em className="italic">{children}</em>,
                    h1: ({ children }) => (
                      <h1 className="mb-2 text-lg font-bold text-[#101828] dark:text-white">{children}</h1>
                    ),
                    h2: ({ children }) => (
                      <h2 className="mb-2 text-base font-bold text-[#101828] dark:text-white">{children}</h2>
                    ),
                    h3: ({ children }) => (
                      <h3 className="mb-1 text-sm font-bold text-[#101828] dark:text-white">{children}</h3>
                    ),
                    code: ({ children, className }) => {
                      const isBlock = className?.startsWith('language-')
                      if (!isBlock) {
                        return (
                          <code className="rounded bg-[#f2f4f7] px-1 py-0.5 font-mono text-[12px] text-[#101828] dark:bg-[#1e2433] dark:text-white">
                            {children}
                          </code>
                        )
                      }
                      codeIdx++
                      const currentIdx = codeIdx
                      const lang = (className ?? '').replace('language-', '') || 'code'
                      const content = String(children).replace(/\n$/, '')
                      const blockPublishKey = `block-${currentIdx}`
                      const isHtmlBlock = message.role === 'agent' && isHtmlSnippet(lang, content)
                      const publishedBlock = publishedArtifacts[blockPublishKey]
                      return (
                        <div className="my-2 overflow-hidden rounded-xl border border-[#e4e7ec] dark:border-[#2d3347]">
                          <div className="flex items-center justify-between gap-2 bg-[#f9fafb] px-3 py-1.5 dark:bg-[#1a1f2e]">
                            <span className="font-mono text-[10px] uppercase tracking-wide text-[#98a2b3]">
                              {lang}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {isHtmlBlock && (
                                publishedBlock ? (
                                  <a
                                    href={publishedBlock.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    title={publishedBlock.url}
                                    className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                                  >
                                    <Check size={10} />
                                    {publishedBlock.copied ? 'Live (URL copied)' : 'Open live'}
                                    <ExternalLink size={9} />
                                  </a>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={publishingKey !== null}
                                    onClick={() => void handlePublishHtml(blockPublishKey, content)}
                                    className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
                                  >
                                    <Globe size={10} />
                                    {publishingKey === blockPublishKey ? 'Publishing…' : 'Publish live'}
                                  </button>
                                )
                              )}
                              <button
                                type="button"
                                onClick={() => void handleCopyBlock(currentIdx, content)}
                                className="rounded-full border border-[#e4e7ec] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#667085] transition hover:bg-[#f2f4f7] dark:border-[#2d3347] dark:bg-[#1e2433] dark:text-[#98a2b3]"
                              >
                                {copiedCodeIndex === currentIdx ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                          </div>
                          {lang === 'react-live' ? (
                            <GenerativeUIWidget componentId={`${message.id}-${currentIdx}`} code={content} language="react" />
                          ) : lang === 'html-live' ? (
                            <GenerativeUIWidget componentId={`${message.id}-${currentIdx}`} code={content} language="html" />
                          ) : (
                            <pre className="overflow-x-auto bg-[#f9fafb] px-3 py-2 text-xs text-[#344054] dark:bg-[#141824] dark:text-[#c9d1e0]">
                              {content}
                            </pre>
                          )}
                        </div>
                      )
                    },
                    pre: ({ children }) => <>{children}</>,
                    a: ({ children, href }) => {
                      const artifactId = artifactIdFromHref(href)
                      if (artifactId) {
                        return (
                          <button
                            type="button"
                            onClick={() => openArtifact(artifactId)}
                            title="Open in Canvas"
                            className="inline-flex items-center gap-1 font-medium text-[#2563eb] underline underline-offset-2 hover:text-[#1d4ed8] dark:text-[#60a5fa]"
                          >
                            <Columns size={12} />
                            {children}
                          </button>
                        )
                      }
                      if (href && href.startsWith('/') && !href.startsWith('//')) {
                        // Internal app link: navigate in the same tab so the signed-in session is kept
                        return (
                          <Link href={href} className="font-medium text-[#2563eb] underline underline-offset-2 dark:text-[#60a5fa]">
                            {children}
                          </Link>
                        )
                      }
                      return (
                        <a href={href} target="_blank" rel="noreferrer" className="font-medium text-[#2563eb] underline underline-offset-2 dark:text-[#60a5fa]">
                          {children}
                        </a>
                      )
                    },
                  }}
                >
                  {visible.replace(/\[WAR_ROOM:.*?\]/g, '').replace(/\[BROWSER:.*?\]/g, '')}
                </ReactMarkdown>
              </>
              )
            })()
          ) : (
            <div className="flex items-center gap-1 py-1 text-[#98a2b3]">
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-current" />
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-current" />
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-current" />
            </div>
          )}
        </div>

        {/* Auto-memory pill, Web citations, & Multi-model Council comparison */}
        {(() => {
          const rawMeta = parsedMetadata as Record<string, any> | null
          const memoriesUsed = Array.isArray(rawMeta?.memoriesUsed) ? rawMeta.memoriesUsed : []
          const citations = Array.isArray(rawMeta?.citations) ? rawMeta.citations : []
          const council = rawMeta?.council && typeof rawMeta.council === 'object' ? rawMeta.council : null
          const redactedSecrets = typeof rawMeta?.redactedSecrets === 'number' ? rawMeta.redactedSecrets : 0
          const injectionFlagged = Boolean(rawMeta?.injectionFlagged)
          if (!memoriesUsed.length && !citations.length && !council && redactedSecrets <= 0 && !injectionFlagged) return null
          return (
            <div className="mt-2 space-y-2 px-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {memoriesUsed.length > 0 && (
                  <span
                    title={memoriesUsed.map((m: any) => m?.text || '').filter(Boolean).join('\n')}
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200/80 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
                  >
                    Used {memoriesUsed.length} {memoriesUsed.length === 1 ? 'memory' : 'memories'}
                  </span>
                )}
                {redactedSecrets > 0 && (
                  <span
                    title="AI Firewall automatically redacted sensitive secrets before sending this prompt."
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                  >
                    <ShieldCheck size={11} className="shrink-0" />
                    Shield: Redacted {redactedSecrets} {redactedSecrets === 1 ? 'secret' : 'secrets'}
                  </span>
                )}
                {injectionFlagged && (
                  <span
                    title="Prompt-Injection Guard flagged untrusted injection patterns in the input."
                    className="inline-flex items-center gap-1 rounded-full border border-amber-200/80 bg-amber-50/70 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                  >
                    <ShieldAlert size={11} className="shrink-0" />
                    Injection pattern flagged
                  </span>
                )}
                {council && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                    Council · {council.confidence ?? 'high'} confidence ({Array.isArray(council.models) ? council.models.length : 0} models)
                  </span>
                )}
              </div>
              {citations.length > 0 && (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-2.5 text-xs dark:border-slate-700/70 dark:bg-slate-900/50">
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Sources</p>
                  <div className="flex flex-wrap gap-1.5">
                    {citations.map((c: any) => (
                      <a
                        key={`${c.n}-${c.url}`}
                        href={c.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex max-w-[260px] items-center gap-1 truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <span className="shrink-0 font-bold text-blue-600 dark:text-blue-400">[{c.n}]</span>
                        <span className="truncate">{c.title || c.url}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
              {council && Array.isArray(council.models) && council.models.length > 0 && (
                <details className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-700/70 dark:bg-slate-900/40">
                  <summary className="cursor-pointer font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300">
                    Compare models ({council.models.length})
                  </summary>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {council.models.map((m: any, idx: number) => (
                      <div
                        key={`${m.model}-${idx}`}
                        className="rounded-lg border border-slate-200/80 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-800/70"
                      >
                        <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">{m.model}</p>
                        <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                          {m.answer}
                        </p>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )
        })()}

        {/* action row */}
        <div className="oa-meta-row mt-2 flex flex-wrap items-center gap-2 px-1">
          {isLast && message.status === 'done' && (
            <>
              <button
                type="button"
                onClick={() => void regenerateLast()}
                disabled={isStreaming}
                title="Regenerate response"
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent-strong)] disabled:opacity-40"
              >
                <RotateCcw size={11} />
                Regenerate
              </button>
              <button
                type="button"
                title="Good answer"
                onClick={() => {
                  setVote('up')
                  void sdk.agent.feedback(message.id, 'up').catch(() => undefined)
                }}
                className={vote === 'up' ? 'text-emerald-600' : 'transition hover:text-emerald-600'}
              >
                <ThumbsUp size={12} />
              </button>
              <button
                type="button"
                title="Not what I wanted"
                onClick={() => {
                  setVote('down')
                  void sdk.agent.feedback(message.id, 'down').catch(() => undefined)
                }}
                className={vote === 'down' ? 'text-red-500' : 'transition hover:text-red-500'}
              >
                <ThumbsDown size={12} />
              </button>
              {vote === 'down' && (
                <span className="text-[10px] text-slate-400">Noted — I&rsquo;ll adjust.</span>
              )}
            </>
          )}
          {canShowLineage && (
            <button
              type="button"
              onClick={() => void handleToggleLineage()}
              className="rounded-full px-2 py-0.5 transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent-strong)]"
            >
              Why this answer
            </button>
          )}
          {visible && (
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent('openagents:open-canvas', {
                    detail: {
                      title: `OpenAgents Artifact (${formatClock(message.createdAt)})`,
                      content: visible,
                    },
                  }),
                )
              }}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent-strong)]"
              title="Open this response in the Side-by-Side Split-Screen Artifact Canvas"
            >
              <Columns size={11} />
              Open in Canvas
            </button>
          )}
          {visible && (
            <button
              type="button"
              onClick={() => {
                try {
                  window.localStorage.setItem('openagents:compare_seed', visible.slice(0, 4000))
                } catch {
                  // ignore
                }
                window.location.href = '/compare'
              }}
              className="rounded-full px-2 py-0.5 transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent-strong)]"
              title="Compare this answer with another model"
            >
              Compare
            </button>
          )}
          {codeBlocks.length > 0 && (
            <button
              type="button"
              onClick={() => void handleCopyAll()}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent-strong)]"
            >
              <Copy size={11} />
              {copiedAll ? 'Copied' : codeBlocks.length > 1 ? 'Copy all code' : 'Copy code'}
            </button>
          )}
          {primaryPublishableHtml && (
            publishedArtifacts['msg'] ? (
              <a
                href={publishedArtifacts['msg'].url}
                target="_blank"
                rel="noreferrer"
                title={publishedArtifacts['msg'].url}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
              >
                <Check size={11} />
                {publishedArtifacts['msg'].copied ? 'Published (copied)' : 'Open live'}
                <ExternalLink size={10} />
              </a>
            ) : (
              <button
                type="button"
                disabled={publishingKey !== null}
                onClick={() => void handlePublishHtml('msg', primaryPublishableHtml)}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                title="Publish this HTML artifact to a live public link"
              >
                <Globe size={11} />
                {publishingKey === 'msg' ? 'Publishing…' : 'Publish live'}
              </button>
            )
          )}
          {publishError && (
            <span className="text-[11px] text-red-500">{publishError}</span>
          )}
          {conversationId && messageIndex !== undefined && (
            <BranchButton
              sessionId={conversationId}
              messageIndex={messageIndex}
            />
          )}
          {tokenInfo && (
            <span className="ml-auto text-[10px] text-[#c0c7d4] dark:text-[#4a5270]" title={`in: ${tokenInfo.inputTokens} / out: ${tokenInfo.outputTokens}${tokenInfo.durationMs ? ` / ${(tokenInfo.durationMs / 1000).toFixed(1)}s` : ''}`}>
              {tokenInfo.totalTokens >= 1000
                ? `${(tokenInfo.totalTokens / 1000).toFixed(1)}k`
                : tokenInfo.totalTokens}{' '}tokens
            </span>
          )}
        </div>

        {lineageOpen && (
          <div className="mt-2 rounded-lg border border-[#e4e7ec] bg-[#f9fafb] p-3 text-xs text-[#667085] dark:border-[#2d3347] dark:bg-[#1a1f2e] dark:text-[#98a2b3]">
            {lineageLoading && <p>Loading lineage...</p>}
            {!lineageLoading && lineageError && (
              <p className="text-amber-600 dark:text-amber-400">{lineageError}</p>
            )}
            {!lineageLoading && lineage && (
              <div className="space-y-1.5">
                <p className="font-semibold text-[#344054] dark:text-[#c9d1e0]">Source: {lineage.source}</p>
                <p>Memory files: {lineage.memoryFiles.length > 0 ? lineage.memoryFiles.join(', ') : 'none'}</p>
                <p>
                  Tools:{' '}
                  {lineage.tools.length > 0
                    ? lineage.tools.map((t) => `${t.toolName} (${t.status})`).join(', ')
                    : 'none'}
                </p>
                <p>External sources: {lineage.externalSources.length > 0 ? lineage.externalSources.join(', ') : 'none'}</p>
                {lineage.notes.length > 0 && <p>Notes: {lineage.notes.join(' | ')}</p>}
              </div>
            )}
          </div>
        )}
      </div>

      {pendingTool?.tool && (
        <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] text-indigo-200">
          <Wrench size={11} className="shrink-0" />
          <span className="font-medium">{pendingTool.tool}</span>
          {pendingToolArgs && (
            <span className="truncate font-mono text-[10px] opacity-80">{pendingToolArgs}</span>
          )}
        </div>
      )}

      {conversationId && message.status !== 'streaming' && (
        <MessageFeedbackRow
          messageId={message.id}
          conversationId={conversationId}
          role={message.role}
        />
      )}

      {uiComponents.map((component) => (
        <GenerativeUIWidget
          key={component.id || component.name}
          componentId={component.id || component.name}
          code={component.code}
          language={component.language}
        />
      ))}

      <span className="oa-meta-row flex items-center gap-1.5 pl-0.5">
        <span className="oa-brand-badge inline-flex h-3.5 w-3.5 items-center justify-center rounded-[5px] text-[7px] font-bold text-white">OA</span>
        {roleLabel(message.role)} · {formatClock(message.createdAt)}
        {typeof (parsedMetadata as { confidence?: unknown } | undefined)?.confidence === 'number' && (
          <span
            title="The agent's own confidence in this answer"
            className={
              ((parsedMetadata as { confidence: number }).confidence >= 75)
                ? 'rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300'
                : ((parsedMetadata as { confidence: number }).confidence >= 50)
                  ? 'rounded-full bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-600 dark:bg-amber-500/15 dark:text-amber-300'
                  : 'rounded-full bg-red-50 px-1.5 py-0.5 text-[9px] font-semibold text-red-600 dark:bg-red-500/15 dark:text-red-300'
            }
          >
            {(parsedMetadata as { confidence: number }).confidence}% sure
          </span>
        )}
      </span>
    </div>
  )
}
