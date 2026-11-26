'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  CreditCard,
  Gift,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { sdk } from '@/stores/auth'
import { useUIStore } from '@/stores/ui'

type BillingPlanId = 'free' | 'pro' | 'team'
type PayPalCheckoutId = 'pro' | 'team' | 'pro_annual' | 'team_annual' | 'pack_5' | 'pack_15' | 'pack_30'
type BillingUsageMetric = 'messages' | 'researchJobs' | 'agents' | 'voiceMinutes' | 'avatars' | 'storageMB'

interface CreditPack {
  id: 'pack_5' | 'pack_15' | 'pack_30'
  name: string
  credits: number
  amount: string
  currency: string
}

interface CreditsState {
  balance: number
  packs: CreditPack[]
}

interface ReferralState {
  code: string
  url: string
  referralsCount: number
  creditsEarned: number
}

const DEFAULT_CREDIT_PACKS: CreditPack[] = [
  { id: 'pack_5', name: '500 Credits Pack', credits: 500, amount: '5.00', currency: 'USD' },
  { id: 'pack_15', name: '1,800 Credits Pack', credits: 1800, amount: '15.00', currency: 'USD' },
  { id: 'pack_30', name: '4,000 Credits Pack', credits: 4000, amount: '30.00', currency: 'USD' },
]

interface BillingPlanLimits {
  messages: number
  researchJobs: number
  agents: number
  voiceMinutes: number
}

interface BillingPlanDefinition {
  id: BillingPlanId
  name: string
  priceLabel: string
  limits: BillingPlanLimits
  features: string[]
  purchasable: boolean
}

interface BillingPlanState {
  configured: boolean
  plan: BillingPlanId
  unlimited: boolean
  limits: BillingPlanLimits
  subscriptionStatus: string | null
  currentPeriodEnd: string | null
  hasCustomer: boolean
  plans: BillingPlanDefinition[]
}

interface BillingUsage {
  configured: boolean
  plan: BillingPlanId
  unlimited: boolean
  metrics: Array<{
    metric: BillingUsageMetric
    period: 'day' | 'month' | 'absolute'
    used: number
    limit: number
  }>
}

const METRIC_LABELS: Record<BillingUsageMetric, { title: string; unit: string }> = {
  messages: { title: 'Messages', unit: 'messages' },
  researchJobs: { title: 'Deep Research Jobs', unit: 'jobs' },
  agents: { title: 'Active Agents', unit: 'agents' },
  voiceMinutes: { title: 'Voice Minutes', unit: 'min' },
  avatars: { title: 'Realistic Avatars', unit: 'avatars' },
  storageMB: { title: 'Avatar Storage', unit: 'MB' },
}

