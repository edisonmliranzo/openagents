'use client'

import clsx from 'clsx'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  Bell,
  BookOpen,
  Bot,
  Brain,
  ChevronDown,
  Download,
  FileText,
  FlaskConical,
  GitBranch,
  Globe,
  History,
  DollarSign,
  Key,
  Link2,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  Moon,
  Play,
  RefreshCw,
  Search,
  ScrollText,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Server,
  Terminal,
  Users,
  Wrench,
  X,
  Zap,
} from 'lucide-react'
import { sdk, useAuthStore } from '@/stores/auth'
import type { Notification, UserSettings } from '@openagents/shared'
import { LiveAvatar } from '@/components/chat/LiveAvatar'
import { LABS_LINKS, useLabsEnabled } from '@/components/dashboard/labs'
import { ComingSoonGate } from '@/components/dashboard/ComingSoonGate'
import { CommandPalette } from '@/components/dashboard/CommandPalette'
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard'
import { InstallPrompt } from '@/components/pwa/InstallPrompt'
import { VerifyEmailBanner } from '@/components/dashboard/VerifyEmailBanner'
import { installErrorReporting } from '@/lib/errorReporting'

if (typeof window !== 'undefined') {
  try {
    installErrorReporting()
  } catch {
    // ignore
  }
}

interface AppShellProps {
  children: React.ReactNode
}

interface NavItem {
  label: string
  href: string
  icon: React.ElementType
}

interface NavGroup {
  title: string
  items: NavItem[]
}

const PRIMARY_NAV_GROUPS: NavGroup[] = [
  {
    title: 'Workspace',
    items: [
      { label: 'Chat', href: '/chat', icon: MessageSquare },
      { label: 'Search History', href: '/search', icon: Search },
      { label: 'Voice Calls & Avatars', href: '/phone', icon: Mic },
      { label: 'Avatar Studio (Video)', href: '/avatars', icon: Sparkles },
      { label: 'Sessions History', href: '/sessions', icon: History },
      { label: 'Tasks', href: '/tasks', icon: Play },
      { label: 'Approvals', href: '/approvals', icon: ShieldAlert },
      { label: 'Leaderboard', href: '/leaderboard', icon: Activity },
      { label: 'API Playground', href: '/playground', icon: Terminal },
    ],
  },
  {
    title: 'Setup & Settings',
    items: [
      { label: 'AI Models & Keys', href: '/settings/config', icon: Settings2 },
      { label: 'Voice Settings', href: '/settings/voice', icon: Mic },
      { label: 'Channels (WA / Email)', href: '/control/channels', icon: Link2 },
      { label: 'Support & Help', href: '/support', icon: BookOpen },
      { label: 'Terms & Conditions', href: '/terms', icon: FileText },
    ],
  },
]

const LABS_NAV_GROUP: NavGroup = {
  title: 'Labs',
  items: [
    { label: 'Get Started', href: '/settings/get-started', icon: Sparkles },
    ...LABS_LINKS.map((link) => ({ label: link.label, href: link.href, icon: FlaskConical })),
  ],
}

const BASE_NAV_GROUPS: NavGroup[] = PRIMARY_NAV_GROUPS

const CHAT_CONTROL_NAV_GROUPS: NavGroup[] = [
  {
    title: 'Chat',
    items: [
      { label: 'Chat', href: '/chat', icon: MessageSquare },
      { label: 'Voice Calls & Avatars', href: '/phone', icon: Mic },
    ],
  },
  {
    title: 'Control',
    items: [
      { label: 'Overview', href: '/control/overview', icon: Activity },
      { label: 'Sessions', href: '/sessions', icon: FileText },
      { label: 'Search', href: '/search', icon: Search },
      { label: 'Approvals', href: '/approvals', icon: ShieldAlert },
      { label: 'Channels', href: '/control/channels', icon: Link2 },
      { label: 'Usage', href: '/control/usage', icon: Activity },
      { label: 'Cron Jobs', href: '/control/cron-jobs', icon: Bell },
    ],
  },
  {
    title: 'Quick Links',
    items: [
      { label: 'Memory', href: '/memory', icon: Brain },
      { label: 'API Keys', href: '/control/apikeys', icon: Key },
      { label: 'Docs', href: '/docs', icon: BookOpen },
    ],
  },
]

