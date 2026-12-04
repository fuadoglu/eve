import { isCalendarDate } from "../reservations/calendar-contract.ts";

export type AvailabilityRange = { from: string; to: string };
export type PublicAvailability = AvailabilityRange & {
  available_nights: string[];
  valid_departures: string[];
  generated_at: string;
};

export function parseAvailabilityRange(value: URLSearchParams): AvailabilityRange | null {
  const from = value.get("from");
  const to = value.get("to");
  if (value.size !== 2 || !isCalendarDate(from) || !isCalendarDate(to) || from < "0001-01-01" || from >= to) return null;
  return { from, to };
}

export function parsePublicAvailability(value: unknown, requested: AvailabilityRange): PublicAvailability | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { from, to, available_nights, valid_departures, generated_at } = value as Record<string, unknown>;
  if (from !== requested.from || to !== requested.to || typeof generated_at !== "string" ||
      !Number.isFinite(Date.parse(generated_at)) ||
      !Array.isArray(available_nights) || available_nights.length > 366 ||
      !Array.isArray(valid_departures) || available_nights.length !== valid_departures.length) return null;
  let previous = "";
  for (const night of available_nights) {
    if (!isCalendarDate(night) || night < from || night >= to || night <= previous) return null;
    previous = night;
  }
  for (const [index, day] of valid_departures.entries()) {
    if (day !== nextCalendarDay(available_nights[index])) return null;
  }
  return { from, to, available_nights, valid_departures, generated_at };
}

function nextCalendarDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
