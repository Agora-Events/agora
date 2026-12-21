import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import HomePage from "@/app/home/page";
import useSWR from "swr";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} />
  ),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, className }: { children: ReactNode; className?: string }) => (
      <div className={className}>{children}</div>
    ),
  },
}));

vi.mock("@/components/layout/navbar", () => ({
  Navbar: () => <nav data-testid="navbar" />,
}));

vi.mock("@/components/layout/footer", () => ({
  Footer: () => <footer data-testid="footer" />,
}));

vi.mock("@/components/layout/chat-sidebar", () => ({
  ChatSidebar: () => <aside data-testid="chat-sidebar" />,
}));

vi.mock("@/components/empty-state/upcoming-events-empty-state", () => ({
  UpcomingEventsEmptyState: () => <div data-testid="upcoming-empty-state">No upcoming tickets</div>,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { walletAddress: "GUSER123" },
    isAuthenticated: true,
    isLoading: false,
  }),
}));

vi.mock("swr", () => ({
  default: vi.fn(),
}));

const futureAllEvents = [
  {
    id: "evt-owned",
    title: "Ticketed Future Event",
    start_time: "2027-05-10T18:00:00Z",
    end_time: "2027-05-10T22:00:00Z",
    location: "Berlin",
    organizer_wallet: "GOTHER",
    ticket_price: "20",
  },
  {
    id: "evt-unowned",
    title: "Unowned Future Event",
    start_time: "2027-06-10T18:00:00Z",
    end_time: "2027-06-10T22:00:00Z",
    location: "Paris",
    organizer_wallet: "GOTHER",
    ticket_price: "30",
  },
];

describe("HomePage My Events ticket filtering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows only events the user holds a ticket for in Upcoming", () => {
    vi.mocked(useSWR).mockImplementation((key: unknown) => {
      if (key === "/api/v1/events") {
        return { data: { events: futureAllEvents }, isLoading: false } as never;
      }
      if (key === "/api/v1/profile/tickets") {
        return {
          data: {
            data: {
              upcoming: [
                {
                  id: "tkt-1",
                  event_id: "evt-owned",
                  event_title: "Ticketed Future Event",
                  event_start_time: "2027-05-10T18:00:00Z",
                  event_location: "Berlin",
                  created_at: "2026-01-01T00:00:00Z",
                },
              ],
              past: [],
            },
          },
          isLoading: false,
        } as never;
      }
      return { data: undefined, isLoading: false } as never;
    });

    render(<HomePage />);

    // In My Events (Upcoming), only the ticketed event appears (For You also shows discover slice, so scope check or assert Upcoming behavior).
    expect(screen.getAllByText("Ticketed Future Event").length).toBeGreaterThanOrEqual(2);
    // Unowned Future Event only appears once (in For You Discover), not twice (not in My Events Upcoming).
    expect(screen.getAllByText("Unowned Future Event")).toHaveLength(1);
  });

  it("shows empty states in Upcoming and Past when the user has no tickets", () => {
    vi.mocked(useSWR).mockImplementation((key: unknown) => {
      if (key === "/api/v1/events") {
        return { data: { events: futureAllEvents }, isLoading: false } as never;
      }
      if (key === "/api/v1/profile/tickets") {
        return {
          data: { data: { upcoming: [], past: [] } },
          isLoading: false,
        } as never;
      }
      return { data: undefined, isLoading: false } as never;
    });

    render(<HomePage />);

    expect(screen.getByTestId("upcoming-empty-state")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /tabPast/i }));
    expect(screen.getByText("noEventsFound")).toBeInTheDocument();
  });
});
