import { ENUMS } from "./schemas.js";

const IDENTITY_PROPERTY = new RegExp(`^(?:${ENUMS.identity_property_core})$`);

// Same normalisation as the backend: customerEmail, customer-email and user.email all become snake_case.
export function normalizeKey(key: string): string {
  return key
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .replace(/[-. ]/g, "_")
    .toLowerCase();
}

export function isIdentityField(field: string, builtin: readonly string[]): boolean {
  if (builtin.includes(field)) return ENUMS.identity_fields.includes(field);
  if (field.startsWith("user.")) return true;
  if (field.startsWith("purchase.")) return false;
  return IDENTITY_PROPERTY.test(normalizeKey(field.replace(/^properties\./, "")));
}

export function assertNotIdentity(field: string | undefined, builtin: readonly string[]): void {
  if (field && isIdentityField(field, builtin)) {
    throw new Error(
      `${field} is not available through MCP because it can identify a person. Use a field that does not identify people.`,
    );
  }
}
