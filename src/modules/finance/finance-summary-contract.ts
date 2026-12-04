import { isCalendarDate } from "../reservations/calendar-contract.ts";

const propertyIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type FinancePeriod = { from: string; to: string };
export type FinanceSummary = FinancePeriod & {
  property_id: string;
  reservation_value_minor: number;
  rent_collected_minor: number;
  refunds_minor: number;
  approved_expenses_minor: number;
  expense_paid_minor: number;
  deposit_held_minor: number;
  commission_minor: number;
  net_result_minor: number;
  currency: "AZN";
};

export function parseFinancePeriod(from: unknown, to: unknown): FinancePeriod | null {
  if (!isCalendarDate(from) || !isCalendarDate(to) || from < "0001-01-01" || from >= to) return null;
  return { from, to };
}

export function isFinancePropertyId(value: string): boolean {
  return propertyIdPattern.test(value);
}

export function parseFinanceSummary(value: unknown, property: string, period: FinancePeriod): FinanceSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const {
    property_id, from, to, reservation_value_minor, rent_collected_minor, refunds_minor, approved_expenses_minor,
    expense_paid_minor, deposit_held_minor, commission_minor, net_result_minor, currency,
  } = value as Record<string, unknown>;

  if (property_id !== property.toLowerCase() || from !== period.from || to !== period.to || currency !== "AZN" ||
    !minor(reservation_value_minor) || reservation_value_minor < 0 ||
    !minor(rent_collected_minor) || !minor(refunds_minor) ||
    !minor(approved_expenses_minor) || approved_expenses_minor < 0 ||
    !minor(expense_paid_minor) || expense_paid_minor < 0 ||
    !minor(deposit_held_minor) || deposit_held_minor < 0 ||
    !minor(commission_minor) || commission_minor < 0 || !minor(net_result_minor) ||
    BigInt(net_result_minor) !== BigInt(reservation_value_minor) - BigInt(approved_expenses_minor) - BigInt(commission_minor)) return null;
  return {
    property_id, from, to, reservation_value_minor, rent_collected_minor, refunds_minor, approved_expenses_minor,
    expense_paid_minor, deposit_held_minor, commission_minor, net_result_minor, currency,
  };
}

function minor(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}
