/**
 * Unit tests for kiosk QR payload parsing and scan-response mapping.
 * No camera, no DOM media stream required.
 */

import { describe, expect, it } from "vitest";
import { mapScanResponse, parseQrPayload } from "@/app/organizers/kiosk/page";

// ---------------------------------------------------------------------------
// parseQrPayload
// ---------------------------------------------------------------------------

describe("parseQrPayload", () => {
  it("returns null for an empty string", () => {
    expect(parseQrPayload("")).toBeNull();
  });

  it("returns null for whitespace-only input", () => {
    expect(parseQrPayload("   ")).toBeNull();
  });

  it("returns null for arbitrary non-UUID, non-JSON text", () => {
    expect(parseQrPayload("not-a-ticket")).toBeNull();
  });

  it("parses a bare UUID string", () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    expect(parseQrPayload(uuid)).toEqual({ ticketId: uuid });
  });

  it("parses a JSON payload with data.ticket_id", () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440001";
    const payload = JSON.stringify({
      qr_type: "ticket",
      data: { ticket_id: uuid, wallet_address: "GABC123" },
      nonce: "abc",
    });
    expect(parseQrPayload(payload)).toEqual({ ticketId: uuid });
  });

  it("parses a JSON payload with data.id when ticket_id is absent", () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440002";
    const payload = JSON.stringify({ data: { id: uuid } });
    expect(parseQrPayload(payload)).toEqual({ ticketId: uuid });
  });

  it("returns null for JSON without a recognizable ticket id field", () => {
    expect(parseQrPayload(JSON.stringify({ foo: "bar" }))).toBeNull();
  });

  it("is case-insensitive for UUID hex digits", () => {
    const uuid = "550E8400-E29B-41D4-A716-446655440000";
    expect(parseQrPayload(uuid)).toEqual({ ticketId: uuid });
  });
});

// ---------------------------------------------------------------------------
// mapScanResponse
// ---------------------------------------------------------------------------

describe("mapScanResponse", () => {
  it("maps HTTP 200 with attendee data to a success outcome", () => {
    const outcome = mapScanResponse(200, {
      data: { wallet_address: "GABC123", ticket_tier: "VIP" },
    });
    expect(outcome.type).toBe("success");
    if (outcome.type === "success") {
      expect(outcome.attendee).toBe("GABC123");
      expect(outcome.ticketTier).toBe("VIP");
    }
  });

  it("maps HTTP 201 to a success outcome", () => {
    const outcome = mapScanResponse(201, { data: { owner_wallet: "GXYZ", tier_name: "GA" } });
    expect(outcome.type).toBe("success");
    if (outcome.type === "success") {
      expect(outcome.attendee).toBe("GXYZ");
      expect(outcome.ticketTier).toBe("GA");
    }
  });

  it("falls back to 'Guest' and 'General Admission' when data fields are missing", () => {
    const outcome = mapScanResponse(200, { data: {} });
    expect(outcome.type).toBe("success");
    if (outcome.type === "success") {
      expect(outcome.attendee).toBe("Guest");
      expect(outcome.ticketTier).toBe("General Admission");
    }
  });

  it("maps HTTP 200 with null body to success defaults", () => {
    const outcome = mapScanResponse(200, null);
    expect(outcome.type).toBe("success");
  });

  it("maps HTTP 409 to 'Already checked in'", () => {
    const outcome = mapScanResponse(409, null);
    expect(outcome.type).toBe("error");
    if (outcome.type === "error") expect(outcome.reason).toBe("Already checked in");
  });

  it("maps HTTP 403 to revoked/not-authorised message", () => {
    const outcome = mapScanResponse(403, null);
    expect(outcome.type).toBe("error");
    if (outcome.type === "error") expect(outcome.reason).toMatch(/revoked/i);
  });

  it("maps HTTP 404 to 'Ticket not found'", () => {
    const outcome = mapScanResponse(404, null);
    expect(outcome.type).toBe("error");
    if (outcome.type === "error") expect(outcome.reason).toBe("Ticket not found");
  });

  it("maps any other 4xx/5xx to 'Invalid ticket'", () => {
    for (const code of [400, 422, 500, 503]) {
      const outcome = mapScanResponse(code, null);
      expect(outcome.type).toBe("error");
      if (outcome.type === "error") expect(outcome.reason).toBe("Invalid ticket");
    }
  });
});
