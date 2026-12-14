import { describe, it, expect } from "vitest";
import {
  escapeIcsText,
  foldIcsLine,
  formatToUtcString,
  parseEventDate,
  buildIcsFile,
  buildGoogleCalendarUrl,
} from "../utils/calendar";

describe("calendar utils", () => {
  describe("escapeIcsText", () => {
    it("escapes backslashes, semicolons, commas, and newlines per RFC 5545", () => {
      const input = "Hello, world; line 1\nline 2 \\ test";
      const escaped = escapeIcsText(input);
      expect(escaped).toBe("Hello\\, world\\; line 1\\nline 2 \\\\ test");
    });

    it("returns empty string for empty input", () => {
      expect(escapeIcsText("")).toBe("");
    });
  });

  describe("foldIcsLine", () => {
    it("leaves a short line unchanged", () => {
      const line = "SUMMARY:Short title";
      expect(foldIcsLine(line)).toBe(line);
    });

    it("folds a long ASCII line into 75-octet segments with leading spaces", () => {
      const line = "DESCRIPTION:" + "a".repeat(200);
      const folded = foldIcsLine(line);
      const segments = folded.split("\r\n");

      expect(segments[0]).toHaveLength(75);
      for (const segment of segments.slice(1)) {
        expect(segment.startsWith(" ")).toBe(true);
        expect(Buffer.byteLength(segment, "utf8")).toBeLessThanOrEqual(75);
      }
      // Unfolding (remove CRLF + single space) restores the original line.
      expect(folded.replace(/\r\n /g, "")).toBe(line);
    });

    it("never splits multi-byte characters and measures octets in UTF-8", () => {
      const line = "DESCRIPTION:" + "ñ日🎉".repeat(60);
      const folded = foldIcsLine(line);
      const segments = folded.split("\r\n");

      expect(segments.length).toBeGreaterThan(1);
      for (const segment of segments) {
        expect(Buffer.byteLength(segment.startsWith(" ") ? segment.slice(1) : segment, "utf8")).toBeLessThanOrEqual(75);
        expect(segment).not.toContain("\uFFFD");
      }
      expect(folded.replace(/\r\n /g, "")).toBe(line);
    });
  });

  describe("formatToUtcString", () => {
    it("formats dates to YYYYMMDDTHHMMSSZ", () => {
      const date = new Date(Date.UTC(2026, 10, 17, 18, 30, 0));
      expect(formatToUtcString(date)).toBe("20261117T183000Z");
    });
  });

  describe("parseEventDate", () => {
    it("returns a Date for valid ISO string", () => {
      const parsed = parseEventDate("2026-11-17T18:00:00Z");
      expect(parsed).toBeInstanceOf(Date);
      expect(parsed?.toISOString()).toBe("2026-11-17T18:00:00.000Z");
    });

    it("returns the Date instance for valid Date", () => {
      const date = new Date(Date.UTC(2026, 10, 17, 18, 0, 0));
      const parsed = parseEventDate(date);
      expect(parsed).toBe(date);
    });

    it("returns null for missing input", () => {
      expect(parseEventDate()).toBeNull();
      expect(parseEventDate(undefined)).toBeNull();
      expect(parseEventDate("")).toBeNull();
    });

    it("returns null for invalid string", () => {
      expect(parseEventDate("not-a-date")).toBeNull();
      expect(parseEventDate("invalid")).toBeNull();
    });

    it("returns null for invalid Date instance", () => {
      expect(parseEventDate(new Date(NaN))).toBeNull();
      expect(parseEventDate(new Date("invalid"))).toBeNull();
    });
  });

  describe("buildIcsFile", () => {
    it("emits a spec-compliant VCALENDAR and VEVENT", () => {
      const event = {
        id: 123,
        title: "Stellar Asado, Buenos Aires",
        description: "Builder kickoff & code\nJoin us!",
        location: "Buenos Aires, Argentina",
        startsAt: "2026-11-17T18:00:00Z",
      };

      const ics = buildIcsFile(event);
      expect(ics).not.toBeNull();
      expect(ics).toContain("BEGIN:VCALENDAR");
      expect(ics).toContain("VERSION:2.0");
      expect(ics).toContain("BEGIN:VEVENT");
      expect(ics).toContain("SUMMARY:Stellar Asado\\, Buenos Aires");
      expect(ics).toContain("DESCRIPTION:Builder kickoff & code\\nJoin us!");
      expect(ics).toContain("LOCATION:Buenos Aires\\, Argentina");
      expect(ics).toContain("DTSTART:20261117T180000Z");
      // Default end time should be start + 2 hours (20:00:00Z)
      expect(ics).toContain("DTEND:20261117T200000Z");
      expect(ics).toContain("END:VEVENT");
      expect(ics).toContain("END:VCALENDAR");
    });

    it("folds long DESCRIPTION lines to 75 octets", () => {
      const event = {
        title: "Long",
        description: "x".repeat(300),
        startsAt: "2026-11-17T10:00:00Z",
      };
      const ics = buildIcsFile(event)!;
      for (const line of ics.split("\r\n")) {
        expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
      }
      expect(ics.replace(/\r\n /g, "")).toContain(`DESCRIPTION:${"x".repeat(300)}`);
    });

    it.each([0, "event-123"])("keeps the UID when event %s is rescheduled", (id) => {
      const event = { id, title: "Conference", startsAt: "2026-11-17T10:00:00Z" };
      const original = buildIcsFile(event);
      const rescheduled = buildIcsFile({ ...event, startsAt: "2026-11-18T10:00:00Z" });

      expect(original!.split("\r\n")).toContain(`UID:${id}@agora.events`);
      expect(rescheduled!.split("\r\n")).toContain(`UID:${id}@agora.events`);
      expect(original).toContain("DTSTART:20261117T100000Z");
      expect(rescheduled).toContain("DTSTART:20261118T100000Z");
    });

    it("uses title and start time to distinguish events without IDs", () => {
      const event = { title: "Morning workshop", startsAt: "2026-11-17T10:00:00Z" };
      const getUid = (ics: string) => ics.split("\r\n").find((line) => line.startsWith("UID:"));
      const uid = getUid(buildIcsFile(event)!);

      expect(uid).toBeDefined();
      expect(getUid(buildIcsFile(event)!)).toBe(uid);
      expect(getUid(buildIcsFile({ ...event, title: "Builder meetup" })!)).not.toBe(uid);
      expect(getUid(buildIcsFile({ ...event, startsAt: "2026-11-17T11:00:00Z" })!)).not.toBe(uid);
    });

    it("uses explicit end time when provided", () => {
      const event = {
        title: "Conference",
        startsAt: "2026-11-17T10:00:00Z",
        endsAt: "2026-11-17T15:00:00Z",
      };

      const ics = buildIcsFile(event);
      expect(ics).toContain("DTSTART:20261117T100000Z");
      expect(ics).toContain("DTEND:20261117T150000Z");
    });

    it("returns null when start date is missing or invalid", () => {
      expect(buildIcsFile({ title: "No start date" })).toBeNull();
      expect(buildIcsFile({ title: "Invalid start date", startsAt: "invalid" })).toBeNull();
      expect(buildIcsFile({ title: "Empty start date", startsAt: "" })).toBeNull();
    });

    it("falls back to start plus two hours when end date is invalid", () => {
      const event = {
        title: "Invalid End",
        startsAt: "2026-11-17T10:00:00Z",
        endsAt: "invalid-date",
      };

      const ics = buildIcsFile(event);
      expect(ics).not.toBeNull();
      expect(ics).toContain("DTSTART:20261117T100000Z");
      expect(ics).toContain("DTEND:20261117T120000Z");
    });
  });

  describe("buildGoogleCalendarUrl", () => {
    it("generates valid prefilled Google Calendar URL", () => {
      const event = {
        title: "Stellar Asado",
        location: "Buenos Aires",
        description: "Kickoff event",
        startsAt: "2026-11-17T18:00:00Z",
      };

      const url = buildGoogleCalendarUrl(event);
      expect(url).toContain("https://calendar.google.com/calendar/render?action=TEMPLATE");
      expect(url).toContain("text=Stellar+Asado");
      expect(url).toContain("location=Buenos+Aires");
      expect(url).toContain("details=Kickoff+event");
      expect(url).toContain("dates=20261117T180000Z%2F20261117T200000Z");
    });

    it("returns null when start date is missing or invalid", () => {
      expect(buildGoogleCalendarUrl({ title: "No start date" })).toBeNull();
      expect(buildGoogleCalendarUrl({ title: "Invalid start date", startsAt: "invalid" })).toBeNull();
      expect(buildGoogleCalendarUrl({ title: "Empty start date", startsAt: "" })).toBeNull();
    });

    it("falls back to start plus two hours when end date is invalid", () => {
      const event = {
        title: "Invalid End",
        startsAt: "2026-11-17T10:00:00Z",
        endsAt: "invalid-date",
      };

      const url = buildGoogleCalendarUrl(event);
      expect(url).not.toBeNull();
      expect(url).toContain("dates=20261117T100000Z%2F20261117T120000Z");
    });
  });
});
