import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import CardOnramp from "@/components/payments/CardOnramp";

vi.mock("sonner", () => ({ toast: vi.fn() }));

describe("CardOnramp", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it("does not render when NEXT_PUBLIC_ENABLE_CARD_ONRAMP is unset", () => {
    delete process.env.NEXT_PUBLIC_ENABLE_CARD_ONRAMP;
    const { container } = render(
      <CardOnramp amountUsd={10} receivingAddress="GADDR" onSuccess={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders test mode simulation when flag is on outside production", async () => {
    process.env.NEXT_PUBLIC_ENABLE_CARD_ONRAMP = "true";
    process.env.NODE_ENV = "test";
    const onSuccess = vi.fn();

    render(<CardOnramp amountUsd={10} receivingAddress="GADDR" onSuccess={onSuccess} />);

    expect(screen.getByText(/test mode/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /pay \$10\.00 with card/i }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess).toHaveBeenCalledWith("GMOONPAYFUNDEDWALLETEXAMPLE000000000");
  });

  it("never calls onSuccess with the example address in production", async () => {
    process.env.NEXT_PUBLIC_ENABLE_CARD_ONRAMP = "true";
    process.env.NODE_ENV = "production";
    const onSuccess = vi.fn();
    const onError = vi.fn();

    render(
      <CardOnramp
        amountUsd={10}
        receivingAddress="GADDR"
        onSuccess={onSuccess}
        onError={onError}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /pay \$10\.00 with card/i }));

    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
