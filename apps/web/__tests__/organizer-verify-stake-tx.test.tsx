import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetAccount = vi.fn();
const mockSimulateTransaction = vi.fn();
const mockPrepareTransaction = vi.fn();
const mockSendTransaction = vi.fn();
const mockGetTransaction = vi.fn();
const mockSignTransaction = vi.fn();
const mockIsConnected = vi.fn();

vi.mock("@/components/layout/navbar", () => ({ Navbar: () => <div /> }));
vi.mock("@/components/layout/footer", () => ({ Footer: () => <div /> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    walletAddress: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    isLoading: false,
  }),
}));
vi.mock("@/lib/stellar/config", () => ({
  getStellarConfig: () => ({
    eventContractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    networkPassphrase: "Test SDF Network ; September 2015",
  }),
}));
vi.mock("@/lib/stellar/client", () => ({
  getSorobanRpcServer: () => ({
    getAccount: mockGetAccount,
    simulateTransaction: mockSimulateTransaction,
    prepareTransaction: mockPrepareTransaction,
    sendTransaction: mockSendTransaction,
    getTransaction: mockGetTransaction,
  }),
}));
vi.mock("@/lib/stellar/error-parser", () => ({
  parseAndLogError: (err: unknown) => ({
    userMessage: err instanceof Error ? err.message : "error",
  }),
}));
vi.mock("@stellar/freighter-api", () => ({
  isConnected: () => mockIsConnected(),
  signTransaction: (...args: any[]) => mockSignTransaction(...args),
}));
vi.mock("@stellar/stellar-sdk", () => {
  class Contract { call() { return {}; } }
  class TransactionBuilder {
    addOperation() { return this; }
    setTimeout() { return this; }
    build() { return { toXDR: () => "xdr" }; }
  }
  class Transaction { constructor() {} }
  return {
    Contract,
    TransactionBuilder,
    Transaction,
    nativeToScVal: vi.fn(() => ({})),
    scValToNative: vi.fn(() => null),
    rpc: { Api: { isSimulationError: () => false } },
  };
});

import OrganizerVerifyPage from "@/app/organizers/verify/page";
import { scValToNative } from "@stellar/stellar-sdk";

describe("OrganizerVerifyPage stake transactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccount.mockResolvedValue({ accountId: () => "G", sequenceNumber: () => "1", incrementSequenceNumber: () => {} });
    // initial load: no stake
    mockSimulateTransaction.mockResolvedValue({ result: { retval: {} } });
    (scValToNative as any).mockReturnValue(null);
    mockIsConnected.mockResolvedValue(true);
    mockPrepareTransaction.mockResolvedValue({ toXDR: () => "prepared-xdr" });
    mockSignTransaction.mockResolvedValue("signed-xdr");
    mockSendTransaction.mockResolvedValue({ status: "PENDING", hash: "txhash123" });
    mockGetTransaction.mockResolvedValue({ status: "SUCCESS" });
  });

  it("submits stake transaction and shows explorer link", async () => {
    render(<OrganizerVerifyPage />);
    await waitFor(() => expect(screen.getByText("Unverified")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/Amount to stake/i), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate stake XDR transaction|Stake Collateral/i }));

    await waitFor(() => expect(mockSignTransaction).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText(/Last transaction/i)).toBeInTheDocument());
  });

  it("returns UI to previous state with message when signature is rejected", async () => {
    const { toast } = await import("sonner");
    mockSignTransaction.mockRejectedValueOnce(new Error("User rejected"));

    render(<OrganizerVerifyPage />);
    await waitFor(() => expect(screen.getByText("Unverified")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/Amount to stake/i), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: /Generate stake XDR transaction|Stake Collateral/i }));

    await waitFor(() => expect((toast.error as any)).toHaveBeenCalled());
    // still shows unstaked state
    expect(screen.getByText("Unverified")).toBeInTheDocument();
  });
});
