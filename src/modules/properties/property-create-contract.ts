export const propertyTypes = ["apartment", "house", "villa", "other"] as const;
export type PropertyType = typeof propertyTypes[number];
export type PropertyCreate = { name: string; area: string; property_type: PropertyType };

export function parsePropertyCreate(value: unknown): PropertyCreate | null {
  if (!record(value) || Object.keys(value).some((key) => !["name", "area", "property_type"].includes(key))) return null;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const area = typeof value.area === "string" ? value.area.trim() : "";
  const type = "property_type" in value ? value.property_type : "apartment";
  if (!name || [...name].length > 120 || !area || [...area].length > 160 || !isType(type)) return null;
  return { name, area, property_type: type };
}

export function parseCreatedProperty(value: unknown) {
  if (!record(value)) return null;
  const { id, owner_account_id, name, area, property_type, readiness, subscription_state,
    trial_ends_at, permission, version, created_at, updated_at } = value;
  if (!uuid(id) || !uuid(owner_account_id) || !parsePropertyCreate({ name, area, property_type })
      || typeof name !== "string" || typeof area !== "string" || !isType(property_type)
      || !["ready", "cleaning_pending", "attention_required"].some((item) => item === readiness)
      || !["trialing", "draft", "active", "expired"].some((item) => item === subscription_state)
      || (subscription_state === "trialing" ? !dateTime(trial_ends_at) : trial_ends_at !== null)
      || permission !== "owner" || typeof version !== "number" || !Number.isSafeInteger(version) || version < 1
      || !dateTime(created_at) || !dateTime(updated_at)) return null;
  return { id, owner_account_id, name, area, property_type, readiness, subscription_state,
    trial_ends_at: typeof trial_ends_at === "string" ? trial_ends_at : null,
    permission, version, created_at, updated_at };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isType(value: unknown): value is PropertyType {
  return propertyTypes.some((type) => type === value);
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

function dateTime(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