export default function BillingPage() {
  const addToast = useUIStore((s) => s.addToast)
  const [planState, setPlanState] = useState<BillingPlanState | null>(null)
  const [usage, setUsage] = useState<BillingUsage | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [paypal, setPaypal] = useState<{ configured: boolean; mode: string } | null>(null)
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly')
  const [credits, setCredits] = useState<CreditsState | null>(null)
  const [referral, setReferral] = useState<ReferralState | null>(null)
  const [copiedRef, setCopiedRef] = useState(false)

  const loadBilling = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [planRes, usageRes, paypalRes, creditsRes, referralRes] = await Promise.all([
        sdk.client.get<BillingPlanState>('/api/v1/billing/plan'),
        sdk.client.get<BillingUsage>('/api/v1/billing/usage'),
        sdk.client
          .get<{ configured: boolean; mode: string }>('/api/v1/billing/paypal/status')
          .catch(() => null),
        sdk.client.get<CreditsState>('/api/v1/billing/credits').catch(() => null),
        sdk.client.get<ReferralState>('/api/v1/referrals/me').catch(() => null),
      ])
      setPlanState(planRes)
      setUsage(usageRes)
      setPaypal(paypalRes)
      setCredits(creditsRes)
      setReferral(referralRes)
    } catch (err: any) {
      setError(err?.message ?? 'Failed to load billing details')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadBilling()
  }, [loadBilling])

  // Returning from PayPal: ?paypal=return&token=<orderId> -> capture the order.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const status = params.get('paypal')
    const orderId = params.get('token')
    if (!status) return
    window.history.replaceState(null, '', '/billing')
    if (status === 'cancel') {
      addToast('info', 'PayPal checkout was cancelled.')
      return
    }
    if (status !== 'return' || !orderId) return
    setBusyAction('paypal-capture')
    sdk.client
      .post<{
        ok: boolean
        plan?: string
        pack?: string
        creditsAdded?: number
        balance?: number
      }>('/api/v1/billing/paypal/capture', { orderId })
      .then((res) => {
        if (res.pack) {
          const added = Number(res.creditsAdded || 0).toLocaleString()
          const bal = res.balance !== undefined ? ` Balance: ${Number(res.balance).toLocaleString()} credits.` : ''
          addToast('success', `Payment complete. Added ${added} credits.${bal}`)
        } else {
          addToast('success', `Payment complete. Your ${String(res.plan || '').toUpperCase()} plan is active.`)
        }
        void loadBilling()
      })
      .catch((err: any) => addToast('error', err?.message ?? 'Could not confirm the PayPal payment'))
      .finally(() => setBusyAction(null))
  }, [addToast, loadBilling])

  async function handlePayPalCheckout(plan: PayPalCheckoutId) {
    setBusyAction(plan)
    try {
      const res = await sdk.client.post<{ id: string; approveUrl: string | null }>(
        '/api/v1/billing/paypal/order',
        { plan },
      )
      if (res.approveUrl) {
        window.location.href = res.approveUrl
        return
      }
      addToast('error', 'PayPal did not return a checkout link. Please try again.')
    } catch (err: any) {
      addToast('error', err?.message ?? 'Could not start PayPal checkout')
    }
    setBusyAction(null)
  }

  function handleCopyReferral() {
    if (!referral?.url) return
    void navigator.clipboard.writeText(referral.url)
    setCopiedRef(true)
    addToast('success', 'Referral link copied to clipboard.')
    setTimeout(() => setCopiedRef(false), 1800)
  }

  const creditPacks = credits?.packs?.length ? credits.packs : DEFAULT_CREDIT_PACKS

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <CreditCard className="h-7 w-7 text-rose-600" />
            <h1 className="text-3xl font-semibold tracking-tight text-slate-900">
              Billing &amp; Usage
            </h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Manage your OpenAgents plan, track real-time usage quotas, and access billing invoices.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadBilling()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </header>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {busyAction === 'paypal-capture' && (
        <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800">
          <RefreshCw className="h-4 w-4 animate-spin" />
          <span>Confirming your PayPal payment…</span>
        </div>
      )}

      {planState && paypal && !paypal.configured && (
        <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-800">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div>
            <p className="font-semibold">Upgrades are temporarily unavailable</p>
            <p className="mt-0.5 text-xs text-emerald-700">
              PayPal checkout is being set up. You are on the Free plan limits shown below.
            </p>
          </div>
        </div>
      )}

      {/* Usage Progress Bars */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Current Usage</h2>
            <p className="text-xs text-slate-500">
              Active plan:{' '}
              <span className="font-semibold uppercase text-slate-800">
                {planState?.plan ?? 'free'}
              </span>
              {planState?.subscriptionStatus ? ` (${planState.subscriptionStatus})` : ''}
              {planState?.currentPeriodEnd
                ? ` • Renews ${new Date(planState.currentPeriodEnd).toLocaleDateString()}`
                : ''}
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(usage?.metrics ?? []).map((m) => {
            const meta = METRIC_LABELS[m.metric] ?? { title: m.metric, unit: '' }
            const isUnlimited = m.limit < 0 || usage?.unlimited
            const pct = isUnlimited ? 8 : Math.min(100, Math.round((m.used / Math.max(1, m.limit)) * 100))
            const nearLimit = !isUnlimited && pct >= 85
            return (
              <div key={m.metric} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">{meta.title}</span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium uppercase text-slate-500">
                    per {m.period}
                  </span>
                </div>
                <p className="mt-2 text-lg font-bold text-slate-900">
                  {m.used.toLocaleString()}{' '}
                  <span className="text-xs font-normal text-slate-500">
                    / {isUnlimited ? 'Unlimited' : `${m.limit.toLocaleString()} ${meta.unit}`}
                  </span>
                </p>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all ${
                      isUnlimited
                        ? 'bg-emerald-500'
                        : nearLimit
                          ? 'bg-rose-600'
                          : 'bg-slate-900'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Billing Cycle Toggle + Plan Cards */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Plans</h2>
            <p className="text-xs text-slate-500">
              Choose monthly or annual billing via PayPal.
            </p>
          </div>
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setBillingCycle('monthly')}
              className={`rounded-lg px-3 py-1.5 transition ${
                billingCycle === 'monthly'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('annual')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                billingCycle === 'annual'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Annual
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                Save 2 months
              </span>
            </button>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          {(planState?.plans ?? []).map((plan) => {
            const isCurrent = planState?.plan === plan.id
            const isPro = plan.id === 'pro'
            const checkoutPlan: PayPalCheckoutId | null =
              plan.id === 'free'
                ? null
                : billingCycle === 'annual'
                  ? (`${plan.id}_annual` as 'pro_annual' | 'team_annual')
                  : (plan.id as 'pro' | 'team')
            const displayPrice =
              plan.id === 'free'
                ? plan.priceLabel
                : billingCycle === 'annual'
                  ? plan.id === 'pro'
                    ? '$199 / yr'
                    : '$499 / yr'
                  : plan.id === 'pro'
                    ? '$20 / 30d'
                    : '$50 / 30d'
            const isBusy = Boolean(checkoutPlan && busyAction === checkoutPlan)
            const disableCheckout =
              (isCurrent && billingCycle === 'monthly') || isBusy || busyAction === 'paypal-capture'

            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-2xl border p-6 shadow-sm ${
                  isPro ? 'border-rose-300 bg-rose-50/20' : 'border-slate-200 bg-white'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-semibold text-slate-900">{plan.name}</h3>
                    {isCurrent && (
                      <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-semibold text-white">
                        Current Plan
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <p className="text-2xl font-bold text-slate-900">{displayPrice}</p>
                    {plan.id !== 'free' && billingCycle === 'annual' && (
                      <span className="text-xs font-medium text-emerald-700">365 days · Save 2 months</span>
                    )}
                  </div>

                  <ul className="mt-5 space-y-2.5 text-xs text-slate-700">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 pt-4 border-t border-slate-100">
                  {plan.id === 'free' ? (
                    <button
                      type="button"
                      disabled
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 text-xs font-semibold text-slate-500"
                    >
                      {isCurrent ? 'Active Free Plan' : 'Included Base Tier'}
                    </button>
                  ) : paypal?.configured && checkoutPlan ? (
                    <button
                      type="button"
                      onClick={() => void handlePayPalCheckout(checkoutPlan)}
                      disabled={disableCheckout}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0070ba] py-2.5 text-xs font-semibold text-white hover:bg-[#005ea6] disabled:opacity-50"
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      {isCurrent && billingCycle === 'monthly'
                        ? 'Current Plan'
                        : isBusy
                          ? 'Redirecting to PayPal...'
                          : isCurrent && billingCycle === 'annual'
                            ? 'Extend Annual with PayPal'
                            : billingCycle === 'annual'
                              ? 'Upgrade Annual with PayPal'
                              : 'Upgrade with PayPal'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 py-2.5 text-xs font-semibold text-slate-500"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Checkout unavailable
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Pay-As-You-Go Credit Packs */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Coins className="h-5 w-5 text-amber-500" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Pay-As-You-Go Credit Packs</h2>
              <p className="text-xs text-slate-500">
                Top up one-time credits via PayPal — credits never expire.
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-right">
            <div className="text-[11px] font-medium uppercase tracking-wide text-amber-700">Credit Balance</div>
            <div className="text-lg font-bold text-slate-900">
              {(credits?.balance ?? 0).toLocaleString()} <span className="text-xs font-medium text-slate-500">credits</span>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {creditPacks.map((pack) => {
            const isBusy = busyAction === pack.id
            const priceLabel = `$${Number(pack.amount).toFixed(0)}`
            return (
              <div
                key={pack.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4"
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-bold text-slate-900">{priceLabel}</span>
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-700 border border-slate-200">
                      {pack.credits.toLocaleString()} credits
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{pack.name}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePayPalCheckout(pack.id)}
                  disabled={!paypal?.configured || isBusy || busyAction === 'paypal-capture'}
                  className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0070ba] py-2 text-xs font-semibold text-white hover:bg-[#005ea6] disabled:opacity-50"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  {!paypal?.configured
                    ? 'Checkout unavailable'
                    : isBusy
                      ? 'Redirecting to PayPal...'
                      : `Buy ${pack.credits.toLocaleString()} credits (${priceLabel})`}
                </button>
              </div>
            )
          })}
        </div>
      </section>

      {/* Invite & Earn Credits */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Gift className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Invite &amp; Earn Credits</h2>
              <p className="text-xs text-slate-500">
                Share your referral link — you and your friend both earn 200 bonus credits when they sign up.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-center">
              <div className="font-bold text-slate-900">{(referral?.referralsCount ?? 0).toLocaleString()}</div>
              <div className="text-[10px] text-slate-500">Referrals</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-center">
              <div className="font-bold text-emerald-700">+{(referral?.creditsEarned ?? 0).toLocaleString()}</div>
              <div className="text-[10px] text-slate-500">Credits earned</div>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            type="text"
            readOnly
            value={referral?.url ?? 'Loading your referral link…'}
            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 outline-none"
          />
          <button
            type="button"
            onClick={handleCopyReferral}
            disabled={!referral?.url}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {copiedRef ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedRef ? 'Copied' : 'Copy link'}
          </button>
        </div>
      </section>
    </div>
  )
}
