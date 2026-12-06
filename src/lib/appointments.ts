import type { Database } from "@/types/database";

export type AppointmentStatus = Database["public"]["Enums"]["appointment_status"];
export type DayPeriod = Database["public"]["Enums"]["day_period"];

/** Statuses of an appointment that hasn't finished. */
export const OPEN_STATUSES: AppointmentStatus[] = [
  "requested",
  "scheduled",
  "checked_in",
  "in_progress",
];

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** The request time in ms (server components render once per request). */
export function requestTime(): number {
  return new Date().getTime();
}

/** Minutes the zone is ahead of UTC at the given instant. */
function offsetMinutes(timeZone: string, at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** YYYY-MM-DD of an instant in a timezone. */
export function localDate(timeZone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);
}

/** HH:MM of an instant in a timezone. */
export function localTime(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
}

/** The UTC instants bounding a local calendar day in a timezone. */
export function dayBounds(day: string, timeZone: string): { from: Date; to: Date } {
  const midnightUtc = new Date(`${day}T00:00:00Z`);
  const from = new Date(midnightUtc.getTime() - offsetMinutes(timeZone, midnightUtc) * 60000);
  const nextUtc = new Date(midnightUtc.getTime() + 86400000);
  const to = new Date(nextUtc.getTime() - offsetMinutes(timeZone, nextUtc) * 60000);
  return { from, to };
}

/** A local day shifted by whole days (YYYY-MM-DD in, YYYY-MM-DD out). */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isIsoDay(value: unknown): value is string {
  return (
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value))
  );
}
