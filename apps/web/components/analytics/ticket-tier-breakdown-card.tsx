"use client";

import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface TicketTierItem {
  id: string;
  name: string;
  price: number;
  sold: number;
}

interface RawTicketTier {
  id?: string;
  name?: string;
  price?: number | string;
  sold?: number | string;
  sold_count?: number | string;
  tickets_sold?: number | string;
  quantity_sold?: number | string;
}

function formatTierPrice(price: number): string {
  if (price <= 0) return "Free";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(price);
}

export function normalizeTicketTiers(raw: RawTicketTier[]): TicketTierItem[] {
  return raw.map((tier, idx) => ({
    id: String(tier.id ?? `tier-${idx}`),
    name: tier.name ?? `Tier ${idx + 1}`,
    price: Number(tier.price ?? 0) || 0,
    sold:
      Number(
        tier.sold ??
          tier.sold_count ??
          tier.tickets_sold ??
          tier.quantity_sold ??
          0,
      ) || 0,
  }));
}

export function TicketTierBreakdownCard({
  eventId,
  initialTiers,
}: {
  eventId?: string;
  initialTiers?: TicketTierItem[];
}) {
  const [tiers, setTiers] = useState<TicketTierItem[]>(initialTiers ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialTiers) {
      setTiers(initialTiers);
      return;
    }

    if (!eventId) {
      setTiers([]);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function loadTiers() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/v1/events/${encodeURIComponent(eventId!)}/ticket-tiers`,
        );
        if (!res.ok) {
          throw new Error(`Failed to fetch ticket tiers (${res.status})`);
        }
        const json = await res.json();
        const rawList: RawTicketTier[] = Array.isArray(json)
          ? json
          : (json.tiers ?? json.items ?? json.data ?? []);
        if (!cancelled) {
          setTiers(normalizeTicketTiers(rawList));
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load ticket tiers",
          );
          setTiers([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadTiers();
    return () => {
      cancelled = true;
    };
  }, [eventId, initialTiers]);

  const chartData = tiers.map((tier) => ({
    ...tier,
    label: `${tier.name} (${formatTierPrice(tier.price)})`,
  }));

  return (
    <div className="bg-white rounded-3xl border-2 border-black shadow-[-5px_5px_0_rgba(0,0,0,1)] p-6">
      <div className="mb-4">
        <h3 className="text-lg font-bold text-ink-deep">Ticket Tier Popularity</h3>
        <p className="text-sm text-gray-500 mt-1">
          Tickets sold per tier for the selected event.
        </p>
      </div>

      {!eventId && !initialTiers ? (
        <div className="h-72 flex items-center justify-center rounded-2xl border-2 border-dashed border-black/15 bg-surface px-6 text-center">
          <p className="text-sm font-medium text-gray-600">
            Select a specific event above to view its ticket tier breakdown.
          </p>
        </div>
      ) : loading ? (
        <div
          className="h-72 flex items-center justify-center rounded-2xl bg-gray-50 animate-pulse"
          aria-busy="true"
        >
          <span className="text-sm text-gray-500">Loading ticket tiers…</span>
        </div>
      ) : error ? (
        <div
          className="h-72 flex items-center justify-center rounded-2xl border-2 border-dashed border-red-300 bg-red-50 px-6 text-center"
          role="alert"
        >
          <p className="text-sm font-medium text-red-700">{error}</p>
        </div>
      ) : chartData.length === 0 ? (
        <div className="h-72 flex items-center justify-center rounded-2xl border-2 border-dashed border-black/15 bg-surface px-6 text-center">
          <p className="text-sm font-medium text-gray-600">
            No ticket tiers found for this event.
          </p>
        </div>
      ) : (
        <>
          <div className="h-72 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{ top: 8, right: 24, left: 16, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" allowDecimals={false} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={150}
                  tick={{ fontSize: 12, fill: "#111827" }}
                />
                <Tooltip
                  formatter={(value) => [
                    `${Number(value).toLocaleString()} sold`,
                    "Tickets",
                  ]}
                />
                <Bar
                  dataKey="sold"
                  fill="#7c3aed"
                  radius={[0, 8, 8, 0]}
                  barSize={24}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <table className="sr-only" aria-label="Ticket tier breakdown table">
            <thead>
              <tr>
                <th>Tier</th>
                <th>Price</th>
                <th>Tickets Sold</th>
              </tr>
            </thead>
            <tbody>
              {tiers.map((tier) => (
                <tr key={tier.id}>
                  <td>{tier.name}</td>
                  <td>{formatTierPrice(tier.price)}</td>
                  <td>{tier.sold}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
