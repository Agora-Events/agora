export interface CalendarEventInput {
  id?: string | number;
  title: string;
  description?: string;
  location?: string;
  date?: string;
  startsAt?: string | Date;
  endsAt?: string | Date;
}

/**
 * Escapes characters in text strings per RFC 5545 spec for iCalendar.
 * Backslashes (\), semicolons (;), commas (,), and newlines (\n) must be escaped.
 */
export function escapeIcsText(text: string): string {
  if (!text) return "";
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/**
 * Folds a content line per RFC 5545 section 3.1: lines longer than 75 octets
 * (UTF-8 bytes) are split with CRLF followed by a single space. Multi-byte
 * characters are never split across lines.
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const MAX_OCTETS = 75;

  if (encoder.encode(line).length <= MAX_OCTETS) return line;

  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = MAX_OCTETS;

  for (const char of line) {
    const charBytes = encoder.encode(char).length;
    if (currentBytes + charBytes > limit) {
      parts.push(current);
      current = "";
      currentBytes = 0;
      // Continuation lines carry a leading space, which counts toward the 75 octets.
      limit = MAX_OCTETS - 1;
    }
    current += char;
    currentBytes += charBytes;
  }
  parts.push(current);

  return parts
    .map((part, index) => (index === 0 ? part : ` ${part}`))
    .join("\r\n");
}

/**
 * Formats a Date object into UTC iCalendar timestamp format (YYYYMMDDTHHMMSSZ).
 */
export function formatToUtcString(date: Date): string {
  const pad = (n: number) => n.toString().padStart(2, "0");
  const year = date.getUTCFullYear();
  const month = pad(date.getUTCMonth() + 1);
  const day = pad(date.getUTCDate());
  const hours = pad(date.getUTCHours());
  const minutes = pad(date.getUTCMinutes());
  const seconds = pad(date.getUTCSeconds());

  return `${year}${month}${day}T${hours}${minutes}${seconds}Z`;
}

/**
 * Parses an event date string or Date object into a valid Date.
 * Returns null if parsing fails or input is missing.
 */
export function parseEventDate(dateInput?: string | Date | null): Date | null {
  if (!dateInput) return null;
  if (dateInput instanceof Date) return isNaN(dateInput.getTime()) ? null : dateInput;

  const parsed = new Date(dateInput);
  if (!isNaN(parsed.getTime())) {
    return parsed;
  }
  return null;
}

/**
 * Builds a spec-compliant VCALENDAR / VEVENT .ics string from an event object.
 * Returns null if start date is missing or invalid.
 */
export function buildIcsFile(event: CalendarEventInput): string | null {
  const startDate = parseEventDate(event.startsAt || event.date);
  if (!startDate) return null;

  const parsedEndDate = event.endsAt ? parseEventDate(event.endsAt) : null;
  const endDate =
    parsedEndDate ?? new Date(startDate.getTime() + 2 * 60 * 60 * 1000);

  const now = new Date();
  const dtStamp = formatToUtcString(now);
  const dtStart = formatToUtcString(startDate);
  const dtEnd = formatToUtcString(endDate);
  const eventKey =
    event.id ?? `agora-event-${startDate.getTime()}-${encodeURIComponent(event.title || "")}`;
  const uid = `${eventKey}@agora.events`;

  const summary = escapeIcsText(event.title || "Agora Event");
  const description = escapeIcsText(event.description || "");
  const location = escapeIcsText(event.location || "");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Agora//Event Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `LOCATION:${location}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

/**
 * Generates a prefilled Google Calendar creation URL from an event object.
 * Returns null if start date is missing or invalid.
 */
export function buildGoogleCalendarUrl(event: CalendarEventInput): string | null {
  const startDate = parseEventDate(event.startsAt || event.date);
  if (!startDate) return null;

  const parsedEndDate = event.endsAt ? parseEventDate(event.endsAt) : null;
  const endDate =
    parsedEndDate ?? new Date(startDate.getTime() + 2 * 60 * 60 * 1000);

  const dtStart = formatToUtcString(startDate);
  const dtEnd = formatToUtcString(endDate);

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title || "Agora Event",
    dates: `${dtStart}/${dtEnd}`,
  });

  if (event.description) {
    params.set("details", event.description);
  }
  if (event.location) {
    params.set("location", event.location);
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
