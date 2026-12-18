"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Navbar } from "@/components/layout/navbar";
import { Footer } from "@/components/layout/footer";
import { ReferralLinkGenerator } from "@/components/affiliates/referral-link-generator";

interface ReferralMetric {
  id: string;
  label: string;
  value: string;
  change: string;
  isPositive: boolean;
}

interface RecentReferral {
  id: string;
  eventTitle: string;
  buyerAddress: string;
  commission: string;
  date: string;
  status: "completed" | "pending";
}

type ApiResponse = {
  metrics?: {
    totalClicks?: number;
    ticketsSold?: number;
    conversionRate?: number;
    totalCommissionEarned?: number;
    // per-event shape fallback
    tickets_sold?: number;
    total_sales_volume?: number | string;
    commission_earned?: number | string;
    conversion_rate?: number;
  } | null;
  recentReferrals?: Array<{
    id: string;
    eventTitle: string;
    buyerAddress: string;
    commission: number | string;
    createdAt?: string;
    date?: string;
    status: "completed" | "pending";
  }>;
};

function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

function formatDate(value?: string): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString();
}

function mapResponse(data: ApiResponse): {
  metrics: ReferralMetric[];
  referrals: RecentReferral[];
  hasData: boolean;
} {
  const m = data.metrics ?? null;
  const referralsRaw = data.recentReferrals ?? [];

  const totalClicks = Number(m?.totalClicks ?? 0);
  const ticketsSold = Number(m?.ticketsSold ?? m?.tickets_sold ?? 0);
  const conversionRate = Number(m?.conversionRate ?? m?.conversion_rate ?? 0);
  const totalCommissionEarned = Number(
    m?.totalCommissionEarned ?? m?.commission_earned ?? 0
  );

  const hasData =
    !!m &&
    (totalClicks > 0 ||
      ticketsSold > 0 ||
      conversionRate > 0 ||
      totalCommissionEarned > 0 ||
      referralsRaw.length > 0);

  const metrics: ReferralMetric[] = [
    {
      id: "clicks",
      label: "Total Referral Clicks",
      value: totalClicks.toLocaleString(),
      change: "—",
      isPositive: true,
    },
    {
      id: "conversions",
      label: "Ticket Sales via Link",
      value: ticketsSold.toLocaleString(),
      change: "—",
      isPositive: true,
    },
    {
      id: "rate",
      label: "Conversion Rate",
      value: `${conversionRate.toFixed(1)}%`,
      change: "—",
      isPositive: true,
    },
    {
      id: "earnings",
      label: "Total Commission Earned",
      value: formatUsd(totalCommissionEarned),
      change: "—",
      isPositive: true,
    },
  ];

  const referrals: RecentReferral[] = referralsRaw.map((r) => ({
    id: r.id,
    eventTitle: r.eventTitle,
    buyerAddress: r.buyerAddress,
    commission:
      typeof r.commission === "number" ? formatUsd(r.commission) : String(r.commission),
    date: r.date ?? formatDate(r.createdAt),
    status: r.status,
  }));

  return { metrics, referrals, hasData };
}

function LoadingSkeleton() {
  return (
    <div className="space-y-8 animate-pulse" aria-label="Loading referral metrics">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="rounded-2xl bg-white p-5 border border-border-warm h-24" />
        ))}
      </div>
      <div className="rounded-2xl bg-white p-6 border border-border-warm h-40" />
      <div className="rounded-2xl bg-white border border-border-warm h-48" />
    </div>
  );
}

