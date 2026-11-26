'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Brain,
  CheckSquare,
  Command,
  CornerDownLeft,
  CreditCard,
  Film,
  Link2,
  Loader2,
  MessageSquare,
  PhoneCall,
  Plus,
  Search,
  Settings2,
  Sun,
  Target,
  X,
} from 'lucide-react'
import { sdk } from '@/stores/auth'
import { useUIStore } from '@/stores/ui'

export const OPEN_COMMAND_PALETTE_EVENT = 'openagents:open-command-palette'

interface QuickActionItem {
  id: string
  kind: 'action'
  label: string
  subtitle: string
  href: string
  keywords: string[]
  icon: React.ElementType
}

interface QuickCreateItem {
  id: string
  kind: 'create-task' | 'create-memory'
  label: string
  subtitle: string
  payloadText: string
  icon: React.ElementType
}

interface ConversationHit {
  id: string
  title?: string | null
  updatedAt?: string
  createdAt?: string
}

interface MemoryHit {
  id: string
  type?: string
  content?: string
  summary?: string
  tags?: string[]
  updatedAt?: string
  createdAt?: string
}

type PaletteItem =
  | QuickActionItem
  | QuickCreateItem
  | {
      id: string
      kind: 'conversation'
      label: string
      subtitle: string
      href: string
      icon: React.ElementType
    }
  | {
      id: string
      kind: 'memory'
      label: string
      subtitle: string
      fullText: string
      memoryType: string
      href: string
      icon: React.ElementType
    }

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    id: 'action-chat',
    kind: 'action',
    label: 'New Chat',
    subtitle: 'Start a conversation with your agent',
    href: '/chat',
    keywords: ['chat', 'new', 'message', 'ask', 'agent'],
    icon: MessageSquare,
  },
  {
    id: 'action-phone',
    kind: 'action',
    label: 'Start Voice Call',
    subtitle: 'Talk live with your voice avatar',
    href: '/phone',
    keywords: ['phone', 'voice', 'call', 'talk', 'audio', 'avatar'],
    icon: PhoneCall,
  },
  {
    id: 'action-avatars',
    kind: 'action',
    label: 'Avatar Studio',
    subtitle: 'Create and customize multi-angle video avatars',
    href: '/avatars',
    keywords: ['avatar', 'studio', 'video', 'persona', 'portrait'],
    icon: Film,
  },
  {
    id: 'action-tasks',
    kind: 'action',
    label: 'Tasks',
    subtitle: 'View and launch autonomous tasks',
    href: '/tasks',
    keywords: ['tasks', 'todo', 'missions', 'queue', 'work'],
    icon: CheckSquare,
  },
  {
    id: 'action-goals',
    kind: 'action',
    label: 'Goals',
    subtitle: 'Track objectives and milestones',
    href: '/goals',
    keywords: ['goals', 'objectives', 'milestones', 'plan'],
    icon: Target,
  },
  {
    id: 'action-briefing',
    kind: 'action',
    label: 'Daily Briefing',
    subtitle: 'Review your morning priorities and updates',
    href: '/briefing',
    keywords: ['briefing', 'daily', 'morning', 'summary', 'digest'],
    icon: Sun,
  },
  {
    id: 'action-memory',
    kind: 'action',
    label: 'Memory',
    subtitle: 'Browse facts, notes, and summaries',
    href: '/memory',
    keywords: ['memory', 'facts', 'notes', 'knowledge', 'remember'],
    icon: Brain,
  },
  {
    id: 'action-billing',
    kind: 'action',
    label: 'Billing & Credits',
    subtitle: 'Manage subscription, usage, and credits',
    href: '/billing',
    keywords: ['billing', 'credits', 'plan', 'subscription', 'payment'],
    icon: CreditCard,
  },
  {
    id: 'action-config',
    kind: 'action',
    label: 'AI Models & Keys',
    subtitle: 'Configure LLM providers and API keys',
    href: '/settings/config',
    keywords: ['models', 'keys', 'api', 'settings', 'config', 'llm', 'openai', 'anthropic'],
    icon: Settings2,
  },
  {
    id: 'action-channels',
    kind: 'action',
    label: 'Channels',
    subtitle: 'Connect WhatsApp, Email, Telegram, and more',
    href: '/control/channels',
    keywords: ['channels', 'whatsapp', 'email', 'telegram', 'slack', 'integrations'],
    icon: Link2,
  },
]

function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return 1
  const t = target.toLowerCase()
  if (t === q) return 100
  if (t.startsWith(q)) return 85
  const idx = t.indexOf(q)
  if (idx !== -1) return 70 - Math.min(idx, 20)

  // Subsequence fuzzy match
  let qi = 0
  let consecutive = 0
  let score = 0
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      qi++
      consecutive++
      score += 4 + consecutive * 2
    } else {
      consecutive = 0
    }
  }
  return qi === q.length ? score : 0
}

