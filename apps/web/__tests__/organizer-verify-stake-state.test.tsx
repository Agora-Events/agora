import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetAccount = vi.fn();
const mockSimulateTransaction = vi.fn();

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
  }),
}));
vi.mock("@/lib/stellar/error-parser", () => ({
  parseAndLogError: (err: unknown) => ({
    userMessage: err instanceof Error ? err.message : "error",
  }),
}));
vi.mock("@stellar/stellar-sdk", () => {
  class Contract {
    call() { return {}; }
  }
  class TransactionBuilder {
    addOperation() { return this; }
    setTimeout() { return this; }
    build() { return {}; }
  }
  return {
    Contract,
    TransactionBuilder,
    nativeToScVal: vi.fn(() => ({})),
    scValToNative: vi.fn(() => null),
    rpc: { Api: { isSimulationError: () => false } },
  };
});

import OrganizerVerifyPage from "@/app/organizers/verify/page";
import { scValToNative, rpc } from "@stellar/stellar-sdk";

describe("OrganizerVerifyPage stake state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccount.mockResolvedValue({ accountId: () => "G", sequenceNumber: () => "1", incrementSequenceNumber: () => {} });
  });

  it("shows stake form (not verified) when contract returns no stake", async () => {
    mockSimulateTransaction.mockResolvedValue({ result: { retval: {} } });
    (scValToNative as any).mockReturnValue(null);

    render(<OrganizerVerifyPage />);

    await waitFor(() => expect(screen.getByText("Unverified")).toBeInTheDocument());
    expect(screen.getByText(/Stake Collateral/i)).toBeInTheDocument();
    expect(screen.queryByText("✓ Verified")).not.toBeInTheDocument();
  });

  it("shows verified state when contract returns a stake", async () => {
    mockSimulateTransaction.mockResolvedValue({ result: { retval: {} } });
    (scValToNative as any).mockReturnValue({ amount: BigInt(1500000000), is_verified: true });

    render(<OrganizerVerifyPage />);

    await waitFor(() => expect(screen.getByText("✓ Verified")).toBeInTheDocument());
    expect(screen.getByText("150 XLM")).toBeInTheDocument();
  });

  it("shows error with retry when RPC fails", async () => {
    mockSimulateTransaction.mockRejectedValue(new Error("RPC down"));

    render(<OrganizerVerifyPage />);

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("RPC down"));
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    mockSimulateTransaction.mockResolvedValue({ result: { retval: {} } });
    (scValToNative as any).mockReturnValue(null);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText("Unverified")).toBeInTheDocument());
  });
});
