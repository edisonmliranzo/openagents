'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { sdk, useAuthStore } from '@/stores/auth'
import {
  KeyRound,
  Cpu,
  Globe2,
  Sparkles,
  Link2,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  CheckCircle2,
  XCircle,
  Loader2,
  Mic,
  ExternalLink,
  Copy,
  Check,
  Terminal,
  ChevronDown,
  ChevronRight,
  Shield,
  ShieldCheck,
  ShieldAlert,
  Lock,
  LogOut,
} from 'lucide-react'
import type { LlmApiKey, UserDomain, UserDomainProvider, UserDomainStatus } from '@openagents/shared'
import { LLM_MODEL_OPTIONS, LLM_PROVIDER_CAPABILITIES } from '@openagents/shared'
import { ModelPicker } from '@/components/settings/ModelPicker'

// Types

type Provider = 'apisrouter' | 'anthropic' | 'openai' | 'google' | 'ollama' | 'minimax' | 'perplexity' | 'nvidia' | 'atlascloud' | 'groq' | 'mistral' | 'deepseek' | 'xai' | 'openrouter' | 'together' | 'custom' | 'meta'

const PROVIDERS: Provider[] = ['apisrouter', 'anthropic', 'openai', 'google', 'perplexity', 'minimax', 'nvidia', 'atlascloud', 'groq', 'mistral', 'deepseek', 'xai', 'openrouter', 'together', 'meta', 'custom', 'ollama']
const CLOUD_PROVIDERS = ['apisrouter', 'anthropic', 'openai', 'google', 'perplexity', 'minimax', 'nvidia', 'atlascloud', 'groq', 'mistral', 'deepseek', 'xai', 'openrouter', 'together', 'meta', 'custom'] as const
// Providers speaking the OpenAI chat-completions API — users may override the endpoint.
const COMPATIBLE_PROVIDERS: Provider[] = ['apisrouter', 'openai', 'google', 'minimax', 'perplexity', 'nvidia', 'atlascloud', 'groq', 'mistral', 'deepseek', 'xai', 'openrouter', 'together', 'meta', 'custom']
const DEFAULT_OLLAMA_BASE_URL = process.env.NEXT_PUBLIC_OLLAMA_BASE_URL?.trim() || 'http://localhost:11434'

interface ProviderCardState {
  apiKey: string
  baseUrl: string
  showKey: boolean
  loginEmail: string
  loginPassword: string
  showLoginPassword: boolean
  subscriptionPlan: string
  testStatus: 'idle' | 'testing' | 'ok' | 'error'
  testModel: string
  testError: string
  isSaving: boolean
}

