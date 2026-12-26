import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { TicketModal } from "@/components/events/TicketModal";

let resolvePurchase!: (value: unknown) => void;
let rejectPurchase!: (reason?: unknown) => void;

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("lucide-react", () => ({
  X: () => <span data-testid="close-icon" />,
  Ticket: () => <span />,
  ShieldCheck: () => <span />,
  CheckCircle2: () => <span />,
  ExternalLink: () => <span />,
  AlertCircle: () => <span />,
  Wallet: () => <span />,
  Mail: () => <span />,
  UserCheck: () => <span />,
}));

vi.mock("@/context/WalletContext", () => ({
  useWallet: () => ({
    publicKey: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    isConnected: true,
    isLoading: false,
    connect: vi.fn(),
  }),
}));

vi.mock("@/lib/stellar/useWallet", () => ({
  useWallet: () => ({
    signTransaction: vi.fn(),
  }),
}));

vi.mock("@/lib/stellar/soroban", () => ({
  checkUsdcTrustline: vi.fn().mockResolvedValue(true),
  buildChangeTrustTransaction: vi.fn(),
  submitTransaction: vi.fn(),
  purchaseTicketOnChain: vi.fn(
    () =>
      new Promise((resolve, reject) => {
        resolvePurchase = resolve;
        rejectPurchase = reject;
      })
  ),
  formatTxExplorerUrl: (hash: string) => `https://stellar.expert/tx/${hash}`,
}));

vi.mock("@/lib/api-handler", () => ({
  apiFetch: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/hooks/useFocusTrap", () => ({
  useFocusTrap: vi.fn(),
}));

const baseEvent = {
  id: "evt-1",
  title: "Stellar Summit",
  price: "$10",
  location: "New York",
  date: "Dec 20, 2026",
  availableQuantity: 90,
};

describe("TicketModal purchase-in-progress close guard (#1988)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("closes normally via Escape, backdrop, and close button when no purchase is in progress", () => {
    const onClose = vi.fn();
    const { container } = render(
      <TicketModal isOpen={true} onClose={onClose} event={baseEvent} />
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    const closeBtn = screen.getByRole("button", { name: "Close modal" });
    expect(closeBtn).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(2);

    const backdrop = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("ignores Escape, backdrop clicks, and close button while purchase is in progress, then allows closing once finished", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          resolvePurchase = resolve;
          rejectPurchase = reject;
        }) as Promise<Response>
    );

    const onClose = vi.fn();
    const { container } = render(
      <TicketModal isOpen={true} onClose={onClose} event={baseEvent} />
    );

    const buyBtn = await screen.findByRole("button", { name: /Confirm Purchase/i });
    await act(async () => {
      fireEvent.click(buyBtn);
    });

    await waitFor(() => {
      const closeBtn = screen.getByRole("button", { name: "Close modal" });
      expect(closeBtn).toHaveAttribute("aria-disabled", "true");
      expect(closeBtn).toHaveAttribute("title", "Purchase in progress");
    });

    // Escape during in-flight purchase must NOT close the modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    // Backdrop click during in-flight purchase must NOT close the modal
    const backdrop = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    // Close button click during in-flight purchase must NOT close the modal
    fireEvent.click(screen.getByRole("button", { name: "Close modal" }));
    expect(onClose).not.toHaveBeenCalled();

    // Complete the purchase (error path resets isPurchasing to false)
    await act(async () => {
      rejectPurchase(new Error("User declined"));
    });

    await waitFor(() => {
      const closeBtn = screen.getByRole("button", { name: "Close modal" });
      expect(closeBtn).toHaveAttribute("aria-disabled", "false");
    });

    // Escape after completion closes the modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });
});
