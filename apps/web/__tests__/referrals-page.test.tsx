import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/components/layout/navbar", () => ({ Navbar: () => <div /> }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => <div /> }));
vi.mock("@/components/affiliates/referral-link-generator", () => ({
  ReferralLinkGenerator: () => <div data-testid="referral-link-generator" />,
}));

import ReferralDashboardPage from "@/app/referrals/page";

describe("ReferralDashboardPage", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("renders loaded metrics and referrals from API", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        metrics: {
          totalClicks: 1248,
          ticketsSold: 84,
          conversionRate: 6.7,
          totalCommissionEarned: 420,
        },
        recentReferrals: [
          {
            id: "ref-1",
            eventTitle: "Stellar Dev Summit 2026",
            buyerAddress: "G9X1...82KA",
            commission: 15,
            createdAt: "2026-12-18T10:00:00Z",
            status: "completed",
          },
        ],
      }),
    } as any);

    render(<ReferralDashboardPage />);

    await waitFor(() => expect(screen.getByText("1,248")).toBeInTheDocument());
    expect(screen.getByText("84")).toBeInTheDocument();
    expect(screen.getByText("6.7%")).toBeInTheDocument();
    expect(screen.getByText("$420.00")).toBeInTheDocument();
    expect(screen.getByText("Stellar Dev Summit 2026")).toBeInTheDocument();
    expect(screen.getByText("$15.00")).toBeInTheDocument();
  });

  it("shows empty state for users with no referrals", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ metrics: null, recentReferrals: [] }),
    } as any);

    render(<ReferralDashboardPage />);

    await waitFor(() => expect(screen.getByText("No referrals yet")).toBeInTheDocument());
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });

  it("shows error state with retry", async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ metrics: null, recentReferrals: [] }),
      } as any);

    render(<ReferralDashboardPage />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText("No referrals yet")).toBeInTheDocument());
  });
});
