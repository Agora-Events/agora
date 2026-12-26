import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReactNode } from "react";
import { TicketTierBreakdownCard } from "@/components/analytics/ticket-tier-breakdown-card";

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => (
    <div data-testid="recharts-responsive">{children}</div>
  ),
  BarChart: ({ children, data }: { children: ReactNode; data?: Array<{ label: string; sold: number }> }) => (
    <div data-testid="recharts-barchart" data-points={JSON.stringify(data)}>
      {children}
    </div>
  ),
  Bar: () => <div data-testid="recharts-bar" />,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

describe("TicketTierBreakdownCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks the user to pick an event when all events is selected", () => {
    render(<TicketTierBreakdownCard eventId={undefined} />);
    expect(
      screen.getByText(/Select a specific event above to view its ticket tier breakdown/i),
    ).toBeInTheDocument();
  });

  it("fetches ticket tiers for the selected event and renders labels and values", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tiers: [
          { id: "t1", name: "Early Bird", price: 25, sold_count: 140 },
          { id: "t2", name: "VIP Pass", price: 120, sold_count: 45 },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TicketTierBreakdownCard eventId="evt-42" />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/v1/events/evt-42/ticket-tiers");
    });

    const table = await screen.findByRole("table", { name: "Ticket tier breakdown table" });
    expect(table).toHaveTextContent("Early Bird");
    expect(table).toHaveTextContent("$25");
    expect(table).toHaveTextContent("140");
    expect(table).toHaveTextContent("VIP Pass");
    expect(table).toHaveTextContent("$120");
    expect(table).toHaveTextContent("45");

    const chart = screen.getByTestId("recharts-barchart");
    const points = JSON.parse(chart.getAttribute("data-points") ?? "[]");
    expect(points).toEqual([
      expect.objectContaining({ label: "Early Bird ($25)", sold: 140 }),
      expect.objectContaining({ label: "VIP Pass ($120)", sold: 45 }),
    ]);
  });
});