export default function ReferralDashboardPage() {
  const [metrics, setMetrics] = useState<ReferralMetric[]>([]);
  const [referrals, setReferrals] = useState<RecentReferral[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasData, setHasData] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/affiliates/me", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`Failed to load referral metrics (${res.status})`);
      }
      const data = (await res.json()) as ApiResponse;
      const mapped = mapResponse(data);
      setMetrics(mapped.metrics);
      setReferrals(mapped.referrals);
      setHasData(mapped.hasData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load referral metrics");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main className="flex min-h-screen flex-col bg-base">
      <Navbar />

      <div className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:py-12 space-y-8">
        {/* Page Header */}
        <div className="border-b border-border-warm pb-6">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-accent">Affiliate Portal</p>
          <h1 className="mt-1 text-3xl font-extrabold text-ink-soft sm:text-4xl">Earnings & Referrals</h1>
          <p className="mt-2 text-sm text-muted-text max-w-2xl">
            Track performance metrics for your unique event referral links, analyze conversion rates, and view payout earnings.
          </p>
        </div>

        {isLoading ? (
          <LoadingSkeleton />
        ) : error ? (
          <div className="rounded-2xl bg-white p-6 border border-border-warm shadow-sm">
            <p className="text-sm font-semibold text-red-600" role="alert">
              {error}
            </p>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-4 px-4 py-2 rounded-xl bg-accent text-white text-sm font-semibold"
            >
              Retry
            </button>
          </div>
        ) : !hasData ? (
          <div className="rounded-2xl bg-white p-10 border border-border-warm shadow-sm text-center">
            <h2 className="text-lg font-bold text-ink-soft">No referrals yet</h2>
            <p className="mt-2 text-sm text-muted-text">
              Share a referral link to start earning commission. Your metrics will appear here once activity is tracked.
            </p>
          </div>
        ) : (
          <>
            {/* KPI Metrics Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {metrics.map((metric) => (
                <div
                  key={metric.id}
                  className="rounded-2xl bg-white p-5 border border-border-warm shadow-[-4px_4px_0_rgba(0,0,0,0.06)] space-y-2"
                >
                  <p className="text-xs font-semibold text-muted-text">{metric.label}</p>
                  <div className="flex items-baseline justify-between">
                    <span className="text-2xl font-bold text-ink-soft">{metric.value}</span>
                    <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full">
                      {metric.change}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Referral Link Generator */}
            <div className="rounded-2xl bg-white p-6 border border-border-warm shadow-sm">
              <h2 className="text-lg font-bold text-ink-soft mb-2">Create & Share Referral Links</h2>
              <p className="text-xs text-muted-text mb-4">
                Select an event to generate your tracked referral link and start earning 5% commission on every ticket purchase.
              </p>
              <ReferralLinkGenerator defaultAffiliateCode="agora-partner" />
            </div>

            {/* Recent Referrals & Commission Breakdown Table */}
            <div className="rounded-2xl bg-white border border-border-warm shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-border-warm flex items-center justify-between">
                <h2 className="text-base font-bold text-ink-soft">Recent Referral Activity</h2>
                <span className="text-xs font-semibold text-muted-text">
                  Showing last {referrals.length} transactions
                </span>
              </div>

              {referrals.length === 0 ? (
                <div className="px-6 py-10 text-center text-sm text-muted-text">
                  No referral activity yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-surface text-muted-text border-b border-border-warm font-semibold">
                      <tr>
                        <th className="py-3 px-6">Event Title</th>
                        <th className="py-3 px-6">Buyer Wallet</th>
                        <th className="py-3 px-6">Commission</th>
                        <th className="py-3 px-6">Date</th>
                        <th className="py-3 px-6 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-warm/60 text-ink-soft">
                      {referrals.map((item) => (
                        <tr key={item.id} className="hover:bg-surface/50 transition-colors">
                          <td className="py-3.5 px-6 font-semibold">{item.eventTitle}</td>
                          <td className="py-3.5 px-6 font-mono text-muted-text">{item.buyerAddress}</td>
                          <td className="py-3.5 px-6 font-bold text-accent">{item.commission}</td>
                          <td className="py-3.5 px-6 text-muted-text">{item.date}</td>
                          <td className="py-3.5 px-6 text-right">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                item.status === "completed"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {item.status.toUpperCase()}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <Footer />
    </main>
  );
}
