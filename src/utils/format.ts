import { DEMO_NOW, DEMO_TIME_ZONE } from "../data/demoClock";

/*
 * All formatting is pinned to the demo time zone so labels are identical in
 * every browser and in automated tests.
 */

/** Parse an ISO date (YYYY-MM-DD) as midday in the demo time zone. */
function parseDate(iso: string): Date {
  return new Date(`${iso}T12:00:00+01:00`);
}

/** Calendar date (YYYY-MM-DD) of an instant in the demo time zone. */
export function calendarDate(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DEMO_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** Whole calendar days between two YYYY-MM-DD dates (b − a). */
export function dayDiff(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** "2 Dec 2026" */
export function formatDate(iso: string): string {
  const d = parseDate(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: DEMO_TIME_ZONE });
}

/** Short form used in tables, e.g. "2 Dec". Adds the year if it differs from the demo year. */
export function formatDateShort(iso: string): string {
  const d = parseDate(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const sameYear = iso.slice(0, 4) === calendarDate(DEMO_NOW).slice(0, 4);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: DEMO_TIME_ZONE,
  });
}

/** "Wednesday, 2 December 2026" — the dashboard date line. */
export function formatLongDate(d: Date): string {
  return d.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: DEMO_TIME_ZONE,
  });
}

export function formatTime(d: Date): string {
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: DEMO_TIME_ZONE });
}

/**
 * Relative timestamp against the demo clock.
 * Same day → "Today, 09:40"; previous day → "Yesterday, 16:05";
 * within the last week → "Mon 30 Nov"; otherwise → "18 Nov".
 * Only events on the demo date are ever labelled "Today".
 */
export function formatRelativeDateTime(isoTimestamp: string, now: Date = DEMO_NOW): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp;
  const diff = dayDiff(calendarDate(d), calendarDate(now));
  if (diff === 0) return `Today, ${formatTime(d)}`;
  if (diff === 1) return `Yesterday, ${formatTime(d)}`;
  if (diff > 1 && diff < 7) {
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: DEMO_TIME_ZONE });
  }
  return formatDateShort(calendarDate(d));
}

/** Trigger a browser download of the given text content. */
export function downloadText(filename: string, content: string, mime = "text/plain"): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
