import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, __resetGeocodeStateForTests } from "@/app/api/geocode/route";

function makeRequest(location: string, ip = "203.0.113.10") {
  return new NextRequest(
    `http://localhost:3000/api/geocode?location=${encodeURIComponent(location)}`,
    {
      headers: {
        "x-forwarded-for": ip,
      },
    },
  );
}

describe("GET /api/geocode", () => {
  beforeEach(() => {
    __resetGeocodeStateForTests();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            lat: "37.7749",
            lon: "-122.4194",
            display_name: "San Francisco, CA",
          },
        ],
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rejects queries longer than 200 characters with 400", async () => {
    const longQuery = "a".repeat(201);
    const res = await GET(makeRequest(longQuery));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/200/);
  });

  it("enforces per-IP cache miss limit and returns 429 with Retry-After", async () => {
    for (let i = 0; i < 10; i++) {
      const res = await GET(makeRequest(`City-${i}`, "198.51.100.1"));
      expect(res.status).toBe(200);
      vi.advanceTimersByTime(1100);
    }

    const blocked = await GET(makeRequest("City-10", "198.51.100.1"));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });

  it("enforces global 1 req/s upstream limit across different IPs", async () => {
    const first = await GET(makeRequest("London", "198.51.100.2"));
    expect(first.status).toBe(200);

    const immediateSecond = await GET(makeRequest("Paris", "198.51.100.3"));
    expect(immediateSecond.status).toBe(429);
    expect(immediateSecond.headers.get("Retry-After")).toBe("1");
  });

  it("does not count cache hits against the per-IP rate limit", async () => {
    const initial = await GET(makeRequest("Tokyo", "198.51.100.4"));
    expect(initial.status).toBe(200);

    // Many repeated cache hits should all succeed without hitting rate limits.
    for (let i = 0; i < 25; i++) {
      const cached = await GET(makeRequest("Tokyo", "198.51.100.4"));
      expect(cached.status).toBe(200);
      expect(cached.headers.get("X-Geocode-Source")).toBe("cache");
    }
  });
});
