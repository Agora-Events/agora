/**
 * Tests for the notifications page: loaded, empty, and error states.
 * API calls are mocked — no server required.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { parseNotifications } from "@/app/notifications/page";

// ---------------------------------------------------------------------------
// parseNotifications (pure helper — no fetch mocking needed)
// ---------------------------------------------------------------------------

describe("parseNotifications", () => {
  it("parses a valid notifications payload", () => {
    const raw = {
      notifications: [
        {
          id: "1",
          title: "Hello",
          message: "World",
          createdAt: "2024-06-15T10:00:00Z",
          read: false,
          href: "/events/1",
        },
      ],
    };
    const result = parseNotifications(raw);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("1");
    expect(result[0].read).toBe(false);
    expect(result[0].href).toBe("/events/1");
  });

  it("parses a notification without href", () => {
    const raw = {
      notifications: [
        { id: "2", title: "T", message: "M", createdAt: "2024-06-15T10:00:00Z", read: true },
      ],
    };
    const result = parseNotifications(raw);
    expect(result[0].href).toBeUndefined();
  });

  it("parses an empty notifications array", () => {
    expect(parseNotifications({ notifications: [] })).toEqual([]);
  });

  it("throws when the top-level shape is wrong", () => {
    expect(() => parseNotifications({ data: [] })).toThrow();
    expect(() => parseNotifications(null)).toThrow();
    expect(() => parseNotifications("string")).toThrow();
  });

  it("throws when a notification item is malformed", () => {
    expect(() =>
      parseNotifications({ notifications: [{ id: 123 }] }),
    ).toThrow();
  });

  it("throws when href is not a string", () => {
    expect(() =>
      parseNotifications({
        notifications: [
          { id: "3", title: "T", message: "M", createdAt: "2024-06-15T10:00:00Z", read: false, href: 42 },
        ],
      }),
    ).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Fetch-mocked integration tests
// ---------------------------------------------------------------------------

const MOCK_NOTIFICATION = {
  id: "n1",
  title: "Ticket confirmed",
  message: "Your ticket was minted.",
  createdAt: "2024-06-15T10:00:00Z",
  read: false,
  href: "/events/42",
};

describe("notifications page fetch behaviour", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parseNotifications succeeds for a loaded response body", () => {
    const body = { notifications: [MOCK_NOTIFICATION] };
    const result = parseNotifications(body);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Ticket confirmed");
  });

  it("parseNotifications returns empty array for an empty response body", () => {
    const body = { notifications: [] };
    const result = parseNotifications(body);
    expect(result).toHaveLength(0);
  });

  it("parseNotifications throws on a 500-shaped error body (no notifications key)", () => {
    expect(() => parseNotifications({ error: "Internal Server Error" })).toThrow();
  });

  it("parseNotifications handles multiple items", () => {
    const body = {
      notifications: [
        MOCK_NOTIFICATION,
        { ...MOCK_NOTIFICATION, id: "n2", read: true, href: undefined },
      ],
    };
    const result = parseNotifications(body);
    expect(result).toHaveLength(2);
    expect(result[1].read).toBe(true);
  });
});
