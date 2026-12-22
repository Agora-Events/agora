import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { PopularEventsSection } from "@/components/events/popular-events-section";
import { fetchPopularEvents, type DiscoverEvent } from "@/utils/api";

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} />
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/lib/i18n/locale-context", () => ({
  useLocaleContext: () => ({
    locale: "en",
    setLocale: vi.fn(),
  }),
}));

vi.mock("@/utils/api", () => ({
  fetchPopularEvents: vi.fn(),
}));

const sampleEvents: DiscoverEvent[] = [
  {
    id: "evt-1",
    title: "Real Live Concert",
    date: "2026-06-10T18:00:00Z",
    location: "Austin",
    price: "25",
    imageUrl: "/images/event1.png",
    category: "Music",
    mintedTickets: 12,
  },
];

describe("PopularEventsSection loading, empty, error, and loaded states", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders skeleton cards while loading and never shows mockup titles", async () => {
    let resolveFetch!: (val: { events: DiscoverEvent[] }) => void;
    vi.mocked(fetchPopularEvents).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { container } = render(<PopularEventsSection />);

    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Stellar/i)).not.toBeInTheDocument();

    resolveFetch({ events: sampleEvents });

    await waitFor(() => {
      expect(screen.getByText("Real Live Concert")).toBeInTheDocument();
    });
  });

  it("renders empty state when API returns no events", async () => {
    vi.mocked(fetchPopularEvents).mockResolvedValue({ events: [] } as never);

    render(<PopularEventsSection />);

    await waitFor(() => {
      expect(screen.getByText("No events found")).toBeInTheDocument();
    });
  });

  it("renders error state with retry button on failure and recovers on retry", async () => {
    vi.mocked(fetchPopularEvents)
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ events: sampleEvents } as never);

    render(<PopularEventsSection />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Could not load popular events");
    });

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByText("Real Live Concert")).toBeInTheDocument();
    });
  });
});