const THEME_STORAGE_KEY = 'openagents.dashboard.theme'
const BEGINNER_MODE_NAV_HREFS = new Set([
  '/settings/get-started',
  '/chat',
  '/control/repair',
  '/settings/config',
  '/settings/doctor',
  '/docs',
])

function isActivePath(current: string, href: string) {
  if (href === '/') return current === href
  return current === href || current.startsWith(`${href}/`)
}

function UserInitials({ name, email }: { name?: string | null; email?: string | null }) {
  const value = name ?? email ?? '?'
  const parts = value.split(/[\s@.]/).filter(Boolean)
  const initials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : value.slice(0, 2).toUpperCase()

  return (
    <div className="oa-brand-badge flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">
      {initials}
    </div>
  )
}

function relativeTime(iso: string) {
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return 'n/a'
  const deltaMin = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (deltaMin < 1) return 'just now'
  if (deltaMin < 60) return `${deltaMin}m ago`
  const deltaHours = Math.floor(deltaMin / 60)
  if (deltaHours < 24) return `${deltaHours}h ago`
  return `${Math.floor(deltaHours / 24)}d ago`
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname()
  const router = useRouter()
  const hydrated = useAuthStore((s) => s.hydrated)
  const user = useAuthStore((s) => s.user)
  const accessToken = useAuthStore((s) => s.accessToken)
  const syncUser = useAuthStore((s) => s.syncUser)
  const logout = useAuthStore((s) => s.logout)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false)
  const [isNotificationsLoading, setIsNotificationsLoading] = useState(false)
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false)
  const [labsEnabled, setLabsEnabled] = useLabsEnabled()
  const [routeSearch, setRouteSearch] = useState('')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [userSettings, setUserSettings] = useState<UserSettings | null>(null)
  const notifRef = useRef<HTMLDivElement | null>(null)
  const profileSyncedRef = useRef(false)
  const isOwnerUser = (user?.role ?? '').toLowerCase() === 'owner'
  const isChatControlRoute = pathname === '/chat'
  const appVersion = process.env.NEXT_PUBLIC_APP_VERSION ?? 'v0.1.0'

  useEffect(() => {
    const handleOpenSidebar = () => setIsMobileNavOpen(true)
    window.addEventListener('openagents:open-sidebar', handleOpenSidebar)
    return () => window.removeEventListener('openagents:open-sidebar', handleOpenSidebar)
  }, [])

  const navGroups = useMemo<NavGroup[]>(() => {
    if (isChatControlRoute) return CHAT_CONTROL_NAV_GROUPS
    const groups: NavGroup[] = [...BASE_NAV_GROUPS]
    if (labsEnabled) groups.push(LABS_NAV_GROUP)
    if (isOwnerUser) {
      groups.push({
        title: 'Creator',
        items: [{ label: 'Admin', href: '/control/admin', icon: ShieldCheck }],
      })
    }
    return groups
  }, [isChatControlRoute, isOwnerUser, labsEnabled])

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
      if (stored === 'dark') {
        setTheme('dark')
      }
    } catch {
      // Ignore storage failures and keep light mode.
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const isDark = theme === 'dark'
    root.classList.toggle('theme-dark', isDark)
    root.classList.toggle('dark', isDark)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Ignore storage failures.
    }
  }, [theme])

  useEffect(() => {
    if (!hydrated) return
    if (!accessToken) router.replace('/login')
  }, [hydrated, accessToken, router])

  useEffect(() => {
    profileSyncedRef.current = false
  }, [accessToken])

  useEffect(() => {
    if (!hydrated || !accessToken || profileSyncedRef.current) return
    profileSyncedRef.current = true
    if (typeof syncUser === 'function') {
      void syncUser()
    }
  }, [hydrated, accessToken, syncUser])

  const loadNotifications = useCallback(async () => {
    if (!accessToken) return
    setIsNotificationsLoading(true)
    try {
      const list = await sdk.notifications.list()
      setNotifications(list)
    } catch {
      // ignore
    } finally {
      setIsNotificationsLoading(false)
    }
  }, [accessToken])

  useEffect(() => {
    if (!hydrated || !accessToken) return
    void loadNotifications()

    const id = window.setInterval(() => {
      void loadNotifications()
    }, 60_000)

    return () => window.clearInterval(id)
  }, [hydrated, accessToken, loadNotifications])

  useEffect(() => {
    if (!hydrated || !accessToken) return
    let cancelled = false
    const refreshSettings = () => {
      void sdk.users.getSettings()
        .then((settings) => {
          if (!cancelled) {
            setUserSettings(settings)
          }
        })
        .catch(() => {
          if (!cancelled) {
            setUserSettings(null)
          }
        })
    }

    refreshSettings()
    window.addEventListener('focus', refreshSettings)
    window.addEventListener('openagents:settings-updated', refreshSettings as EventListener)

    return () => {
      cancelled = true
      window.removeEventListener('focus', refreshSettings)
      window.removeEventListener('openagents:settings-updated', refreshSettings as EventListener)
    }
  }, [hydrated, accessToken, pathname])

  useEffect(() => {
    if (!isNotificationsOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (!notifRef.current) return
      if (!notifRef.current.contains(event.target as Node)) {
        setIsNotificationsOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [isNotificationsOpen])

  useEffect(() => {
    setIsMobileNavOpen(false)
  }, [pathname])

  const unreadNotifications = useMemo(
    () => notifications.filter((notification) => !notification.read).length,
    [notifications],
  )
  const beginnerMode = userSettings?.beginnerMode ?? false
  const visibleNavGroups = useMemo<NavGroup[]>(() => {
    if (beginnerMode) {
      return navGroups
        .map((group) => ({
          ...group,
          items: group.items.filter(
            (item) => BEGINNER_MODE_NAV_HREFS.has(item.href) || isActivePath(pathname, item.href),
          ),
        }))
        .filter((group) => group.items.length > 0)
    }
    return navGroups
  }, [beginnerMode, navGroups, pathname])
  const allNavItems = useMemo(() => navGroups.flatMap((group) => group.items), [navGroups])
  const matchingRoute = useMemo(() => {
    const query = routeSearch.trim().toLowerCase()
    if (!query) return null
    return allNavItems.find((item) => item.label.toLowerCase().includes(query)) ?? null
  }, [allNavItems, routeSearch])

  const activeRouteLabel =
    allNavItems.find((item) => isActivePath(pathname, item.href))
      ?.label ?? 'Control'

  async function handleSignOut() {
    if (typeof logout !== 'function') return
    if (isSigningOut) return
    setIsSigningOut(true)
    try {
      await logout()
      router.push('/login')
    } finally {
      setIsSigningOut(false)
    }
  }

  async function handleMarkNotificationRead(id: string) {
    setNotifications((prev) =>
      prev.map((notification) =>
        notification.id === id ? { ...notification, read: true } : notification,
      ),
    )
    try {
      await sdk.notifications.markRead(id)
    } catch {
      // Keep optimistic update for smoother UX.
    }
  }

  async function handleMarkAllRead() {
    setNotifications((prev) => prev.map((notification) => ({ ...notification, read: true })))
    try {
      await sdk.notifications.markAllRead()
    } catch {
      // Keep optimistic update for smoother UX.
    }
  }

  function handleRouteSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || !matchingRoute) return
    router.push(matchingRoute.href)
    setRouteSearch('')
  }

  if (!hydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--background)]">
        <div className="flex flex-col items-center gap-4">
          <div className="oa-brand-badge flex h-10 w-10 items-center justify-center rounded-xl">
            <Activity size={20} className="text-white" />
          </div>
          <div className="flex gap-1.5">
            <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
            <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
            <span className="typing-dot h-2 w-2 rounded-full bg-[var(--accent)]" />
          </div>
        </div>
      </div>
    )
  }

  if (!accessToken) return null

  if (isChatControlRoute) {
    // Muse-style chat owns its own 3-pane layout (icon rail + chats + activity).
    // AppShell stays out of the way and renders the chat full-bleed.
    return (
      <div className="dashboard-theme relative min-h-[100dvh] bg-[#f7f8fb] dark:bg-[#0f1117]">
        <main className="h-[100dvh] min-h-[100dvh] overflow-hidden">{children}</main>
        <OnboardingWizard />
        <InstallPrompt />
        <CommandPalette />
      </div>
    )
  }


  return (
    <div className="dashboard-theme relative min-h-[100dvh]">
      {isMobileNavOpen && (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setIsMobileNavOpen(false)}
          className="fixed inset-0 z-40 bg-[var(--overlay)] backdrop-blur-[3px] md:hidden"
        />
      )}

      <div className="flex w-full">
        <aside
          className={clsx(
            'fixed inset-y-0 left-0 z-50 flex w-[min(84vw,280px)] flex-col border-r border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] px-3 pb-[max(16px,env(safe-area-inset-bottom))] pt-[max(16px,env(safe-area-inset-top))] transition-transform duration-200 md:sticky md:top-0 md:h-[100dvh] md:w-[226px] md:z-10 md:translate-x-0',
            isMobileNavOpen ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          <div className="mb-4 flex items-center gap-3 px-2">
            <div className="oa-brand-badge flex h-9 w-9 items-center justify-center rounded-xl text-xs font-bold text-white">
              OA
            </div>
            <div className="min-w-0">
              <p className="truncate font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--tone-soft)] dark:text-[var(--tone-soft)]">
                Control
              </p>
              <p className="truncate text-[13px] font-semibold text-[var(--tone-strong)] dark:text-[var(--tone-inverse)]">
                OpenAgents
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsMobileNavOpen(false)}
              className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] md:hidden"
              aria-label="Close sidebar"
            >
              <X size={14} />
            </button>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto px-1">
            {visibleNavGroups.map((group) => (
              <div key={group.title}>
                <p className="mb-2 px-2 font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--tone-soft)] dark:text-[var(--tone-soft)]">
                  {group.title}
                </p>
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const active = isActivePath(pathname, item.href)
                    const Icon = item.icon
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setIsMobileNavOpen(false)}
                        className={clsx(
                          'flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2.5 text-[13px] transition',
                          active
                            ? 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--tone-strong)] shadow-sm dark:text-[var(--tone-inverse)]'
                            : 'text-[var(--tone-default)] hover:border-[var(--border)] hover:bg-[var(--surface-subtle)] dark:text-[var(--tone-inverse)] dark:hover:bg-[var(--surface-subtle)]',
                        )}
                      >
                        <Icon
                          size={14}
                          className={clsx(
                            active ? 'text-[var(--accent)]' : 'text-[var(--muted)] dark:text-[var(--muted)]',
                          )}
                        />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    )
                  })}
                </div>
              </div>
            ))}
            {!beginnerMode && (
              <div className="pt-1">
                <button
                  type="button"
                  role="switch"
                  aria-checked={labsEnabled}
                  onClick={() => setLabsEnabled(!labsEnabled)}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-[11px] font-medium text-[var(--muted)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--tone-strong)] dark:hover:text-[var(--tone-inverse)]"
                >
                  <span className="flex items-center gap-1.5">
                    <FlaskConical size={12} /> Labs (experimental)
                  </span>
                  <span
                    className={clsx(
                      'relative inline-flex h-4 w-7 items-center rounded-full transition',
                      labsEnabled ? 'bg-[var(--accent)]' : 'bg-[var(--border)]',
                    )}
                  >
                    <span
                      className={clsx(
                        'inline-block h-3 w-3 rounded-full bg-white shadow transition-transform',
                        labsEnabled ? 'translate-x-3.5' : 'translate-x-0.5',
                      )}
                    />
                  </span>
                </button>
              </div>
            )}
          </nav>

          <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 dark:bg-[var(--surface-muted)]">
            <div className="flex items-center gap-2.5">
              <UserInitials name={user?.name} email={user?.email} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-semibold text-[var(--tone-strong)] dark:text-[var(--tone-inverse)]">
                  {user?.name ?? 'User'}
                </p>
                <p className="truncate font-mono text-[10px] uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-300">
                  workspace online
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={isSigningOut}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] transition hover:bg-[var(--surface-subtle)] hover:text-[var(--tone-strong)] disabled:opacity-50 dark:hover:text-[var(--tone-inverse)]"
                title="Sign out"
              >
                <LogOut size={13} />
              </button>
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1 md:ml-0">
          <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[rgba(248,250,252,0.82)] px-3 py-2.5 backdrop-blur-md sm:px-6 sm:py-3">
            <div className="flex items-center justify-between gap-2 sm:gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsMobileNavOpen(true)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--tone-default)] md:hidden"
                    aria-label="Open sidebar"
                  >
                    <Menu size={16} />
                  </button>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--tone-muted)] dark:text-[var(--tone-inverse-muted)]">
                      OpenAgents <span className="px-1 text-[var(--tone-soft)]">&gt;</span>{' '}
                      <span className={isChatControlRoute ? 'font-semibold text-[#ef4444]' : 'font-semibold text-[var(--tone-strong)] dark:text-[var(--tone-inverse)]'}>
                        {activeRouteLabel}
                      </span>
                    </p>
                    {!isChatControlRoute && (
                      <p className="truncate text-xs text-[var(--muted)] dark:text-[var(--muted)]">
                        Personal AI Agent &amp; Cloud Workspace
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <div className="hidden items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 lg:flex">
                    <Search size={13} className="text-[var(--tone-soft)]" />
                    <input
                      type="search"
                      name="oa-command-search"
                      autoComplete="off"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-form-type="other"
                      value={routeSearch}
                      onChange={(event) => setRouteSearch(event.target.value)}
                      onKeyDown={handleRouteSearchKeyDown}
                      placeholder={isChatControlRoute ? 'Search' : 'Search routes'}
                      className="w-40 bg-transparent text-[12px] text-[var(--tone-default)] outline-none placeholder:text-[var(--tone-soft)] dark:text-[var(--tone-inverse)]"
                    />
                    <span className="rounded-full border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tone-soft)]">
                      enter
                    </span>
                  </div>

                  <Link
                    href="/phone"
                    className="inline-flex h-9 items-center gap-2 rounded-full border border-rose-500/30 bg-gradient-to-r from-rose-500/15 to-amber-500/15 px-3 text-xs font-semibold text-rose-600 transition hover:border-rose-500/50 hover:brightness-105 dark:text-rose-300"
                    title="Start a Live Voice Call with your Expressive Avatar"
                  >
                    <LiveAvatar personaId="nova" emotion="happy" size={20} showRings={false} />
                    <span className="hidden sm:inline">Voice Call</span>
                  </Link>

                  <button
                    type="button"
                    onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
                    className="oa-soft-button inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition dark:text-[var(--tone-inverse)]"
                    aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                    title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  >
                    {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
                    <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
                  </button>

                  <div className="relative" ref={notifRef}>
                    <button
                      type="button"
                      onClick={() => setIsNotificationsOpen((open) => !open)}
                      className="oa-soft-button relative inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--tone-muted)] transition dark:text-[var(--tone-inverse)]"
                      aria-label="Notifications"
                    >
                      <Bell size={15} />
                      {unreadNotifications > 0 && (
                        <span className="oa-brand-badge absolute -right-1 -top-1 min-w-[16px] rounded-full px-1 text-center text-[10px] font-semibold leading-4 text-white">
                          {unreadNotifications > 9 ? '9+' : unreadNotifications}
                        </span>
                      )}
                    </button>

                    {isNotificationsOpen && (
                      <div className="absolute right-0 z-30 mt-2 w-[min(92vw,340px)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl">
                        <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2.5">
                          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)] dark:text-[var(--muted)]">
                            Notifications
                          </p>
                          <button
                            type="button"
                            onClick={() => void handleMarkAllRead()}
                            className="text-xs font-medium text-[var(--tone-muted)] hover:text-[var(--tone-strong)] dark:text-[var(--muted)] dark:hover:text-[var(--tone-inverse)]"
                          >
                            Mark all read
                          </button>
                        </div>
                        <div className="max-h-[320px] overflow-y-auto">
                          {isNotificationsLoading && notifications.length === 0 && (
                            <p className="px-3 py-4 text-sm text-[var(--muted)] dark:text-[var(--muted)]">
                              Loading...
                            </p>
                          )}
                          {!isNotificationsLoading && notifications.length === 0 && (
                            <p className="px-3 py-4 text-sm text-[var(--muted)] dark:text-[var(--muted)]">
                              No notifications.
                            </p>
                          )}
                          {notifications.map((notification) => (
                            <button
                              key={notification.id}
                              type="button"
                              onClick={() => void handleMarkNotificationRead(notification.id)}
                              className={clsx(
                                'block w-full border-b border-[var(--border)] px-3 py-2.5 text-left transition last:border-b-0',
                                notification.read
                                  ? 'bg-[var(--surface)]'
                                  : 'bg-[var(--surface-muted)] hover:bg-[var(--surface-subtle)]',
                              )}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <p className="text-sm font-semibold text-[var(--tone-strong)] dark:text-[var(--tone-inverse)]">
                                  {notification.title}
                                </p>
                                <p className="text-[11px] text-[var(--tone-soft)] dark:text-[var(--tone-soft)]">
                                  {relativeTime(notification.createdAt)}
                                </p>
                              </div>
                              <p className="mt-1 text-xs text-[var(--muted)] dark:text-[var(--muted)]">
                                {notification.message}
                              </p>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="hidden items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] py-1 pl-1 pr-2.5 text-[12px] font-medium text-[var(--tone-default)] sm:flex dark:text-[var(--tone-inverse)]">
                    <UserInitials name={user?.name} email={user?.email} />
                    <span className="hidden max-w-[120px] truncate sm:block">
                      {user?.name ?? user?.email ?? 'User'}
                    </span>
                    <ChevronDown
                      size={12}
                      className="text-[var(--tone-soft)] dark:text-[var(--tone-soft)]"
                    />
                  </div>
                </div>
            </div>
          </header>

          <main
            className={clsx(
              'px-2 pb-24 pt-3 sm:px-6 sm:pb-24 sm:pt-5 md:pb-5',
              isChatControlRoute && 'h-[calc(100dvh-74px)] overflow-hidden px-2 pb-3 pt-3 sm:px-6 sm:pb-5 sm:pt-3',
            )}
          >
            <VerifyEmailBanner />
            {beginnerMode && pathname !== '/settings/get-started' && (
              <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                Beginner mode is on. Only the essential routes are visible.
                {' '}
                <Link href="/settings/get-started" className="font-semibold underline underline-offset-2">
                  Open guided setup
                </Link>
                {' '}
                to finish onboarding or turn it off.
              </div>
            )}
            <ComingSoonGate pathname={pathname}>{children}</ComingSoonGate>
          </main>

          {/* Mobile bottom navigation (thumb-friendly parity with the sidebar) */}
          <nav
            className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)] pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-xl md:hidden"
            aria-label="Primary mobile navigation"
          >
            <div className="mx-auto flex max-w-lg items-stretch justify-around px-1">
              {[
                { label: 'Chat', href: '/chat', icon: MessageSquare },
                { label: 'Tasks', href: '/tasks', icon: Play },
                { label: 'History', href: '/sessions', icon: History },
                { label: 'Settings', href: '/settings/config', icon: Settings2 },
              ].map((item) => {
                const active =
                  item.href === '/settings/config'
                    ? pathname.startsWith('/settings')
                    : isActivePath(pathname, item.href)
                const Icon = item.icon
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={clsx(
                      'flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-semibold transition',
                      active
                        ? 'text-[var(--accent-strong)]'
                        : 'text-[var(--tone-muted)] hover:text-[var(--tone-strong)]',
                    )}
                  >
                    <Icon size={19} className={clsx(active && 'drop-shadow-[0_0_6px_rgba(239,68,68,0.35)]')} />
                    <span className="truncate">{item.label}</span>
                  </Link>
                )
              })}
              <button
                type="button"
                onClick={() => setIsMobileNavOpen(true)}
                className="flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-semibold text-[var(--tone-muted)] transition hover:text-[var(--tone-strong)]"
                aria-label="Open all navigation"
              >
                <Menu size={19} />
                <span>More</span>
              </button>
            </div>
          </nav>

          <OnboardingWizard />
          <InstallPrompt />
          <CommandPalette />
        </div>
      </div>
    </div>
  )
}
