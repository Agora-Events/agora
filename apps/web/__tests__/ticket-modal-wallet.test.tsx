import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TicketModal } from "@/components/events/TicketModal";

const CONNECTED_WALLET = "GCONNECTEDWALLETADDRESSFORTICKETMODALTEST1234567890ABCDE";

const authState: { walletAddress: string | null } = { walletAddress: CONNECTED_WALLET };

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => authState,
}));

const checkUsdcTrustline = vi.fn();
const addUsdcTrustlineViaFreighter = vi.fn();
vi.mock("@/lib/stellar/trustline", () => ({
  checkUsdcTrustline: (...args: unknown[]) => checkUsdcTrustline(...args),
  addUsdcTrustlineViaFreighter: (...args: unknown[]) => addUsdcTrustlineViaFreighter(...args),
}));

const mockEvent = {
  id: "evt-123",
  title: "Stellar Developer Summit",
  price: "$100.00",
  location: "San Francisco, CA",
  date: "Nov 15, 2026",
  availableQuantity: 50,
};

describe("TicketModal connected wallet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.walletAddress = CONNECTED_WALLET;
    global.fetch = vi.fn();
  });

  it("uses the connected wallet for the trustline check and purchase request", async () => {
    checkUsdcTrustline.mockResolvedValue({ hasTrustline: true });
    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ticketId: "tkt-1" }),
    });

    render(<TicketModal isOpen={true} onClose={vi.fn()} event={mockEvent} initialQuantity={1} />);
    fireEvent.click(screen.getByRole("button", { name: /confirm purchase/i }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(checkUsdcTrustline).toHaveBeenCalledWith(CONNECTED_WALLET);

    const [url, init] = (global.fetch as any).mock.calls[0];
    expect(url).toBe("/api/payments/ticket");
    const body = JSON.parse(init.body);
    expect(body.buyerWallet).toBe(CONNECTED_WALLET);
    expect(JSON.stringify(body)).not.toContain("GBUYERMOCK");
  });

  it("asks the user to connect a wallet when none is connected", async () => {
    authState.walletAddress = null;
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, pathname: "/events/evt-123", search: "", assign },
    });

    render(<TicketModal isOpen={true} onClose={vi.fn()} event={mockEvent} initialQuantity={1} />);
    const button = screen.getByRole("button", { name: /connect wallet to continue/i });
    fireEvent.click(button);

    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(assign.mock.calls[0][0]).toContain("/auth?returnTo=");
    expect(checkUsdcTrustline).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