const DEFAULTS: Record<Provider, ProviderCardState> = {
  apisrouter:{ apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  anthropic: { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  openai:    { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  google:    { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  perplexity:{ apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  minimax:   { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  nvidia:    { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  atlascloud:{ apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  groq:      { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  mistral:   { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  deepseek:  { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  xai:       { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  openrouter:{ apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  together:  { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  custom:    { apiKey: '', baseUrl: 'http://localhost:1234/v1', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  meta:      { apiKey: '', baseUrl: '', showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
  ollama:    { apiKey: '', baseUrl: DEFAULT_OLLAMA_BASE_URL, showKey: false, loginEmail: '', loginPassword: '', showLoginPassword: false, subscriptionPlan: '', testStatus: 'idle', testModel: '', testError: '', isSaving: false },
}
const OLLAMA_FALLBACK_MODELS: string[] = [...(LLM_MODEL_OPTIONS.ollama as unknown as string[])]
const PROVIDER_PLAN_OPTIONS: Record<Exclude<Provider, 'ollama'>, string[]> = {
  apisrouter: ['Free', 'Starter', 'Pro', 'Pay-As-You-Go', 'Enterprise'],
  anthropic: ['Free', 'Pro', 'Max', 'Team', 'Enterprise'],
  openai: ['Free', 'Plus (Codex)', 'Pro (Codex)', 'Team', 'Enterprise'],
  google: ['Free', 'AI Pro', 'AI Ultra', 'Workspace Enterprise'],
  perplexity: ['Starter', 'Pro', 'Enterprise'],
  minimax: ['Starter', 'Pro', 'Enterprise'],
  nvidia: ['Free', 'Pro', 'Enterprise'],
  atlascloud: ['Free', 'Pro', 'Enterprise'],
  groq: ['Free', 'Pro', 'Enterprise'],
  mistral: ['Free', 'Pro', 'Enterprise'],
  deepseek: ['Free', 'Pro', 'Enterprise'],
  xai: ['Free', 'Pro', 'Enterprise'],
  openrouter: ['Free', 'Pro', 'Enterprise'],
  together: ['Free', 'Pro', 'Enterprise'],
  custom: ['Self-hosted'],
  meta: ['Free', 'Pro', 'Enterprise'],
}

const PROVIDER_META: Record<Provider, {
  label: string
  icon: React.ReactNode
  gradient: string
  ring: string
  inputLabel: string
  isKeyless: boolean
}> = {
  apisrouter: {
    label: 'APIsRouter (apisrouter.dev)',
    icon: <Sparkles className="h-5 w-5" />,
    gradient: 'from-violet-600 via-fuchsia-600 to-rose-500',
    ring: 'ring-violet-400',
    inputLabel: 'APIsRouter API Key (apisrouter.dev)',
    isKeyless: false,
  },
  anthropic: {
    label: 'Anthropic',
    icon: <KeyRound className="h-5 w-5" />,
    gradient: 'from-rose-500 to-orange-500',
    ring: 'ring-rose-400',
    inputLabel: 'API Key',
    isKeyless: false,
  },
  openai: {
    label: 'OpenAI',
    icon: <Cpu className="h-5 w-5" />,
    gradient: 'from-emerald-500 to-teal-600',
    ring: 'ring-emerald-400',
    inputLabel: 'API Key',
    isKeyless: false,
  },
  google: {
    label: 'Google Gemini',
    icon: <Sparkles className="h-5 w-5" />,
    gradient: 'from-blue-500 to-indigo-600',
    ring: 'ring-blue-400',
    inputLabel: 'API Key',
    isKeyless: false,
  },
  perplexity: {
    label: 'Perplexity',
    icon: <Link2 className="h-5 w-5" />,
    gradient: 'from-cyan-500 to-sky-600',
    ring: 'ring-cyan-400',
    inputLabel: 'API Key',
    isKeyless: false,
  },
  minimax: {
    label: 'MiniMax',
    icon: <Sparkles className="h-5 w-5" />,
    gradient: 'from-fuchsia-500 to-purple-600',
    ring: 'ring-fuchsia-400',
    inputLabel: 'API Key',
    isKeyless: false,
  },
  nvidia: {
    label: 'NVIDIA NIM',
    icon: <Cpu className="h-5 w-5" />,
    gradient: 'from-green-500 to-green-700',
    ring: 'ring-green-400',
    inputLabel: 'API Key',
    isKeyless: false,
  },
  atlascloud: {
    label: 'AtlasCloud',
    icon: <Sparkles className="h-5 w-5" />,
    gradient: 'from-blue-500 to-purple-600',
    ring: 'ring-blue-400',
    inputLabel: 'AtlasCloud API Key',
    isKeyless: false,
  },
  groq: {
    label: 'Groq',
    icon: <Cpu className="h-5 w-5" />,
    gradient: 'from-orange-500 to-red-600',
    ring: 'ring-orange-400',
    inputLabel: 'Groq API Key',
    isKeyless: false,
  },
  mistral: {
    label: 'Mistral',
    icon: <Sparkles className="h-5 w-5" />,
    gradient: 'from-amber-500 to-orange-600',
    ring: 'ring-amber-400',
    inputLabel: 'Mistral API Key',
    isKeyless: false,
  },
  deepseek: {
    label: 'DeepSeek',
    icon: <Sparkles className="h-5 w-5" />,
    gradient: 'from-indigo-500 to-blue-600',
    ring: 'ring-indigo-400',
    inputLabel: 'DeepSeek API Key',
    isKeyless: false,
  },
  xai: {
    label: 'xAI Grok',
    icon: <Cpu className="h-5 w-5" />,
    gradient: 'from-slate-500 to-slate-700',
    ring: 'ring-slate-400',
    inputLabel: 'xAI API Key',
    isKeyless: false,
  },
  openrouter: {
    label: 'OpenRouter',
    icon: <Link2 className="h-5 w-5" />,
    gradient: 'from-teal-500 to-emerald-600',
    ring: 'ring-teal-400',
    inputLabel: 'OpenRouter API Key',
    isKeyless: false,
  },
  together: {
    label: 'Together AI',
    icon: <Cpu className="h-5 w-5" />,
    gradient: 'from-blue-500 to-cyan-600',
    ring: 'ring-blue-400',
    inputLabel: 'Together API Key',
    isKeyless: false,
  },
  custom: {
    label: 'Custom endpoint',
    icon: <Globe2 className="h-5 w-5" />,
    gradient: 'from-slate-500 to-zinc-600',
    ring: 'ring-slate-400',
    inputLabel: 'API Key (optional for local servers)',
    isKeyless: false,
  },
  meta: {
    label: 'Meta Llama',
    icon: <Sparkles className="h-5 w-5" />,
    gradient: 'from-blue-500 to-sky-600',
    ring: 'ring-blue-400',
    inputLabel: 'Model API Key',
    isKeyless: false,
  },
  ollama: {
    label: 'Ollama',
    icon: <Globe2 className="h-5 w-5" />,
    gradient: 'from-indigo-500 to-violet-600',
    ring: 'ring-indigo-400',
    inputLabel: 'Server URL',
    isKeyless: true,
  },
}

const DOMAIN_PROVIDERS: UserDomainProvider[] = ['manual', 'cloudflare', 'caddy', 'nginx']
const DOMAIN_STATUSES: UserDomainStatus[] = ['pending', 'active', 'error']
const DOMAIN_PROVIDER_LABELS: Record<UserDomainProvider, string> = {
  manual: 'Manual',
  cloudflare: 'Cloudflare',
  caddy: 'Caddy',
  nginx: 'Nginx',
}
const DOMAIN_STATUS_LABELS: Record<UserDomainStatus, string> = {
  pending: 'Pending',
  active: 'Active',
  error: 'Error',
}
const DEFAULT_DOMAIN_TARGET_HOST = '<server-ip>:3000'

interface DomainDraft {
  provider: UserDomainProvider
  status: UserDomainStatus
  targetHost: string
  proxyInstructions: string
}

function isDomainProvider(value: string): value is UserDomainProvider {
  return DOMAIN_PROVIDERS.includes(value as UserDomainProvider)
}

function isDomainStatus(value: string): value is UserDomainStatus {
  return DOMAIN_STATUSES.includes(value as UserDomainStatus)
}

function toDomainDraft(domain: Pick<UserDomain, 'provider' | 'status' | 'targetHost' | 'proxyInstructions'>): DomainDraft {
  return {
    provider: isDomainProvider(domain.provider) ? domain.provider : 'manual',
    status: isDomainStatus(domain.status) ? domain.status : 'pending',
    targetHost: domain.targetHost ?? '',
    proxyInstructions: domain.proxyInstructions ?? '',
  }
}

function normalizeTargetHost(value?: string | null) {
  const raw = (value ?? '').trim()
  if (!raw) return DEFAULT_DOMAIN_TARGET_HOST
  return raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}

function domainSetupSnippet(domain: string, provider: UserDomainProvider, targetHost?: string | null) {
  const upstream = normalizeTargetHost(targetHost)

  if (provider === 'cloudflare') {
    return [
      `Cloudflare DNS + Proxy for ${domain}`,
      `1) DNS record: A @ -> <your-server-public-ip>`,
      `2) Optional: CNAME www -> @`,
      `3) Turn Proxy status ON (orange cloud)`,
      `4) SSL/TLS mode: Full (strict)`,
      `5) Origin service target: ${upstream}`,
    ].join('\n')
  }

  if (provider === 'caddy') {
    return [
      `${domain} {`,
      `  reverse_proxy ${upstream}`,
      `  encode gzip`,
      `}`,
    ].join('\n')
  }

  if (provider === 'nginx') {
    return [
      'server {',
      '  listen 80;',
      `  server_name ${domain} www.${domain};`,
      '  location / {',
      `    proxy_pass http://${upstream};`,
      '    proxy_set_header Host $host;',
      '    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
      '    proxy_set_header X-Forwarded-Proto $scheme;',
      '  }',
      '}',
    ].join('\n')
  }

  return [
    `Manual setup for ${domain}`,
    `1) DNS record: A @ -> <your-server-public-ip>`,
    `2) Open inbound ports 80 and 443 on your server/firewall`,
    `3) Reverse proxy ${domain} -> ${upstream}`,
    `4) Enable TLS certificate (Let's Encrypt recommended)`,
  ].join('\n')
}

function isProvider(value: string): value is Provider {
  return PROVIDERS.includes(value as Provider)
}

function providerModels(provider: Provider): string[] {
  return (LLM_MODEL_OPTIONS[provider] as unknown as string[]) ?? []
}

function sanitizeOllamaModels(models: string[]) {
  const unique = Array.from(new Set(models.map((m) => m.trim()).filter(Boolean)))
  const local = unique.filter((model) => {
    const normalized = model.toLowerCase()
    return !normalized.includes(':cloud') && !normalized.includes('/cloud') && !normalized.endsWith('-cloud')
  })
  const cloud = unique.filter((model) => {
    const normalized = model.toLowerCase()
    return normalized.includes(':cloud') || normalized.includes('/cloud') || normalized.endsWith('-cloud')
  })
  return [...local, ...cloud]
}

function resolveOllamaModel(inputModel: string, availableModels: string[]) {
  const requested = inputModel.trim()
  if (!requested) return availableModels[0] ?? ''

  const lowerRequested = requested.toLowerCase()
  const cloudAlias = availableModels.find((m) => m.toLowerCase() === `${lowerRequested}:cloud`)
  if (cloudAlias) return cloudAlias

  const exact = availableModels.find((m) => m.toLowerCase() === lowerRequested)
  if (exact) return exact

  const prefix = availableModels.find((m) => m.toLowerCase().startsWith(lowerRequested))
  if (prefix) return prefix

  const includes = availableModels.find((m) => m.toLowerCase().includes(lowerRequested))
  if (includes) return includes

  return ''
}

function describeModelSelection(provider: Provider, model: string) {
  const normalized = model.trim().toLowerCase()
  if (!normalized) return 'Pick a model that matches the run type: large models for complex tool chains, smaller ones for fast chat turns.'
  if (provider === 'ollama') {
    return normalized.includes('code')
      ? 'Local coding-oriented model. Good for privacy-sensitive development tasks, but verify tool-heavy runs.'
      : 'Local model selection. Quality and tool reliability depend on the model you have installed.'
  }
  if (
    normalized.includes('mini')
    || normalized.includes('nano')
    || normalized.includes('flash-lite')
    || normalized.includes('haiku')
  ) {
    return 'Fast/cheap tier. Good for lightweight chat and classification, but less reliable for long tool chains.'
  }
  if (
    normalized.includes('opus')
    || normalized.includes('sonnet-5')
    || normalized.includes('sonnet')
    || normalized.includes('gpt-6')
    || normalized.includes('gpt-5')
    || normalized.includes('gemini-4')
    || normalized.includes('v4-pro')
    || normalized.includes('k3.1')
    || normalized.includes('k2.7')
    || normalized.includes('grok-4.7')
    || normalized.includes('max-prime')
    || normalized.includes('maverick')
    || normalized.includes('pro')
  ) {
    return 'Frontier flagship tier. Best for multi-step coding, deep reasoning, approvals, workflows, and autonomous tool orchestration.'
  }
  return 'Balanced tier. Good default when you want decent reasoning without the slowest or most expensive option.'
}

// Main Page

export default function ConfigPage() {
  const authUser = useAuthStore((s) => s.user)
  const [profileEmail, setProfileEmail] = useState('')
  const [activeProvider, setActiveProvider] = useState<Provider>('apisrouter')
  const [activeModel, setActiveModel] = useState('')
  const [customSystemPrompt, setCustomSystemPrompt] = useState('')
  const [cards, setCards] = useState<Record<Provider, ProviderCardState>>({ ...DEFAULTS })
  const [existingKeys, setExistingKeys] = useState<LlmApiKey[]>([])
  const [fallbackKeys, setFallbackKeys] = useState<Record<string, Array<{ id: string; label: string | null; priority: number; isActive: boolean; createdAt: string }>>>({})
  const [newFallbackKey, setNewFallbackKey] = useState<Record<string, string>>({})
  const [newFallbackLabel, setNewFallbackLabel] = useState<Record<string, string>>({})
  const [isAddingFallback, setIsAddingFallback] = useState<Record<string, boolean>>({})
  const [removingFallbackId, setRemovingFallbackId] = useState<string | null>(null)
  const [domains, setDomains] = useState<UserDomain[]>([])
  const [domainDrafts, setDomainDrafts] = useState<Record<string, DomainDraft>>({})
  const [newDomain, setNewDomain] = useState('')
  const [newDomainProvider, setNewDomainProvider] = useState<UserDomainProvider>('manual')
  const [newDomainStatus, setNewDomainStatus] = useState<UserDomainStatus>('pending')
  const [newDomainTargetHost, setNewDomainTargetHost] = useState('')
  const [newDomainInstructions, setNewDomainInstructions] = useState('')
  const [isSavingDomain, setIsSavingDomain] = useState(false)
  const [updatingDomainId, setUpdatingDomainId] = useState<string | null>(null)
  const [deletingDomainId, setDeletingDomainId] = useState<string | null>(null)

  const [personalKeys, setPersonalKeys] = useState<Array<{ id: string; label: string; keyPrefix: string; lastUsedAt: string | null; createdAt: string }>>([])
  const [newPersonalKeyLabel, setNewPersonalKeyLabel] = useState('')
  const [isCreatingPersonalKey, setIsCreatingPersonalKey] = useState(false)
  const [revokingPersonalKeyId, setRevokingPersonalKeyId] = useState<string | null>(null)
  const [createdPersonalKey, setCreatedPersonalKey] = useState<{ label: string; apiKey: string } | null>(null)
  const [copiedPersonalField, setCopiedPersonalField] = useState<'url' | 'key' | 'curl' | null>(null)
  const [showPersonalExample, setShowPersonalExample] = useState(false)

  // Security Center — 2FA, Sessions & AI Firewall
  const [securityPosture, setSecurityPosture] = useState<{
    score: number
    totpEnabled: boolean
    secretRedaction: boolean
    promptInjectionGuard: boolean
    auditChainVerified: boolean | null
    auditChainEntries: number | null
  }>({
    score: 0,
    totpEnabled: false,
    secretRedaction: true,
    promptInjectionGuard: true,
    auditChainVerified: null,
    auditChainEntries: null,
  })
  const [isLoadingSecurity, setIsLoadingSecurity] = useState(false)
  const [isVerifyingChain, setIsVerifyingChain] = useState(false)
  const [isUpdatingPolicy, setIsUpdatingPolicy] = useState<'secretRedaction' | 'promptInjectionGuard' | null>(null)
  const [twoFaSetup, setTwoFaSetup] = useState<{ secret: string; otpauthUrl: string; backupCodes: string[] } | null>(null)
  const [isStarting2fa, setIsStarting2fa] = useState(false)
  const [totpVerifyCode, setTotpVerifyCode] = useState('')
  const [isVerifying2fa, setIsVerifying2fa] = useState(false)
  const [totpDisableCode, setTotpDisableCode] = useState('')
  const [isDisabling2fa, setIsDisabling2fa] = useState(false)
  const [isRevokingSessions, setIsRevokingSessions] = useState(false)
  const [copiedSecurityField, setCopiedSecurityField] = useState<'secret' | 'uri' | 'backup' | null>(null)
  const [securityToast, setSecurityToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const [isLoading, setIsLoading] = useState(false)
  const [isSavingActive, setIsSavingActive] = useState(false)
  const [savedActiveLabel, setSavedActiveLabel] = useState('')
  const [isSwitchingLocal, setIsSwitchingLocal] = useState(false)
  const [isTestingAll, setIsTestingAll] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [ollamaModels, setOllamaModels] = useState<string[]>([])
  const [ollamaModelsStatus, setOllamaModelsStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle')
  const [ollamaModelsError, setOllamaModelsError] = useState('')
  const [liveModels, setLiveModels] = useState<string[]>([])
  const [liveModelsStatus, setLiveModelsStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle')
  const [liveModelsSource, setLiveModelsSource] = useState<'live' | 'curated'>('curated')
  const [liveModelsProvider, setLiveModelsProvider] = useState<Provider | null>(null)

  const modelOptions: string[] = (() => {
    if (activeProvider !== 'ollama') {
      // Live provider catalog first (only when it belongs to this provider),
      // then curated entries not already present
      const live = liveModelsProvider === activeProvider && liveModelsStatus === 'loaded' ? liveModels : []
      const merged = [...live]
      for (const m of providerModels(activeProvider)) {
        if (!merged.includes(m)) merged.push(m)
      }
      return merged
    }

    if (ollamaModels.length > 0) {
      // Installed models first, then append any fallback entries not already present
      const merged = [...ollamaModels]
      for (const m of OLLAMA_FALLBACK_MODELS) {
        if (!merged.includes(m)) merged.push(m)
      }
      return merged
    }
    return OLLAMA_FALLBACK_MODELS
  })()
  const providerCapability = LLM_PROVIDER_CAPABILITIES[activeProvider]

  const loadOllamaModels = useCallback(async (baseUrl?: string) => {
    setOllamaModelsStatus('loading')
    setOllamaModelsError('')
    try {
      const result = await sdk.agent.listOllamaModels(baseUrl || undefined)
      setOllamaModels(sanitizeOllamaModels(result.models ?? []))
      setOllamaModelsStatus('loaded')
    } catch (err: any) {
      setOllamaModels([])
      setOllamaModelsStatus('error')
      setOllamaModelsError(err?.message ?? 'Failed to load Ollama models')
    }
  }, [])

  const loadLiveModels = useCallback(async (provider: Provider, baseUrl?: string, apiKeyOverride?: string) => {
    if (provider === 'ollama') return
    setLiveModelsStatus('loading')
    const fetchOnce = async () => {
      return sdk.agent.listProviderModels(provider, baseUrl || undefined, apiKeyOverride || undefined)
    }
    try {
      let result: Awaited<ReturnType<typeof fetchOnce>>
      try {
        result = await fetchOnce()
      } catch {
        // Retry once after 2.5s in case the API dev server is still booting or restarting
        await new Promise((r) => setTimeout(r, 2500))
        result = await fetchOnce()
      }
      setLiveModels(result.models ?? [])
      setLiveModelsSource(result.source ?? 'curated')
      setLiveModelsProvider(provider)
      setLiveModelsStatus('loaded')
      if (result.source === 'live') {
        setStatus(`${PROVIDER_META[provider].label}: loaded ${result.models?.length ?? 0} live models from API key. Pick the one you want.`)
      } else if (result.error) {
        setError(result.error)
      }
    } catch (err: any) {
      setLiveModels([])
      setLiveModelsSource('curated')
      setLiveModelsStatus('error')
      setError(err?.message ?? 'Failed to load live models.')
    }
  }, [])

  const load = useCallback(async () => {
    setIsLoading(true)
    setError('')
    setStatus('')
    try {
      const [profile, settings, keys, domainList, ...fallbackResults] = await Promise.all([
        sdk.users.getProfile().catch(() => null),
        sdk.users.getSettings().catch(() => null),
        sdk.users.getLlmKeys().catch(() => [] as LlmApiKey[]),
        sdk.users.listDomains().catch(() => [] as UserDomain[]),
        ...CLOUD_PROVIDERS.map((p) =>
          sdk.users.listFallbackLlmKeys(p).then((list) => ({ provider: p, list })).catch(() => ({ provider: p, list: [] as Array<{ id: string; label: string | null; priority: number; isActive: boolean; createdAt: string }> })),
        ),
      ])
      const nextFallbackKeys: Record<string, Array<{ id: string; label: string | null; priority: number; isActive: boolean; createdAt: string }>> = {}
      for (const { provider, list } of fallbackResults as Array<{ provider: string; list: Array<{ id: string; label: string | null; priority: number; isActive: boolean; createdAt: string }> }>) {
        nextFallbackKeys[provider] = list
      }
      setFallbackKeys(nextFallbackKeys)
      const preferredProvider = settings && isProvider(settings.preferredProvider)
        ? settings.preferredProvider
        : 'apisrouter'
      setProfileEmail(profile?.email ?? authUser?.email ?? '')
      setActiveProvider(preferredProvider)
      setActiveModel(settings?.preferredModel ?? 'claude-sonnet-5.5')
      setCustomSystemPrompt(settings?.customSystemPrompt ?? '')
      setExistingKeys(Array.isArray(keys) ? keys : [])
      const safeDomains = Array.isArray(domainList) ? domainList : []
      setDomains(safeDomains)
      setDomainDrafts(
        Object.fromEntries(
          safeDomains.map((domain) => [domain.id, toDomainDraft(domain)]),
        ),
      )

      const nextCards: Record<Provider, ProviderCardState> = {
        apisrouter: { ...DEFAULTS.apisrouter },
        anthropic: { ...DEFAULTS.anthropic },
        openai: { ...DEFAULTS.openai },
        google: { ...DEFAULTS.google },
        perplexity: { ...DEFAULTS.perplexity },
        minimax: { ...DEFAULTS.minimax },
        nvidia: { ...DEFAULTS.nvidia },
        atlascloud: { ...DEFAULTS.atlascloud },
        groq: { ...DEFAULTS.groq },
        mistral: { ...DEFAULTS.mistral },
        deepseek: { ...DEFAULTS.deepseek },
        xai: { ...DEFAULTS.xai },
        openrouter: { ...DEFAULTS.openrouter },
        together: { ...DEFAULTS.together },
        custom: { ...DEFAULTS.custom },
        meta: { ...DEFAULTS.meta },
        ollama: { ...DEFAULTS.ollama },
      }

      for (const key of keys) {
        if (!isProvider(key.provider)) continue
        if (key.provider === 'ollama') {
          nextCards.ollama.baseUrl = key.baseUrl ?? DEFAULTS.ollama.baseUrl
          continue
        }

        nextCards[key.provider].loginEmail = key.loginEmail ?? ''
        nextCards[key.provider].subscriptionPlan = key.subscriptionPlan ?? ''
        if (key.baseUrl) nextCards[key.provider].baseUrl = key.baseUrl
      }

      setCards(nextCards)
      const ollamaBaseUrl = nextCards.ollama.baseUrl

      if (preferredProvider === 'ollama') {
        await loadOllamaModels(ollamaBaseUrl)
      } else {
        await loadLiveModels(preferredProvider, nextCards[preferredProvider]?.baseUrl || undefined)
      }
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load config')
    } finally {
      setIsLoading(false)
    }
  }, [loadOllamaModels, loadLiveModels])

  useEffect(() => { void load() }, [load])

  const loadPersonalKeys = useCallback(async () => {
    try {
      const list = await sdk.client.get<Array<{ id: string; label: string; keyPrefix: string; lastUsedAt: string | null; createdAt: string }>>('/api/v1/personal-keys')
      setPersonalKeys(Array.isArray(list) ? list : [])
    } catch {
      // Ignore if endpoint is not yet active
    }
  }, [])

  useEffect(() => { void loadPersonalKeys() }, [loadPersonalKeys])

  const showSecurityToast = useCallback((text: string, kind: 'success' | 'error' = 'success') => {
    setSecurityToast({ kind, text })
    setTimeout(() => {
      setSecurityToast((prev) => (prev?.text === text ? null : prev))
    }, 4500)
  }, [])

  const loadSecurityPosture = useCallback(async () => {
    setIsLoadingSecurity(true)
    try {
      const data = await sdk.client.get<Record<string, any>>('/api/v1/security/posture')
      if (data && typeof data === 'object') {
        const score = typeof data.score === 'number'
          ? data.score
          : typeof data.securityScore === 'number'
            ? data.securityScore
            : 0
        const totpEnabled = Boolean(
          data.totpEnabled ?? data.twoFactorEnabled ?? data.mfaEnabled ?? data.twoFactor?.enabled,
        )
        const secretRedaction = Boolean(
          data.policy?.secretRedaction
            ?? data.policy?.redactSecrets
            ?? data.secretRedaction
            ?? data.redactSecrets
            ?? true,
        )
        const promptInjectionGuard = Boolean(
          data.policy?.promptInjectionGuard
            ?? data.policy?.injectionGuard
            ?? data.promptInjectionGuard
            ?? data.injectionGuard
            ?? true,
        )
        const auditChainVerified = typeof data.auditChain?.verified === 'boolean'
          ? data.auditChain.verified
          : typeof data.auditChainVerified === 'boolean'
            ? data.auditChainVerified
            : null
        const auditChainEntries = typeof data.auditChain?.entries === 'number'
          ? data.auditChain.entries
          : typeof data.auditChain?.count === 'number'
            ? data.auditChain.count
            : null
        setSecurityPosture({
          score: Math.max(0, Math.min(100, Math.round(score))),
          totpEnabled,
          secretRedaction,
          promptInjectionGuard,
          auditChainVerified,
          auditChainEntries,
        })
      }
    } catch {
      // Ignore if security endpoint is not yet active
    } finally {
      setIsLoadingSecurity(false)
    }
  }, [])

  useEffect(() => { void loadSecurityPosture() }, [loadSecurityPosture])

  function copySecurityText(field: 'secret' | 'uri' | 'backup', value: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value)
      setCopiedSecurityField(field)
      setTimeout(() => setCopiedSecurityField((prev) => (prev === field ? null : prev)), 2000)
    }
  }

  async function handleVerifyAuditChain() {
    setIsVerifyingChain(true)
    try {
      const res = await sdk.client.get<Record<string, any>>('/api/v1/security/verify-chain')
      const valid = Boolean(res?.valid ?? res?.verified ?? res?.ok)
      const count = typeof res?.entries === 'number'
        ? res.entries
        : typeof res?.checked === 'number'
          ? res.checked
          : typeof res?.count === 'number'
            ? res.count
            : null
      setSecurityPosture((prev) => ({
        ...prev,
        auditChainVerified: valid,
        auditChainEntries: count ?? prev.auditChainEntries,
      }))
      showSecurityToast(
        valid
          ? `Audit chain verified${count !== null ? ` (${count} entries intact)` : ''}.`
          : 'Audit chain integrity check reported a mismatch.',
        valid ? 'success' : 'error',
      )
    } catch (err: any) {
      let msg = err?.message ?? 'Failed to verify audit chain'
      try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
      showSecurityToast(msg, 'error')
    } finally {
      setIsVerifyingChain(false)
    }
  }

  async function handleToggleSecurityPolicy(field: 'secretRedaction' | 'promptInjectionGuard') {
    const nextValue = !securityPosture[field]
    const nextPolicy = {
      secretRedaction: field === 'secretRedaction' ? nextValue : securityPosture.secretRedaction,
      promptInjectionGuard: field === 'promptInjectionGuard' ? nextValue : securityPosture.promptInjectionGuard,
    }
    setIsUpdatingPolicy(field)
    try {
      await sdk.client.patch('/api/v1/security/policy', nextPolicy)
      setSecurityPosture((prev) => ({ ...prev, ...nextPolicy }))
      showSecurityToast(
        field === 'secretRedaction'
          ? `Secret & PII Redaction Firewall ${nextValue ? 'enabled' : 'disabled'}.`
          : `Prompt-Injection Guard ${nextValue ? 'enabled' : 'disabled'}.`,
      )
      await loadSecurityPosture()
    } catch (err: any) {
      let msg = err?.message ?? 'Failed to update security policy'
      try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
      showSecurityToast(msg, 'error')
    } finally {
      setIsUpdatingPolicy(null)
    }
  }

  async function handleStart2faSetup() {
    setIsStarting2fa(true)
    try {
      const res = await sdk.client.post<Record<string, any>>('/api/v1/security/2fa/setup', {})
      const secret = String(res?.secret ?? res?.base32 ?? '')
      const otpauthUrl = String(res?.otpauthUrl ?? res?.otpauthUri ?? res?.uri ?? '')
      const backupCodes = Array.isArray(res?.backupCodes)
        ? res.backupCodes.map(String)
        : Array.isArray(res?.recoveryCodes)
          ? res.recoveryCodes.map(String)
          : []
      setTwoFaSetup({ secret, otpauthUrl, backupCodes })
      setTotpVerifyCode('')
    } catch (err: any) {
      let msg = err?.message ?? 'Failed to start 2FA setup'
      try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
      showSecurityToast(msg, 'error')
    } finally {
      setIsStarting2fa(false)
    }
  }

  async function handleConfirm2fa() {
    const code = totpVerifyCode.trim()
    if (!code) {
      showSecurityToast('Enter the 6-digit code from your authenticator app.', 'error')
      return
    }
    setIsVerifying2fa(true)
    try {
      await sdk.client.post('/api/v1/security/2fa/verify', { code, totpCode: code })
      setTwoFaSetup(null)
      setTotpVerifyCode('')
      showSecurityToast('Authenticator 2FA is now active on your account.')
      await loadSecurityPosture()
    } catch (err: any) {
      let msg = err?.message ?? 'Invalid 2FA verification code'
      try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
      showSecurityToast(msg, 'error')
    } finally {
      setIsVerifying2fa(false)
    }
  }

  async function handleDisable2fa() {
    const code = totpDisableCode.trim()
    if (!code) {
      showSecurityToast('Enter your current 6-digit authenticator code to disable 2FA.', 'error')
      return
    }
    setIsDisabling2fa(true)
    try {
      await sdk.client.post('/api/v1/security/2fa/disable', { code, totpCode: code })
      setTotpDisableCode('')
      showSecurityToast('Authenticator 2FA has been disabled.')
      await loadSecurityPosture()
    } catch (err: any) {
      let msg = err?.message ?? 'Failed to disable 2FA'
      try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
      showSecurityToast(msg, 'error')
    } finally {
      setIsDisabling2fa(false)
    }
  }

  async function handleRevokeAllSessions() {
    setIsRevokingSessions(true)
    try {
      await sdk.client.post('/api/v1/security/revoke-all-sessions', {})
      showSecurityToast('All active sessions have been revoked across all devices. Sign in again to continue.')
      setStatus('Signed out all devices — every active JWT has been invalidated.')
    } catch (err: any) {
      let msg = err?.message ?? 'Failed to revoke sessions'
      try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
      showSecurityToast(msg, 'error')
    } finally {
      setIsRevokingSessions(false)
    }
  }

  async function handleCreatePersonalKey() {
    setIsCreatingPersonalKey(true)
    setError('')
    try {
      const label = newPersonalKeyLabel.trim() || 'Personal Key'
      const created = await sdk.client.post<{ id: string; label: string; keyPrefix: string; apiKey: string; createdAt: string }>(
        '/api/v1/personal-keys',
        { label },
      )
      setCreatedPersonalKey({ label: created.label, apiKey: created.apiKey })
      setNewPersonalKeyLabel('')
      await loadPersonalKeys()
    } catch (err: any) {
      let msg = err?.message ?? 'Failed to create personal API key'
      try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
      setError(msg)
    } finally {
      setIsCreatingPersonalKey(false)
    }
  }

  async function handleRevokePersonalKey(id: string) {
    setRevokingPersonalKeyId(id)
    setError('')
    try {
      await sdk.client.delete(`/api/v1/personal-keys/${encodeURIComponent(id)}`)
      setPersonalKeys((prev) => prev.filter((k) => k.id !== id))
    } catch (err: any) {
      let msg = err?.message ?? 'Failed to revoke personal API key'
      try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
      setError(msg)
    } finally {
      setRevokingPersonalKeyId(null)
    }
  }

  function copyPersonalText(field: 'url' | 'key' | 'curl', value: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value)
      setCopiedPersonalField(field)
      setTimeout(() => setCopiedPersonalField((prev) => (prev === field ? null : prev)), 2000)
    }
  }

  // Keep selected model aligned with the available options for cloud providers.
  // For Ollama, preserve saved model values even if model discovery is temporarily unavailable.
  useEffect(() => {
    if (!activeModel && modelOptions.length > 0) {
      setActiveModel(modelOptions[0] ?? '')
      return
    }

    if (activeProvider !== 'ollama' && modelOptions.length > 0 && !modelOptions.includes(activeModel)) {
      setActiveModel(modelOptions[0] ?? '')
    }
  }, [activeModel, activeProvider, modelOptions])

  // On provider switch, fetch the provider's live model catalog.
  const activeProviderBaseUrl = cards[activeProvider]?.baseUrl
  useEffect(() => {
    if (activeProvider === 'ollama') return
    setLiveModels([])
    setLiveModelsSource('curated')
    setLiveModelsProvider(null)
    setLiveModelsStatus('idle')
    void loadLiveModels(activeProvider, activeProviderBaseUrl || undefined)
  }, [activeProvider, activeProviderBaseUrl, loadLiveModels])

  // On first switch to Ollama, fetch locally available models.
  useEffect(() => {
    if (activeProvider !== 'ollama') return
    if (ollamaModelsStatus !== 'idle') return
    void loadOllamaModels(cards.ollama.baseUrl || undefined)
  }, [activeProvider, cards.ollama.baseUrl, loadOllamaModels, ollamaModelsStatus])

  // If an invalid model id was carried over while Ollama is active, normalize to an available model.
  useEffect(() => {
    if (activeProvider !== 'ollama') return
    if (modelOptions.length === 0) return

    const normalized = resolveOllamaModel(activeModel, modelOptions)
    if (normalized !== activeModel) {
      setActiveModel(normalized)
    }
  }, [activeModel, activeProvider, modelOptions])

  async function handleSaveActive() {
    setIsSavingActive(true)
    setError('')
    setStatus('')
    try {
      let preferredModelToSave = activeModel
      if (activeProvider === 'ollama') {
        const baseUrl = cards.ollama.baseUrl.trim() || DEFAULTS.ollama.baseUrl
        preferredModelToSave = resolveOllamaModel(activeModel, modelOptions)
        if (!preferredModelToSave) {
          setError('Select a local Ollama model first. Run "ollama pull <model>" then Refresh models.')
          return
        }
        if (preferredModelToSave !== activeModel) {
          setActiveModel(preferredModelToSave)
        }
        await sdk.users.upsertLlmKey('ollama', { baseUrl, isActive: true })
      }
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('openagents.preferred-provider', activeProvider)
        window.localStorage.setItem('openagents.preferred-model', preferredModelToSave)
      }
      await sdk.users.updateSettings({
        preferredProvider: activeProvider,
        preferredModel: preferredModelToSave,
        customSystemPrompt: customSystemPrompt.trim() || null,
      })
      const label = `${PROVIDER_META[activeProvider].label} - ${preferredModelToSave}`
      setStatus(`Saved: ${label}`)
      setSavedActiveLabel(label)
      setTimeout(() => setSavedActiveLabel(''), 3000)
    } catch (err: any) {
      setError(err?.message ?? 'Failed to save')
    } finally {
      setIsSavingActive(false)
    }
  }

  async function switchLocalAndSave(enableLocal: boolean) {
    setIsSwitchingLocal(true)
    setError('')
    setStatus('')

    try {
      if (enableLocal) {
        let resolvedModels = ollamaModels
        let modelLookupFailed = false
        if (resolvedModels.length === 0) {
          try {
            const result = await sdk.agent.listOllamaModels(cards.ollama.baseUrl || undefined)
            resolvedModels = sanitizeOllamaModels(result.models ?? [])
            setOllamaModels(resolvedModels)
            setOllamaModelsStatus('loaded')
            setOllamaModelsError('')
          } catch (lookupErr: any) {
            modelLookupFailed = true
            setOllamaModels([])
            setOllamaModelsStatus('error')
            setOllamaModelsError(lookupErr?.message ?? 'Failed to load Ollama models')
          }
        }

        const options = resolvedModels.length > 0 ? resolvedModels : OLLAMA_FALLBACK_MODELS
        const nextModel = resolveOllamaModel(activeModel, options)
        if (!nextModel) {
          setError('No Ollama models found at the configured endpoint. Run "ollama pull <model>" then click Refresh models.')
          return
        }
        const baseUrl = cards.ollama.baseUrl.trim() || DEFAULTS.ollama.baseUrl

        await sdk.users.upsertLlmKey('ollama', { baseUrl, isActive: true })
        setActiveProvider('ollama')
        setActiveModel(nextModel)
        await sdk.users.updateSettings({
          preferredProvider: 'ollama',
          preferredModel: nextModel,
          customSystemPrompt: customSystemPrompt.trim() || null,
        })
        const keys = await sdk.users.getLlmKeys()
        setExistingKeys(keys)
        setStatus(
          modelLookupFailed
            ? `Local LLM enabled (${nextModel}). Model auto-discovery failed; click "Refresh models" when Ollama is running.`
            : `Local LLM enabled (${nextModel}).`,
        )
        return
      }

      const savedCloudProvider = existingKeys.find(
        (key): key is typeof key & { provider: Provider } =>
          key.provider !== 'ollama' && key.isActive && isProvider(key.provider),
      )?.provider
      if (!savedCloudProvider) {
        setError('No active cloud provider configured. Save a key for Anthropic, OpenAI, Google, Perplexity, MiniMax, NVIDIA, or AtlasCloud first.')
        return
      }
      const cloudModelOptions = providerModels(savedCloudProvider)
      const nextModel = cloudModelOptions[0] ?? activeModel

      setActiveProvider(savedCloudProvider)
      setActiveModel(nextModel)
      await sdk.users.updateSettings({
        preferredProvider: savedCloudProvider,
        preferredModel: nextModel,
        customSystemPrompt: customSystemPrompt.trim() || null,
      })
      setStatus(`Switched to ${PROVIDER_META[savedCloudProvider].label}.`)
    } catch (err: any) {
      setError(err?.message ?? 'Failed to switch local LLM mode')
    } finally {
      setIsSwitchingLocal(false)
    }
  }

  function updateCard(provider: Provider, patch: Partial<ProviderCardState>) {
    setCards((prev) => ({ ...prev, [provider]: { ...prev[provider], ...patch } }))
  }

  async function handleTest(provider: Provider) {
    const card = cards[provider]
    updateCard(provider, { testStatus: 'testing', testModel: '', testError: '' })
    try {
      const ollamaTestModel = provider === 'ollama'
        ? resolveOllamaModel(activeModel, modelOptions)
        : undefined
      if (provider === 'ollama' && !ollamaTestModel) {
        updateCard(provider, { testStatus: 'error', testError: 'No Ollama model selected. Pick one from the dropdown above.' })
        return
      }
      const result = await sdk.agent.testLlmConnection({
        provider,
        apiKey: provider !== 'ollama'
          ? (card.apiKey.trim() || card.loginPassword.trim() || undefined)
          : undefined,
        baseUrl: provider === 'ollama' || COMPATIBLE_PROVIDERS.includes(provider)
          ? card.baseUrl.trim() || undefined
          : undefined,
        model: provider === 'ollama'
          ? ollamaTestModel
          : provider === activeProvider && activeModel.trim()
            ? activeModel.trim()
            : undefined,
      })
      if (result.ok) {
        updateCard(provider, { testStatus: 'ok', testModel: result.model ?? '' })
        if (result.warning) setStatus(result.warning)
      } else {
        updateCard(provider, { testStatus: 'error', testError: result.error ?? 'Failed' })
      }
    } catch (err: any) {
      updateCard(provider, { testStatus: 'error', testError: err?.message ?? 'Connection failed' })
    }
  }

  async function handleTestAll() {
    setIsTestingAll(true)
    setError('')
    setStatus('')
    try {
      for (const provider of PROVIDERS) {
        await handleTest(provider)
      }
      setStatus('Finished testing all providers.')
    } catch (err: any) {
      setError(err?.message ?? 'Failed to test all providers')
    } finally {
      setIsTestingAll(false)
    }
  }

  async function handleSaveKey(provider: Provider) {
    const card = cards[provider]
    updateCard(provider, { isSaving: true })
    setError('')
    setStatus('')
    try {
      if (provider === 'ollama') {
        await sdk.users.upsertLlmKey(provider, { baseUrl: card.baseUrl, isActive: true })
        await loadOllamaModels(card.baseUrl || undefined)
      } else {
        const existing = existingKeys.find((k) => k.provider === provider)
        const apiKey = card.apiKey.trim()
        const loginEmail = card.loginEmail.trim()
        const loginPassword = card.loginPassword.trim()
        const hasApiKey = apiKey.length > 0
        const hasStoredLogin = Boolean(existing?.loginEmail && existing?.loginPassword)
        const hasLoginEmail = loginEmail.length > 0
        const hasLoginPassword = loginPassword.length > 0
        const hasLoginPair = hasLoginEmail && hasLoginPassword
        const matchesStoredLoginEmail = hasLoginEmail
          && loginEmail === (existing?.loginEmail ?? '').trim()
        let shouldSendLoginCredentials = false

        if (hasLoginEmail || hasLoginPassword) {
          if (!hasLoginPair) {
            const keepStoredLogin = hasStoredLogin && hasLoginEmail && !hasLoginPassword && matchesStoredLoginEmail
            if (!keepStoredLogin) {
              setError('Provider login email and password must be entered together.')
              return
            }
          } else {
            shouldSendLoginCredentials = true
          }
        }

        if (!hasApiKey && !hasLoginPair && !existing) {
          setError('Enter an API key or provider login credentials before saving.')
          return
        }

        await sdk.users.upsertLlmKey(provider, {
          apiKey: hasApiKey ? apiKey : undefined,
          baseUrl: card.baseUrl.trim() ? card.baseUrl.trim() : undefined,
          loginEmail: shouldSendLoginCredentials ? loginEmail : undefined,
          loginPassword: shouldSendLoginCredentials ? loginPassword : undefined,
          subscriptionPlan: card.subscriptionPlan,
          isActive: true,
        })
        updateCard(provider, { loginPassword: '' })
      }
      setStatus(`${PROVIDER_META[provider].label} credentials saved.`)
      // refresh stored keys
      const keys = await sdk.users.getLlmKeys()
      setExistingKeys(keys)
      // Immediately show what this key can use: load its live model catalog.
      if (provider !== 'ollama') {
        await loadLiveModels(provider, card.baseUrl.trim() || undefined)
      }
    } catch (err: any) {
      setError(err?.message ?? 'Failed to save credentials')
    } finally {
      updateCard(provider, { isSaving: false })
    }
  }

  async function handleRemoveKey(provider: Provider) {
    setError('')
    setStatus('')
    try {
      await sdk.users.deleteLlmKey(provider)
      updateCard(provider, {
        apiKey: '',
        loginEmail: '',
        loginPassword: '',
        showLoginPassword: false,
        subscriptionPlan: '',
        testStatus: 'idle',
        testModel: '',
        testError: '',
      })
      if (provider === 'ollama') {
        updateCard(provider, { baseUrl: DEFAULTS.ollama.baseUrl })
        setOllamaModels([])
        setOllamaModelsStatus('idle')
        setOllamaModelsError('')
      }
      setStatus(`${PROVIDER_META[provider].label} credentials removed.`)
      const keys = await sdk.users.getLlmKeys()
      setExistingKeys(keys)
    } catch (err: any) {
      setError(err?.message ?? 'Failed to remove key')
    }
  }

  async function handleAddFallbackKey(provider: Provider) {
    const key = (newFallbackKey[provider] ?? '').trim()
    if (!key) return
    setIsAddingFallback((prev) => ({ ...prev, [provider]: true }))
    setError('')
    try {
      const label = (newFallbackLabel[provider] ?? '').trim() || undefined
      const created = await sdk.users.addFallbackLlmKey(provider, key, label)
      setFallbackKeys((prev) => ({ ...prev, [provider]: [...(prev[provider] ?? []), created] }))
      setNewFallbackKey((prev) => ({ ...prev, [provider]: '' }))
      setNewFallbackLabel((prev) => ({ ...prev, [provider]: '' }))
    } catch (err: any) {
      setError(err?.message ?? 'Failed to add fallback key')
    } finally {
      setIsAddingFallback((prev) => ({ ...prev, [provider]: false }))
    }
  }

  async function handleRemoveFallbackKey(provider: Provider, id: string) {
    setRemovingFallbackId(id)
    setError('')
    try {
      await sdk.users.removeFallbackLlmKey(provider, id)
      setFallbackKeys((prev) => ({ ...prev, [provider]: (prev[provider] ?? []).filter((k) => k.id !== id) }))
    } catch (err: any) {
      setError(err?.message ?? 'Failed to remove fallback key')
    } finally {
      setRemovingFallbackId(null)
    }
  }

  function updateDomainDraft(id: string, patch: Partial<DomainDraft>) {
    setDomainDrafts((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] ?? {
          provider: 'manual',
          status: 'pending',
          targetHost: '',
          proxyInstructions: '',
        }),
        ...patch,
      },
    }))
  }

  async function handleAddDomain() {
    const candidate = newDomain.trim()
    if (!candidate) {
      setError('Domain is required.')
      return
    }

    setIsSavingDomain(true)
    setError('')
    setStatus('')

    try {
      const created = await sdk.users.createDomain({
        domain: candidate,
        provider: newDomainProvider,
        status: newDomainStatus,
        targetHost: newDomainTargetHost.trim() || null,
        proxyInstructions: newDomainInstructions.trim() || null,
      })
      setDomains((prev) => [created, ...prev])
      setDomainDrafts((prev) => ({ ...prev, [created.id]: toDomainDraft(created) }))
      setNewDomain('')
      setNewDomainProvider('manual')
      setNewDomainStatus('pending')
      setNewDomainTargetHost('')
      setNewDomainInstructions('')
      setStatus(`Domain ${created.domain} added.`)
    } catch (err: any) {
      setError(err?.message ?? 'Failed to add domain')
    } finally {
      setIsSavingDomain(false)
    }
  }

  async function handleSaveDomain(id: string) {
    const draft = domainDrafts[id]
    if (!draft) {
      return
    }

    setUpdatingDomainId(id)
    setError('')
    setStatus('')

    try {
      const updated = await sdk.users.updateDomain(id, {
        provider: draft.provider,
        status: draft.status,
        targetHost: draft.targetHost.trim() || null,
        proxyInstructions: draft.proxyInstructions.trim() || null,
      })
      setDomains((prev) => prev.map((domain) => (domain.id === id ? updated : domain)))
      setDomainDrafts((prev) => ({ ...prev, [id]: toDomainDraft(updated) }))
      setStatus(`Domain ${updated.domain} updated.`)
    } catch (err: any) {
      setError(err?.message ?? 'Failed to update domain')
    } finally {
      setUpdatingDomainId((current) => (current === id ? null : current))
    }
  }

  async function handleDeleteDomain(id: string) {
    const domainLabel = domains.find((domain) => domain.id === id)?.domain ?? 'Domain'
    setDeletingDomainId(id)
    setError('')
    setStatus('')

    try {
      await sdk.users.deleteDomain(id)
      setDomains((prev) => prev.filter((domain) => domain.id !== id))
      setDomainDrafts((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setStatus(`${domainLabel} removed.`)
    } catch (err: any) {
      setError(err?.message ?? 'Failed to remove domain')
    } finally {
      setDeletingDomainId((current) => (current === id ? null : current))
    }
  }

  const providers: Provider[] = PROVIDERS

  return (
    <div className="mx-auto max-w-[1100px] space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-900">AI Models &amp; Keys</h1>
          <p className="mt-1 text-sm text-slate-500">
            Signed in as <span className="font-medium text-slate-700">{profileEmail || authUser?.email || '...'}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={isLoading}
          className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          {isLoading ? 'Refreshing...' : 'Refresh'}
        </button>
      </header>

      {/* Main Provider Banner: APIsRouter (https://apisrouter.dev/?ref=openagents) + BYOK */}
      <section className="relative overflow-hidden rounded-2xl border-2 border-violet-300 bg-gradient-to-br from-violet-950 via-slate-900 to-fuchsia-950 p-5 text-white shadow-lg">
        <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-fuchsia-500/20 blur-3xl" />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-violet-400/40 bg-violet-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-violet-200">
              <Sparkles className="h-3.5 w-3.5 text-fuchsia-300" />
              ★ Official Main Provider + Bring Your Own Key (BYOK)
            </div>
            <h2 className="text-xl font-bold tracking-tight text-white">
              Power OpenAgents with{' '}
              <a
                href="https://apisrouter.dev/?ref=openagents"
                target="_blank"
                rel="noreferrer noopener"
                className="underline decoration-fuchsia-400 underline-offset-4 hover:text-fuchsia-200"
              >
                APIsRouter (apisrouter.dev)
              </a>{' '}
              — or Bring Your Own Key
            </h2>
            <p className="text-xs leading-relaxed text-slate-300">
              Create your account on{' '}
              <a
                href="https://apisrouter.dev/?ref=openagents"
                target="_blank"
                rel="noreferrer noopener"
                className="font-semibold text-fuchsia-300 underline underline-offset-2 hover:text-white"
              >
                https://apisrouter.dev/?ref=openagents
              </a>{' '}
              to get a single unified API key (<code className="font-mono text-fuchsia-200">apr-sk-live-...</code>) on{' '}
              <code className="font-mono text-fuchsia-200">https://apisrouter.dev/v1</code> that unlocks 93+ live frontier models including{' '}
              <strong>Claude Sonnet 5.5, Claude Opus 5.5, GPT-6.1 Sol Pro, GPT-6.1 Terra Pro, Gemini 4 Argon, Gemini 3.8 Flash, DeepSeek V4.1 Flash, DeepSeek V4 Pro, Kimi K2.7 Code, Kimi K3.1 Pro, Grok 4.7, Qwen3.8 Max Prime, Llama 4 Maverick, Mistral Large 4, and MiniMax M3.1 Flash</strong>. Prefer direct keys? You can also bring your own API key (BYOK) from Anthropic, OpenAI, Google Gemini, OpenRouter, NVIDIA NIM, Groq, DeepSeek, or local Ollama below.
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <a
                href="https://apisrouter.dev/?ref=openagents"
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-md transition hover:brightness-110"
              >
                Create Account &amp; Get API Key at apisrouter.dev
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                onClick={() => {
                  setActiveProvider('apisrouter')
                  const el = document.getElementById('provider-card-apisrouter')
                  el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                Select APIsRouter as Active LLM
              </button>
            </div>
          </div>

          {/* Quick-save APIsRouter key inline */}
          <div className="w-full rounded-xl border border-white/15 bg-black/30 p-4 backdrop-blur-md lg:max-w-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-violet-200">Quick-Add APIsRouter Key</span>
              {existingKeys.some((k) => k.provider === 'apisrouter') && (
                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  Key Saved ({existingKeys.find((k) => k.provider === 'apisrouter')?.apiKey})
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Paste your key from <span className="font-mono text-slate-300">apisrouter.dev</span> to save and activate it immediately:
            </p>
            <div className="mt-2.5 flex gap-2">
              <input
                type={cards.apisrouter.showKey ? 'text' : 'password'}
                name="oa-apisrouter-key-quick"
                autoComplete="off"
                data-lpignore="true"
                data-1p-ignore="true"
                data-form-type="other"
                value={cards.apisrouter.apiKey}
                onChange={(e) => updateCard('apisrouter', { apiKey: e.target.value })}
                placeholder="apr-sk-live-... (from apisrouter.dev)"
                className="h-9 flex-1 rounded-lg border border-white/20 bg-white/10 px-3 text-xs text-white placeholder-slate-400 outline-none focus:border-fuchsia-400"
              />
              <button
                type="button"
                disabled={cards.apisrouter.isSaving || !cards.apisrouter.apiKey.trim()}
                onClick={async () => {
                  setActiveProvider('apisrouter')
                  await handleSaveKey('apisrouter')
                  await sdk.users.updateSettings({
                    preferredProvider: 'apisrouter',
                    preferredModel: activeProvider === 'apisrouter' && activeModel ? activeModel : 'claude-sonnet-5.5',
                  })
                  setStatus('APIsRouter (apisrouter.dev) key saved and set as your active provider (claude-sonnet-5.5)!')
                }}
                className="h-9 shrink-0 rounded-lg bg-fuchsia-500 px-3.5 text-xs font-bold text-white transition hover:bg-fuchsia-400 disabled:opacity-50"
              >
                {cards.apisrouter.isSaving ? 'Saving...' : 'Save & Activate'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Voice keys shortcut */}
      <Link
        href="/settings/voice"
        className="flex items-center gap-3 rounded-2xl border border-rose-200 bg-gradient-to-br from-rose-50 via-white to-orange-50 p-4 shadow-sm transition hover:border-rose-300"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-orange-500 text-white">
          <Mic size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-slate-900">
            Fish Audio 2.0 & Neural Voice Settings (Off by Default)
          </span>
          <span className="block text-xs text-slate-500">
            Robotic browser voices are disabled. Add your free Fish Audio 2.0 developer key here and pick an American voice when you want spoken replies.
          </span>
        </span>
        <span className="text-xs font-semibold text-rose-600">Configure Voice →</span>
      </Link>

      {/* Active Provider Bar */}
      <section className="relative overflow-hidden rounded-2xl border border-rose-200 bg-gradient-to-br from-rose-50 via-white to-orange-50 p-5 shadow-sm">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(244,63,94,0.08),transparent_60%)]" />
        <div className="relative">
          <h2 className="text-base font-semibold text-slate-900">Active LLM</h2>
          <p className="mt-0.5 text-xs text-slate-500">The provider and model used for every agent run across web and mobile.</p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setActiveProvider('apisrouter')
                setActiveModel('claude-sonnet-5.5')
                if (typeof window !== 'undefined') {
                  window.localStorage.setItem('openagents.preferred-provider', 'apisrouter')
                  window.localStorage.setItem('openagents.preferred-model', 'claude-sonnet-5.5')
                }
                await sdk.users.updateSettings({
                  preferredProvider: 'apisrouter',
                  preferredModel: 'claude-sonnet-5.5',
                  customSystemPrompt: customSystemPrompt.trim() || null,
                }).catch(() => {})
                const label = `${PROVIDER_META.apisrouter.label} - claude-sonnet-5.5`
                setStatus(`Saved: ${label}`)
                setSavedActiveLabel(label)
                setTimeout(() => setSavedActiveLabel(''), 3000)
              }}
              className={`h-9 rounded-lg px-3.5 text-xs font-semibold transition ${
                activeProvider === 'apisrouter'
                  ? 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  : 'border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100'
              }`}
            >
              {activeProvider === 'apisrouter'
                ? '✓ Using APIsRouter (93+ Frontier Models)'
                : 'Use APIsRouter (Recommended — 93+ Models)'}
            </button>
            <span className="text-[11px] text-slate-500">Saves provider + model across all your devices.</span>
          </div>

          <div className="mt-4 flex flex-wrap items-end gap-3">
            {/* Provider select */}
            <label className="flex w-full flex-col gap-1 sm:w-auto">
              <span className="text-xs font-medium text-slate-500">Provider</span>
              <select
                value={activeProvider}
                onChange={(e) => setActiveProvider(e.target.value as Provider)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100 sm:w-auto"
              >
                {providers.map((p) => (
                  <option key={p} value={p}>{PROVIDER_META[p].label}</option>
                ))}
              </select>
            </label>

            {/* Model select */}
            <label className="flex w-full flex-col gap-1 sm:min-w-[280px]">
              <span className="text-xs font-medium text-slate-500">Model</span>
              <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                {activeProvider === 'ollama' ? (
                  modelOptions.length > 0 ? (
                    <select
                      value={activeModel}
                      onChange={(e) => setActiveModel(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100 sm:min-w-[240px]"
                    >
                      {modelOptions.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={activeModel}
                      onChange={(e) => setActiveModel(e.target.value)}
                      placeholder="Type model id (e.g. hf.co/JonathanColetti/Qwen3.8-27B-Uncensored-GGUF:Q4_K_M)"
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100 sm:min-w-[240px]"
                    />
                  )
                ) : (
                  <ModelPicker
                    models={modelOptions}
                    value={activeModel}
                    onChange={(m) => {
                      setActiveModel(m)
                      if (typeof window !== 'undefined') {
                        window.localStorage.setItem('openagents.preferred-provider', activeProvider)
                        window.localStorage.setItem('openagents.preferred-model', m)
                      }
                      void sdk.users.updateSettings({
                        preferredProvider: activeProvider,
                        preferredModel: m,
                      }).then(() => {
                        const label = `${PROVIDER_META[activeProvider].label} - ${m}`
                        setStatus(`Saved: ${label}`)
                        setSavedActiveLabel(label)
                        setTimeout(() => setSavedActiveLabel(''), 3000)
                      }).catch(() => {})
                    }}
                    placeholder="Select a model"
                  />
                )}

                {activeProvider === 'ollama' && (
                  <button
                    type="button"
                    onClick={() => void loadOllamaModels(cards.ollama.baseUrl || undefined)}
                    disabled={ollamaModelsStatus === 'loading'}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 sm:w-auto"
                  >
                    {ollamaModelsStatus === 'loading' ? 'Loading...' : 'Refresh models'}
                  </button>
                )}
                {activeProvider !== 'ollama' && (
                  <button
                    type="button"
                    onClick={() => void loadLiveModels(
                      activeProvider,
                      cards[activeProvider]?.baseUrl || undefined,
                      cards[activeProvider]?.apiKey.trim() || cards[activeProvider]?.loginPassword.trim() || undefined,
                    )}
                    disabled={liveModelsStatus === 'loading'}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 sm:w-auto"
                  >
                    {liveModelsStatus === 'loading' ? 'Loading...' : 'Refresh models'}
                  </button>
                )}
              </div>

              {activeProvider === 'ollama' && (
                <span className={`text-[11px] ${ollamaModelsStatus === 'error' ? 'text-red-500' : 'text-slate-500'}`}>
                  {ollamaModelsStatus === 'loaded' && ollamaModels.length > 0 && `Found ${ollamaModels.length} model${ollamaModels.length === 1 ? '' : 's'} via Ollama.`}
                  {ollamaModelsStatus === 'loaded' && ollamaModels.length === 0 && 'No Ollama models found at this endpoint. Run "ollama pull <model>".'}
                  {ollamaModelsStatus === 'error' && `Could not load local models: ${ollamaModelsError}`}
                  {ollamaModelsStatus === 'idle' && 'Load models from your configured Ollama server.'}
                </span>
              )}
              {activeProvider !== 'ollama' && (
                <span className="text-[11px] text-slate-500">
                  {liveModelsStatus === 'loading' && 'Loading live model catalog from provider...'}
                  {liveModelsStatus === 'loaded' && liveModelsSource === 'live' && `Live catalog: ${liveModels.length} models. Pick any, or type a custom id.`}
                  {liveModelsStatus === 'loaded' && liveModelsSource === 'curated' && `Curated 2026 catalog (${modelOptions.length} models). Add your API key below for live discovery, or pick any model.`}
                  {liveModelsStatus === 'error' && `Curated 2026 catalog (${modelOptions.length} models). Pick any model, or type a custom id.`}
                  {liveModelsStatus === 'idle' && 'Loading provider model catalog...'}
                </span>
              )}
            </label>

            <div className="flex w-full flex-col items-start gap-1 sm:w-auto">
              <button
                type="button"
                onClick={() => void handleSaveActive()}
                disabled={isSavingActive}
                className={`h-10 w-full rounded-lg px-5 text-sm font-semibold text-white shadow-sm disabled:opacity-50 transition-colors sm:w-auto ${
                  savedActiveLabel ? 'bg-emerald-500 hover:bg-emerald-600' : 'bg-rose-500 hover:bg-rose-600'
                }`}
              >
                {isSavingActive ? 'Saving...' : savedActiveLabel ? 'Saved' : 'Save'}
              </button>
              {savedActiveLabel && (
                <span className="text-[11px] text-emerald-600 font-medium">{savedActiveLabel}</span>
              )}
            </div>
          </div>

          {/* Custom system prompt */}
          <div className="mt-4 rounded-2xl border border-slate-200 bg-white/80 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {providerCapability.label} routing profile
                </p>
                <p className="mt-1 text-xs text-slate-500">{providerCapability.bestFor}</p>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">
                  tool use: {providerCapability.toolUse}
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">
                  latency: {providerCapability.latency}
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">
                  context: {providerCapability.contextProfile}
                </span>
              </div>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Strengths</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {providerCapability.strengths.map((strength) => (
                    <span key={strength} className="rounded-full bg-emerald-50 px-2 py-1 text-[11px] text-emerald-700">
                      {strength}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Routing caution</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {providerCapability.cautions.map((caution) => (
                    <span key={caution} className="rounded-full bg-amber-50 px-2 py-1 text-[11px] text-amber-700">
                      {caution}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Selected model hint: {describeModelSelection(activeProvider, activeModel)}
            </p>
          </div>

          <label className="mt-4 block">
            <span className="text-xs font-medium text-slate-500">Custom System Prompt</span>
            <textarea
              value={customSystemPrompt}
              onChange={(e) => setCustomSystemPrompt(e.target.value)}
              rows={4}
              placeholder="Override the default system prompt..."
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100"
            />
          </label>
        </div>
      </section>

      {/* Provider Cards */}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => void handleTestAll()}
          disabled={isTestingAll}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          {isTestingAll ? 'Testing all...' : 'Test All Providers'}
        </button>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {providers.map((provider) => {
          const meta = PROVIDER_META[provider]
          const card = cards[provider]
          const existing = existingKeys.find((k) => k.provider === provider)
          const isConfigured = !!existing
          const isActive = activeProvider === provider
          const canSaveCredentials =
            meta.isKeyless
            || card.apiKey.trim().length > 0
            || Boolean(existing)

          return (
            <div
              id={`provider-card-${provider}`}
              key={provider}
              className={`relative flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition-all ${
                isActive ? `ring-2 ${meta.ring} border-transparent` : provider === 'apisrouter' ? 'border-violet-300 ring-1 ring-violet-200' : 'border-slate-200'
              }`}
            >
              {/* Card header */}
              <div className={`bg-gradient-to-br ${meta.gradient} px-4 py-3 text-white`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {meta.icon}
                    <span className="font-semibold">{meta.label}</span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      isConfigured
                        ? 'bg-white/20 text-white'
                        : 'bg-black/10 text-white/70'
                    }`}
                  >
                    {isConfigured ? 'Configured' : 'Not set'}
                  </span>
                </div>
                {isActive && (
                  <p className="mt-1 text-[11px] text-white/80">Active provider</p>
                )}
              </div>

              {/* Card body */}
              <div className="flex flex-1 flex-col gap-3 p-4">
                {meta.isKeyless ? (
                  /* Ollama: URL input */
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-slate-500">{meta.inputLabel}</span>
                    <input
                      type="text"
                      autoComplete="off"
                      value={card.baseUrl}
                      onChange={(e) => updateCard(provider, { baseUrl: e.target.value })}
                      placeholder={DEFAULT_OLLAMA_BASE_URL}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-700 outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                    />
                    <p className="text-[11px] italic text-slate-400">Ollama must be reachable from the API server host</p>
                  </label>
                ) : (
                  /* Cloud providers: API key + optional base URL */
                  <div className="space-y-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-slate-500">
                        {meta.inputLabel}
                        {isConfigured && (
                          <span className="ml-1 font-normal text-slate-400">
                            (stored: {existing?.apiKey ?? 'not-set'})
                          </span>
                        )}
                      </span>
                      <div className="relative">
                        <input
                          type={card.showKey ? 'text' : 'password'}
                          name={`oa-api-key-${provider}`}
                          autoComplete="off"
                          data-lpignore="true"
                          data-1p-ignore="true"
                          data-form-type="other"
                          value={card.apiKey}
                          onChange={(e) => updateCard(provider, { apiKey: e.target.value })}
                          placeholder={isConfigured ? 'Enter new key to update...' : provider === 'apisrouter' ? 'apr-sk-live-...' : provider === 'nvidia' ? 'nvapi-...' : 'sk-...'}
                          className="h-9 w-full rounded-lg border border-slate-200 py-0 pl-3 pr-9 text-sm text-slate-700 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100"
                        />
                        <button
                          type="button"
                          onClick={() => updateCard(provider, { showKey: !card.showKey })}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        >
                          {card.showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      {provider === 'apisrouter' && (
                        <span className="text-[11px] text-violet-600">
                          ★ Official Main Provider — create an account &amp; get your API key at{' '}
                          <a
                            href="https://apisrouter.dev/?ref=openagents"
                            target="_blank"
                            rel="noreferrer noopener"
                            className="font-semibold underline underline-offset-2 hover:text-violet-800"
                          >
                            https://apisrouter.dev/?ref=openagents
                          </a>
                        </span>
                      )}
                      {provider === 'nvidia' && (
                        <span className="text-[11px] italic text-slate-400">
                          Keys start with <span className="font-mono not-italic">nvapi-</span> — create one free at{' '}
                          <a href="https://build.nvidia.com/settings/api-keys" target="_blank" rel="noreferrer noopener" className="not-italic underline underline-offset-2 hover:text-slate-600">
                            build.nvidia.com
                          </a>
                          . The model list shows what your key can use.
                        </span>
                      )}
                      {provider === 'nvidia' && card.apiKey.trim() && !card.apiKey.trim().startsWith('nvapi-') && (
                        <span className="text-[11px] font-medium text-amber-600">
                          This doesn&apos;t look like an NVIDIA key — they start with nvapi-.
                        </span>
                      )}
                    </label>

                    {COMPATIBLE_PROVIDERS.includes(provider) && (
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-slate-500">
                          Base URL
                          {existing?.baseUrl && (
                            <span className="ml-1 font-normal text-slate-400">(stored)</span>
                          )}
                        </span>
                        <input
                          type="text"
                          name={`oa-base-url-${provider}`}
                          autoComplete="off"
                          data-lpignore="true"
                          data-1p-ignore="true"
                          value={card.baseUrl}
                          onChange={(e) => updateCard(provider, { baseUrl: e.target.value })}
                          placeholder={provider === 'custom' ? 'http://localhost:1234/v1' : 'Default endpoint (override optional)'}
                          className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-700 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100"
                        />
                        {provider === 'custom' && (
                          <span className="text-[11px] italic text-slate-400">Any OpenAI-compatible /v1 server — LM Studio, vLLM, llama.cpp. Localhost works without extra setup.</span>
                        )}
                        {provider === 'meta' && (
                          <span className="text-[11px] italic text-slate-400">Create a key at dev.meta.ai → API keys. Default endpoint https://api.meta.ai/v1.</span>
                        )}
                      </label>
                    )}
                  </div>
                )}

                {/* Test result */}
                {card.testStatus !== 'idle' && (
                  <div className={`flex items-center gap-1.5 text-xs ${
                    card.testStatus === 'ok' ? 'text-emerald-600' :
                    card.testStatus === 'error' ? 'text-red-500' : 'text-slate-500'
                  }`}>
                    {card.testStatus === 'testing' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {card.testStatus === 'ok' && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {card.testStatus === 'error' && <XCircle className="h-3.5 w-3.5" />}
                    <span>
                      {card.testStatus === 'testing' && 'Testing connection...'}
                      {card.testStatus === 'ok' && `Connected - ${card.testModel}`}
                      {card.testStatus === 'error' && card.testError}
                    </span>
                  </div>
                )}

                {/* Actions */}
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleTest(provider)}
                    disabled={card.testStatus === 'testing'}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {card.testStatus === 'testing' ? 'Testing...' : 'Test'}
                  </button>

                  {provider !== 'ollama' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveProvider(provider)
                        void loadLiveModels(
                          provider,
                          card.baseUrl.trim() || undefined,
                          card.apiKey.trim() || undefined,
                        )
                      }}
                      disabled={liveModelsStatus === 'loading' && activeProvider === provider}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Load Models
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleSaveKey(provider)}
                    disabled={card.isSaving || !canSaveCredentials}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 bg-gradient-to-br ${meta.gradient}`}
                  >
                    {card.isSaving ? 'Saving...' : 'Save Key'}
                  </button>

                  {isConfigured && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveKey(provider)}
                      className="ml-auto text-xs text-red-400 hover:text-red-600"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {/* Fallback / Rotation Keys */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">API Key Rotation &amp; Failover</h2>
            <p className="mt-1 text-xs text-slate-500">
              Add backup keys for each provider. When the primary key hits a rate-limit (429) or auth error (401), the next key is tried automatically.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {CLOUD_PROVIDERS.map((provider) => {
            const meta = PROVIDER_META[provider]
            const providerFallbacks = fallbackKeys[provider] ?? []
            return (
              <div key={provider} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center gap-2">
                  <div className={`flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br ${meta.gradient} text-white`}>
                    {meta.icon}
                  </div>
                  <p className="text-sm font-semibold text-slate-800">{meta.label}</p>
                  <span className="ml-auto rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {providerFallbacks.length} backup{providerFallbacks.length !== 1 ? 's' : ''}
                  </span>
                </div>

                <div className="mt-3 space-y-1.5">
                  {providerFallbacks.map((fb, idx) => (
                    <div key={fb.id} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs">
                      <span className="shrink-0 font-mono text-slate-400">#{idx + 1}</span>
                      <span className="flex-1 truncate text-slate-700">{fb.label || `Backup key ${idx + 1}`}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveFallbackKey(provider, fb.id)}
                        disabled={removingFallbackId === fb.id}
                        className="shrink-0 text-red-400 hover:text-red-600 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="mt-3 space-y-1.5">
                  <input
                    type="password"
                    name={`oa-fallback-key-${provider}`}
                    autoComplete="off"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    data-form-type="other"
                    value={newFallbackKey[provider] ?? ''}
                    onChange={(e) => setNewFallbackKey((prev) => ({ ...prev, [provider]: e.target.value }))}
                    placeholder="sk-..."
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none focus:border-rose-200 focus:ring-1 focus:ring-rose-100"
                  />
                  <input
                    type="text"
                    name={`oa-fallback-label-${provider}`}
                    autoComplete="off"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    value={newFallbackLabel[provider] ?? ''}
                    onChange={(e) => setNewFallbackLabel((prev) => ({ ...prev, [provider]: e.target.value }))}
                    placeholder="Label (optional)"
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none focus:border-rose-200 focus:ring-1 focus:ring-rose-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddFallbackKey(provider)}
                    disabled={isAddingFallback[provider] || !(newFallbackKey[provider] ?? '').trim()}
                    className={`flex h-8 w-full items-center justify-center gap-1 rounded-lg bg-gradient-to-br ${meta.gradient} text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {isAddingFallback[provider] ? 'Adding...' : 'Add Backup Key'}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Personal OpenAI-Compatible API Key */}
      <section className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/70 via-white to-violet-50/60 p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-indigo-600" />
              <h2 className="text-base font-semibold text-slate-900">Personal OpenAI-Compatible API Key</h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Plug OpenAgents Memory + your configured AI models directly into Cursor, VS Code, Raycast, or Siri Shortcuts.
            </p>
          </div>
          <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-700">
            {personalKeys.length} / 10 keys
          </span>
        </div>

        {/* Endpoint URL */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-medium text-slate-500">Base URL (OpenAI-compatible)</span>
            <code className="font-mono text-xs font-semibold text-slate-800">https://openagents.us/v1</code>
          </div>
          <button
            type="button"
            onClick={() => copyPersonalText('url', 'https://openagents.us/v1')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            {copiedPersonalField === 'url' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedPersonalField === 'url' ? 'Copied' : 'Copy URL'}
          </button>
        </div>

        {/* Generate Key Form */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newPersonalKeyLabel}
            onChange={(e) => setNewPersonalKeyLabel(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !isCreatingPersonalKey) void handleCreatePersonalKey() }}
            placeholder="Key label (e.g. Cursor, VS Code, Siri Shortcuts)"
            maxLength={80}
            className="h-9 min-w-[220px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
          />
          <button
            type="button"
            onClick={() => void handleCreatePersonalKey()}
            disabled={isCreatingPersonalKey || personalKeys.length >= 10}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isCreatingPersonalKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {isCreatingPersonalKey ? 'Generating...' : 'Generate Key'}
          </button>
        </div>

        {/* One-time created key banner */}
        {createdPersonalKey && (
          <div className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-emerald-900">
                Key created ({createdPersonalKey.label}) — copy it now, it will not be shown again:
              </p>
              <button
                type="button"
                onClick={() => setCreatedPersonalKey(null)}
                className="text-[11px] font-medium text-emerald-700 hover:underline"
              >
                Dismiss
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="flex-1 break-all rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900">
                {createdPersonalKey.apiKey}
              </code>
              <button
                type="button"
                onClick={() => copyPersonalText('key', createdPersonalKey.apiKey)}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                {copiedPersonalField === 'key' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedPersonalField === 'key' ? 'Copied' : 'Copy Key'}
              </button>
            </div>
          </div>
        )}

        {/* Existing Keys List */}
        {personalKeys.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {personalKeys.map((pk) => (
              <div
                key={pk.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-800">{pk.label}</span>
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                      {pk.keyPrefix}
                    </code>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Created {new Date(pk.createdAt).toLocaleDateString()}
                    {pk.lastUsedAt ? ` · Last used ${new Date(pk.lastUsedAt).toLocaleString()}` : ' · Never used'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevokePersonalKey(pk.id)}
                  disabled={revokingPersonalKeyId === pk.id}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {revokingPersonalKeyId === pk.id ? 'Revoking...' : 'Revoke'}
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Collapsible curl / Cursor Example */}
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowPersonalExample((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-700 hover:text-indigo-900"
          >
            {showPersonalExample ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            <Terminal className="h-3.5 w-3.5" />
            {showPersonalExample ? 'Hide curl / Cursor example' : 'Show curl / Cursor setup example'}
          </button>
          {showPersonalExample && (
            <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-950 p-3 text-[11px] text-slate-100">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-indigo-300">Cursor / VS Code / Raycast</span>
                <button
                  type="button"
                  onClick={() =>
                    copyPersonalText(
                      'curl',
                      `curl https://openagents.us/v1/chat/completions \\\n  -H "Authorization: Bearer ${createdPersonalKey?.apiKey || 'oa_YOUR_KEY'}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"openagents-auto","messages":[{"role":"user","content":"What do you know about my current projects?"}]}'`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[10px] font-medium text-slate-200 hover:bg-slate-700"
                >
                  {copiedPersonalField === 'curl' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {copiedPersonalField === 'curl' ? 'Copied' : 'Copy curl'}
                </button>
              </div>
              <p className="text-slate-300">
                Set <strong>Override OpenAI Base URL</strong> to <code className="text-emerald-300">https://openagents.us/v1</code>, paste your <code className="text-emerald-300">oa_...</code> key as the API Key, and use model <code className="text-emerald-300">openagents-auto</code>.
              </p>
              <pre className="overflow-x-auto whitespace-pre-wrap font-mono leading-relaxed text-slate-200">{`curl https://openagents.us/v1/chat/completions \\
  -H "Authorization: Bearer ${createdPersonalKey?.apiKey || 'oa_YOUR_KEY'}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"openagents-auto","messages":[{"role":"user","content":"What do you know about my current projects?"}]}'`}</pre>
            </div>
          )}
        </div>
      </section>

      {/* Security Center — 2FA, Sessions & AI Firewall */}
      <section className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/70 via-white to-teal-50/60 p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-emerald-600" />
              <h2 className="text-base font-semibold text-slate-900">Security Center — 2FA, Sessions &amp; AI Firewall</h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Protect your account with TOTP two-factor authentication, verify tamper-evident audit logs, and guard outgoing prompts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                securityPosture.score >= 80
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : securityPosture.score >= 50
                    ? 'border-amber-200 bg-amber-50 text-amber-700'
                    : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {isLoadingSecurity ? 'Score: …' : `Security Score: ${securityPosture.score}/100`}
            </span>
            <button
              type="button"
              onClick={() => void handleVerifyAuditChain()}
              disabled={isVerifyingChain}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                securityPosture.auditChainVerified === true
                  ? 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50'
                  : securityPosture.auditChainVerified === false
                    ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isVerifyingChain ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : securityPosture.auditChainVerified === true ? (
                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
              ) : securityPosture.auditChainVerified === false ? (
                <ShieldAlert className="h-3 w-3 text-red-600" />
              ) : (
                <ShieldCheck className="h-3 w-3 text-slate-500" />
              )}
              {isVerifyingChain
                ? 'Verifying...'
                : securityPosture.auditChainVerified === true
                  ? 'Verified'
                  : 'Verify Chain'}
            </button>
          </div>
        </div>

        {securityToast && (
          <div
            className={`mt-3 rounded-xl border px-3 py-2 text-xs font-medium ${
              securityToast.kind === 'error'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {securityToast.text}
          </div>
        )}

        {/* AI Firewall Toggles */}
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-800">Secret &amp; PII Redaction Firewall</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Auto-redacts API keys, private keys, and JWTs before prompts leave OpenAgents.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={securityPosture.secretRedaction}
              disabled={isUpdatingPolicy === 'secretRedaction'}
              onClick={() => void handleToggleSecurityPolicy('secretRedaction')}
              className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                securityPosture.secretRedaction ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  securityPosture.secretRedaction ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-800">Prompt-Injection Guard</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Flags untrusted injection attempts in web/file inputs before execution.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={securityPosture.promptInjectionGuard}
              disabled={isUpdatingPolicy === 'promptInjectionGuard'}
              onClick={() => void handleToggleSecurityPolicy('promptInjectionGuard')}
              className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                securityPosture.promptInjectionGuard ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  securityPosture.promptInjectionGuard ? 'translate-x-4' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Authenticator 2FA (TOTP) */}
        <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-slate-600" />
              <div>
                <p className="text-xs font-semibold text-slate-800">Authenticator 2FA (TOTP)</p>
                <p className="text-[11px] text-slate-500">
                  Require a 6-digit code from Google Authenticator, 1Password, or Authy at sign-in.
                </p>
              </div>
            </div>
            {securityPosture.totpEnabled ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                <CheckCircle2 className="h-3 w-3" />
                2FA Active
              </span>
            ) : !twoFaSetup ? (
              <button
                type="button"
                onClick={() => void handleStart2faSetup()}
                disabled={isStarting2fa}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {isStarting2fa ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                {isStarting2fa ? 'Starting...' : 'Enable 2FA'}
              </button>
            ) : null}
          </div>

          {!securityPosture.totpEnabled && twoFaSetup && (
            <div className="mt-3 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-emerald-900">
                  Add this secret to your authenticator app, then enter the 6-digit code below:
                </p>
                <button
                  type="button"
                  onClick={() => setTwoFaSetup(null)}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>

              {twoFaSetup.secret && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-slate-600">Base32 Secret:</span>
                  <code className="flex-1 break-all rounded-lg border border-emerald-200 bg-white px-2.5 py-1 font-mono text-xs text-slate-900">
                    {twoFaSetup.secret}
                  </code>
                  <button
                    type="button"
                    onClick={() => copySecurityText('secret', twoFaSetup.secret)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {copiedSecurityField === 'secret' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copiedSecurityField === 'secret' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}

              {twoFaSetup.otpauthUrl && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-slate-600">otpauth URI:</span>
                  <code className="flex-1 break-all rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-700">
                    {twoFaSetup.otpauthUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => copySecurityText('uri', twoFaSetup.otpauthUrl)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {copiedSecurityField === 'uri' ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    {copiedSecurityField === 'uri' ? 'Copied' : 'Copy URI'}
                  </button>
                </div>
              )}

              {twoFaSetup.backupCodes.length > 0 && (
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-700">
                      Backup Codes (save these somewhere safe):
                    </span>
                    <button
                      type="button"
                      onClick={() => copySecurityText('backup', twoFaSetup.backupCodes.join('\n'))}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:underline"
                    >
                      {copiedSecurityField === 'backup' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedSecurityField === 'backup' ? 'Copied codes' : 'Copy all'}
                    </button>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {twoFaSetup.backupCodes.map((code) => (
                      <code
                        key={code}
                        className="rounded-md border border-slate-200 bg-white px-2 py-1 text-center font-mono text-[11px] text-slate-800"
                      >
                        {code}
                      </code>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  value={totpVerifyCode}
                  onChange={(e) => setTotpVerifyCode(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !isVerifying2fa) void handleConfirm2fa() }}
                  placeholder="6-digit code"
                  className="h-9 w-36 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs tracking-widest text-slate-800 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
                />
                <button
                  type="button"
                  onClick={() => void handleConfirm2fa()}
                  disabled={isVerifying2fa || !totpVerifyCode.trim()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {isVerifying2fa ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  {isVerifying2fa ? 'Verifying...' : 'Confirm & Activate 2FA'}
                </button>
              </div>
            </div>
          )}

          {securityPosture.totpEnabled && (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                value={totpDisableCode}
                onChange={(e) => setTotpDisableCode(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !isDisabling2fa) void handleDisable2fa() }}
                placeholder="6-digit code to disable"
                className="h-8 w-44 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-800 outline-none focus:border-red-300 focus:ring-2 focus:ring-red-100"
              />
              <button
                type="button"
                onClick={() => void handleDisable2fa()}
                disabled={isDisabling2fa || !totpDisableCode.trim()}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-600 hover:bg-red-100 disabled:opacity-50"
              >
                {isDisabling2fa ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {isDisabling2fa ? 'Disabling...' : 'Disable 2FA'}
              </button>
            </div>
          )}
        </div>

        {/* Sign Out All Devices */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
          <div>
            <p className="text-xs font-semibold text-slate-800">Active Sessions</p>
            <p className="text-[11px] text-slate-500">
              Immediately invalidate every active JWT and refresh token across all browsers and devices.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRevokeAllSessions()}
            disabled={isRevokingSessions}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-600 hover:bg-red-100 disabled:opacity-50"
          >
            {isRevokingSessions ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
            {isRevokingSessions ? 'Signing out...' : 'Sign Out All Devices'}
          </button>
        </div>
      </section>

      {/* Account & Privacy */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Account &amp; Privacy</h2>
        <p className="mt-1 text-xs text-slate-500">
          Your API keys are encrypted at rest (AES-256-GCM) and never shown again after saving. Download your data or permanently delete your account at any time.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const data = await sdk.client.get<unknown>('/api/v1/users/me/export')
                const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
                const a = document.createElement('a')
                a.href = URL.createObjectURL(blob)
                a.download = `openagents-export-${new Date().toISOString().slice(0, 10)}.json`
                a.click()
                URL.revokeObjectURL(a.href)
              } catch (err: any) {
                setError(err?.message ?? 'Export failed')
              }
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Download my data
          </button>
          <button
            type="button"
            onClick={async () => {
              const pw = window.prompt('This permanently deletes your account, chats, and keys. Enter your password to confirm:')
              if (!pw) return
              try {
                await sdk.client.deleteWithBody<unknown>('/api/v1/users/me', { password: pw })
                window.localStorage.clear()
                window.location.href = '/'
              } catch (err: any) {
                let msg = err?.message ?? 'Delete failed'
                try { msg = JSON.parse(msg)?.message || msg } catch { /* keep raw */ }
                setError(msg)
              }
            }}
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-100"
          >
            Delete my account
          </button>
        </div>
      </section>

      {/* Domains */}
      <section className="relative overflow-hidden rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-50 via-white to-cyan-50 p-5 shadow-sm">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(14,165,233,0.1),transparent_60%)]" />
        <div className="relative space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Domains and Public Access</h2>
              <p className="mt-1 text-xs text-slate-500">
                Add each domain you want to use and store reverse-proxy setup details for Ubuntu deployment.
              </p>
            </div>
            <span className="rounded-full border border-sky-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600">
              {domains.length} domain{domains.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="rounded-xl border border-sky-100 bg-white/90 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Plus className="h-4 w-4 text-sky-600" />
              Add domain
            </div>

            <div className="mt-3 grid gap-3 lg:grid-cols-4">
              <label className="flex flex-col gap-1 lg:col-span-2">
                <span className="text-xs font-medium text-slate-500">Domain</span>
                <input
                  type="text"
                  value={newDomain}
                  onChange={(event) => setNewDomain(event.target.value)}
                  placeholder="agent.example.com"
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-500">Provider</span>
                <select
                  value={newDomainProvider}
                  onChange={(event) => setNewDomainProvider(event.target.value as UserDomainProvider)}
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                >
                  {DOMAIN_PROVIDERS.map((provider) => (
                    <option key={provider} value={provider}>
                      {DOMAIN_PROVIDER_LABELS[provider]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-500">Status</span>
                <select
                  value={newDomainStatus}
                  onChange={(event) => setNewDomainStatus(event.target.value as UserDomainStatus)}
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                >
                  {DOMAIN_STATUSES.map((statusValue) => (
                    <option key={statusValue} value={statusValue}>
                      {DOMAIN_STATUS_LABELS[statusValue]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-500">Target host (optional)</span>
                <input
                  type="text"
                  value={newDomainTargetHost}
                  onChange={(event) => setNewDomainTargetHost(event.target.value)}
                  placeholder={DEFAULT_DOMAIN_TARGET_HOST}
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-500">Proxy notes (optional)</span>
                <input
                  type="text"
                  value={newDomainInstructions}
                  onChange={(event) => setNewDomainInstructions(event.target.value)}
                  placeholder="Use Caddy on port 443 and forward to 3000"
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                />
              </label>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleAddDomain()}
                disabled={isSavingDomain}
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {isSavingDomain ? 'Adding...' : 'Add domain'}
              </button>
              <span className="text-[11px] text-slate-500">
                Use the host and port where your OpenAgents web app is listening on Ubuntu.
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Link2 className="h-4 w-4 text-slate-600" />
              External access checklist
            </div>
            <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-slate-600">
              <li>Create DNS records (A/AAAA or CNAME) pointing your domain to your public server IP.</li>
              <li>Allow inbound ports 80 and 443 in Ubuntu firewall and cloud security rules.</li>
              <li>Run a reverse proxy (Caddy/Nginx/Cloudflare) forwarding your domain to the target host.</li>
              <li>Enable HTTPS and then test from a different network, not only localhost.</li>
            </ol>
          </div>

          {domains.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white/80 px-4 py-6 text-center text-sm text-slate-500">
              No domains added yet.
            </div>
          ) : (
            <div className="space-y-3">
              {domains.map((domain) => {
                const draft = domainDrafts[domain.id] ?? toDomainDraft(domain)
                const isSaving = updatingDomainId === domain.id
                const isDeleting = deletingDomainId === domain.id
                const snippet = domainSetupSnippet(domain.domain, draft.provider, draft.targetHost)

                return (
                  <article key={domain.id} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">{domain.domain}</h3>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          Last updated {new Date(domain.updatedAt).toLocaleString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDomain(domain.id)}
                        disabled={isDeleting}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {isDeleting ? 'Removing...' : 'Remove'}
                      </button>
                    </div>

                    <div className="mt-3 grid gap-3 md:grid-cols-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-slate-500">Provider</span>
                        <select
                          value={draft.provider}
                          onChange={(event) => updateDomainDraft(domain.id, { provider: event.target.value as UserDomainProvider })}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                        >
                          {DOMAIN_PROVIDERS.map((provider) => (
                            <option key={provider} value={provider}>
                              {DOMAIN_PROVIDER_LABELS[provider]}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-slate-500">Status</span>
                        <select
                          value={draft.status}
                          onChange={(event) => updateDomainDraft(domain.id, { status: event.target.value as UserDomainStatus })}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                        >
                          {DOMAIN_STATUSES.map((statusValue) => (
                            <option key={statusValue} value={statusValue}>
                              {DOMAIN_STATUS_LABELS[statusValue]}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-slate-500">Target host</span>
                        <input
                          type="text"
                          value={draft.targetHost}
                          onChange={(event) => updateDomainDraft(domain.id, { targetHost: event.target.value })}
                          placeholder={DEFAULT_DOMAIN_TARGET_HOST}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                        />
                      </label>
                    </div>

                    <label className="mt-3 flex flex-col gap-1">
                      <span className="text-xs font-medium text-slate-500">Proxy notes</span>
                      <textarea
                        value={draft.proxyInstructions}
                        onChange={(event) => updateDomainDraft(domain.id, { proxyInstructions: event.target.value })}
                        rows={2}
                        placeholder="Optional notes for your deployment"
                        className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                      />
                    </label>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSaveDomain(domain.id)}
                        disabled={isSaving || isDeleting}
                        className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
                      >
                        {isSaving ? 'Saving...' : 'Save domain settings'}
                      </button>
                      <span className="text-[11px] text-slate-500">
                        Provider template: {DOMAIN_PROVIDER_LABELS[draft.provider]}
                      </span>
                    </div>

                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-950 p-3">
                      <pre className="whitespace-pre-wrap text-[11px] leading-relaxed text-slate-100">{snippet}</pre>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {/* Status / Error */}
      {(error || status) && (
        <div
          className={`rounded-xl px-4 py-3 text-sm ${
            error
              ? 'border border-red-200 bg-red-50 text-red-700'
              : 'border border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          {error || status}
        </div>
      )}
    </div>
  )
}