function normalizeList<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[]
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    for (const key of ['items', 'data', 'memories', 'entries', 'conversations']) {
      if (Array.isArray(obj[key])) return obj[key] as T[]
    }
  }
  return []
}

function relativeTimeShort(iso?: string): string {
  if (!iso) return ''
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return ''
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (diffMin < 1) return 'just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  return `${Math.floor(diffHr / 24)}d ago`
}

export function CommandPaletteTrigger({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT))}
      className={
        className ??
        'inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] transition hover:border-[var(--tone-strong)]/30 hover:text-[var(--tone-strong)]'
      }
      title="Open Command Palette (Ctrl+K / Cmd+K)"
    >
      <Search className="h-3.5 w-3.5" />
      <span>Search…</span>
      <kbd className="rounded border border-[var(--border)] bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muted)]">
        ⌘K
      </kbd>
    </button>
  )
}

export function CommandPalette() {
  const router = useRouter()
  const addToast = useUIStore((s) => s.addToast)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [loadingLive, setLoadingLive] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [conversations, setConversations] = useState<ConversationHit[]>([])
  const [memories, setMemories] = useState<MemoryHit[]>([])
  const [inspectedMemory, setInspectedMemory] = useState<{ type: string; text: string } | null>(null)

  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const close = useCallback(() => {
    setOpen(false)
    setQuery('')
    setActiveIndex(0)
    setInspectedMemory(null)
  }, [])

  // Global keyboard shortcut (Ctrl+K / Cmd+K) + custom event listener
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((prev) => {
          if (prev) {
            setQuery('')
            setActiveIndex(0)
            setInspectedMemory(null)
            return false
          }
          return true
        })
      } else if (event.key === 'Escape') {
        setOpen((prev) => {
          if (!prev) return false
          setQuery('')
          setActiveIndex(0)
          setInspectedMemory(null)
          return false
        })
      }
    }

    const onCustomOpen = () => {
      setOpen(true)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen)
    }
  }, [])

  // Focus input & fetch live conversations + memories when opened
  useEffect(() => {
    if (!open) return
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 10)
    let cancelled = false
    setLoadingLive(true)

    void Promise.all([
      sdk.conversations.list().catch(() => []),
      sdk.client.get<unknown>('/api/v1/memory').catch(() => []),
    ]).then(([convsRaw, memsRaw]) => {
      if (cancelled) return
      setConversations(normalizeList<ConversationHit>(convsRaw).slice(0, 25))
      setMemories(normalizeList<MemoryHit>(memsRaw).slice(0, 30))
      setLoadingLive(false)
    })

    return () => {
      cancelled = true
      window.clearTimeout(focusTimer)
    }
  }, [open])

  // Parse quick-create prefixes: "task: <text>" or "remember: <text>"
  const parsedPrefix = useMemo(() => {
    const trimmed = query.trim()
    const taskMatch = /^task:\s*(.*)$/i.exec(trimmed)
    if (taskMatch) return { kind: 'task' as const, text: taskMatch[1].trim() }
    const memMatch = /^remember:\s*(.*)$/i.exec(trimmed)
    if (memMatch) return { kind: 'memory' as const, text: memMatch[1].trim() }
    return null
  }, [query])

  const sections = useMemo(() => {
    const q = query.trim()
    const result: Array<{ title: string; items: PaletteItem[] }> = []

    // 1. Quick Create section (prioritized at top when prefix matches)
    const createItems: QuickCreateItem[] = []
    if (parsedPrefix?.kind === 'task') {
      createItems.push({
        id: 'create-task-prefix',
        kind: 'create-task',
        label: parsedPrefix.text ? `Create task: "${parsedPrefix.text}"` : 'Create task… (type task description)',
        subtitle: 'POST /api/v1/tasks',
        payloadText: parsedPrefix.text,
        icon: Plus,
      })
    } else if (parsedPrefix?.kind === 'memory') {
      createItems.push({
        id: 'create-memory-prefix',
        kind: 'create-memory',
        label: parsedPrefix.text ? `Remember: "${parsedPrefix.text}"` : 'Remember… (type note to save)',
        subtitle: 'POST /api/v1/memory',
        payloadText: parsedPrefix.text,
        icon: Brain,
      })
    } else {
      const taskCreateScore = q ? fuzzyScore(q, 'create task new todo add task') : 1
      const memCreateScore = q ? fuzzyScore(q, 'remember save memory note') : 1
      if (!q || taskCreateScore > 0 || q.length >= 3) {
        createItems.push({
          id: 'create-task-quick',
          kind: 'create-task',
          label: q ? `Create task: "${q}"` : 'Create task…',
          subtitle: q ? 'Create a new task immediately' : 'Type "task: <text>" to quick-create',
          payloadText: q,
          icon: Plus,
        })
      }
      if (!q || memCreateScore > 0 || q.length >= 3) {
        createItems.push({
          id: 'create-memory-quick',
          kind: 'create-memory',
          label: q ? `Remember: "${q}"` : 'Save to memory…',
          subtitle: q ? 'Save this note to long-term memory' : 'Type "remember: <text>" to quick-save',
          payloadText: q,
          icon: Brain,
        })
      }
    }

    if (parsedPrefix && createItems.length > 0) {
      result.push({ title: 'Quick Create', items: createItems })
    }

    // 2. Quick Actions
    const matchedActions = QUICK_ACTIONS.map((action) => {
      const haystack = `${action.label} ${action.subtitle} ${action.keywords.join(' ')}`
      return { action, score: q ? fuzzyScore(q, haystack) : 1 }
    })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.action)

    if (matchedActions.length > 0 && !parsedPrefix) {
      result.push({ title: 'Quick Actions', items: matchedActions })
    }

    // 3. Recent Conversations (live search)
    const matchedConversations: PaletteItem[] = conversations
      .map((conv) => {
        const title = (conv.title || 'Untitled conversation').trim()
        return {
          conv,
          title,
          score: q ? fuzzyScore(q, title) : 1,
        }
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, q ? 8 : 5)
      .map(({ conv, title }) => ({
        id: `conv-${conv.id}`,
        kind: 'conversation',
        label: title,
        subtitle: relativeTimeShort(conv.updatedAt || conv.createdAt) || 'Recent conversation',
        href: `/chat?conversation=${encodeURIComponent(conv.id)}`,
        icon: MessageSquare,
      }))

    if (matchedConversations.length > 0 && !parsedPrefix) {
      result.push({ title: 'Conversations', items: matchedConversations })
    }

    // 4. Memories (live search)
    const matchedMemories: PaletteItem[] = memories
      .map((mem) => {
        const text = (mem.content || mem.summary || '').trim()
        const tags = Array.isArray(mem.tags) ? mem.tags.join(' ') : ''
        return {
          mem,
          text,
          score: q ? fuzzyScore(q, `${text} ${mem.type || ''} ${tags}`) : 1,
        }
      })
      .filter((entry) => entry.text.length > 0 && entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, q ? 8 : 4)
      .map(({ mem, text }) => ({
        id: `mem-${mem.id}`,
        kind: 'memory',
        label: text.length > 96 ? `${text.slice(0, 93)}…` : text,
        subtitle: [mem.type || 'memory', relativeTimeShort(mem.updatedAt || mem.createdAt)].filter(Boolean).join(' · '),
        fullText: text,
        memoryType: mem.type || 'memory',
        href: '/memory',
        icon: Brain,
      }))

    if (matchedMemories.length > 0 && !parsedPrefix) {
      result.push({ title: 'Memories', items: matchedMemories })
    }

    // Put Quick Create at bottom when no explicit prefix
    if (!parsedPrefix && createItems.length > 0) {
      result.push({ title: 'Quick Create', items: createItems })
    }

    return result
  }, [query, parsedPrefix, conversations, memories])

  const flatItems = useMemo(() => sections.flatMap((s) => s.items), [sections])

  useEffect(() => {
    setActiveIndex(0)
  }, [query, open])

  // Keep highlighted row visible when navigating with keyboard
  useEffect(() => {
    if (!open || !listRef.current) return
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-palette-idx="${activeIndex}"]`)
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open])

  const executeItem = useCallback(
    async (item: PaletteItem) => {
      if (submitting) return

      if (item.kind === 'action' || item.kind === 'conversation') {
        close()
        router.push(item.href)
        return
      }

      if (item.kind === 'memory') {
        if (inspectedMemory?.text === item.fullText) {
          close()
          router.push(item.href)
        } else {
          setInspectedMemory({ type: item.memoryType, text: item.fullText })
        }
        return
      }

      if (item.kind === 'create-task') {
        const text = item.payloadText.trim()
        if (!text) {
          setQuery('task: ')
          inputRef.current?.focus()
          return
        }
        setSubmitting(true)
        try {
          await sdk.client.post('/api/v1/tasks', {
            title: text,
            goal: text,
            description: 'Created from Command Palette',
          })
          addToast('success', `Task created: ${text}`)
          close()
        } catch {
          addToast('error', 'Could not create task')
        } finally {
          setSubmitting(false)
        }
        return
      }

      if (item.kind === 'create-memory') {
        const text = item.payloadText.trim()
        if (!text) {
          setQuery('remember: ')
          inputRef.current?.focus()
          return
        }
        setSubmitting(true)
        try {
          try {
            await sdk.client.post('/api/v1/memory', {
              type: 'fact',
              content: text,
              summary: text,
              tags: ['quick-capture'],
            })
          } catch {
            await sdk.memory.writeEvent({
              kind: 'note',
              summary: text,
              tags: ['quick-capture'],
            })
          }
          addToast('success', 'Saved to memory')
          close()
        } catch {
          addToast('error', 'Could not save to memory')
        } finally {
          setSubmitting(false)
        }
      }
    },
    [submitting, close, router, inspectedMemory, addToast],
  )

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (flatItems.length === 0) return
      setActiveIndex((prev) => (prev + 1) % flatItems.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (flatItems.length === 0) return
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const current = flatItems[activeIndex]
      if (current) void executeItem(current)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  if (!open) return null

  let runningIndex = 0

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-slate-950/60 px-4 pt-[12vh] backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        {/* Search Header */}
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-3.5">
          {submitting || loadingLive ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-rose-500" />
          ) : (
            <Search className="h-4 w-4 shrink-0 text-[var(--muted)]" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setInspectedMemory(null)
            }}
            onKeyDown={handleInputKeyDown}
            placeholder='Search actions, chats, memories… or type "task: …" / "remember: …"'
            className="w-full bg-transparent text-sm text-[var(--tone-strong)] placeholder:text-[var(--muted)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setInspectedMemory(null)
                inputRef.current?.focus()
              }}
              className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--tone-strong)]"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="hidden rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muted)] sm:inline-block">
            ESC
          </kbd>
        </div>

        {/* Memory Inspection Drawer (when a memory is selected to inspect) */}
        {inspectedMemory && (
          <div className="border-b border-[var(--border)] bg-[var(--surface-muted)]/70 px-4 py-3">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-500">
                <Brain className="h-3.5 w-3.5" /> Memory · {inspectedMemory.type}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    close()
                    router.push('/memory')
                  }}
                  className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-600"
                >
                  Open in Memory
                </button>
                <button
                  type="button"
                  onClick={() => setInspectedMemory(null)}
                  className="rounded-lg p-1 text-[var(--muted)] hover:text-[var(--tone-strong)]"
                  aria-label="Close memory preview"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <p className="max-h-32 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[var(--tone-strong)]">
              {inspectedMemory.text}
            </p>
          </div>
        )}

        {/* Results List */}
        <div ref={listRef} className="max-h-[55vh] overflow-y-auto p-2">
          {flatItems.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-[var(--muted)]">
              No matching commands, conversations, or memories.
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.title} className="mb-2 last:mb-0">
                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                  {section.title}
                </div>
                <div className="space-y-0.5">
                  {section.items.map((item) => {
                    const idx = runningIndex++
                    const isActive = idx === activeIndex
                    const Icon = item.icon
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-palette-idx={idx}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => void executeItem(item)}
                        disabled={submitting}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                          isActive
                            ? 'bg-rose-500/12 text-[var(--tone-strong)]'
                            : 'text-[var(--tone-default)] hover:bg-[var(--surface-muted)]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                              isActive
                                ? 'border-rose-500/40 bg-rose-500/15 text-rose-500'
                                : 'border-[var(--border)] bg-[var(--surface-muted)] text-[var(--muted)]'
                            }`}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-[var(--tone-strong)]">
                              {item.label}
                            </div>
                            <div className="truncate text-xs text-[var(--muted)]">{item.subtitle}</div>
                          </div>
                        </div>
                        {isActive && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                            <CornerDownLeft className="h-3 w-3" />
                            <span>{item.kind === 'memory' ? 'Inspect' : 'Open'}</span>
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface-muted)]/50 px-4 py-2 text-[11px] text-[var(--muted)]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-[var(--border)] bg-[var(--surface)] px-1 py-0.5 font-mono text-[10px]">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-[var(--border)] bg-[var(--surface)] px-1 py-0.5 font-mono text-[10px]">
                ↵
              </kbd>
              Select
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <Command className="h-3 w-3" />
            <span>Tip: type </span>
            <code className="rounded bg-[var(--surface)] px-1 py-0.5 text-[10px] text-[var(--tone-strong)]">
              task:
            </code>
            <span>or</span>
            <code className="rounded bg-[var(--surface)] px-1 py-0.5 text-[10px] text-[var(--tone-strong)]">
              remember:
            </code>
          </div>
        </div>
      </div>
    </div>
  )
}
