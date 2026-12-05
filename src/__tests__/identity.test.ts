import { describe, it, expect } from "vitest";
import { isIdentityField, assertNotIdentity, normalizeKey } from "../tools/identity.js";
import { QUERY_BUILTINS, ENUMS } from "../tools/schemas.js";

describe("normalizeKey", () => {
  it("snake-cases camelCase and separators", () => {
    expect(normalizeKey("customerEmail")).toBe("customer_email");
    expect(normalizeKey("customer-email")).toBe("customer_email");
    expect(normalizeKey("user.email")).toBe("user_email");
  });
});

describe("isIdentityField", () => {
  it.each([
    ["visitor_id", true],
    ["session_id", true],
    ["country", false],
    ["screen_name", false],
    ["event_name", false],
    ["properties.email", true],
    ["properties.customerEmail", true],
    ["properties.customer_id", true],
    ["properties.first_name", true],
    ["properties.is_email_verified", false],
    ["properties.plan", false],
    ["plan", false],
    ["user.anything", true],
    ["purchase.product_id", false],
  ])("%s -> %s", (field, blocked) => {
    expect(isIdentityField(field, QUERY_BUILTINS)).toBe(blocked);
  });

  it("judges breakdown built-ins only by the identity field list", () => {
    expect(isIdentityField("campaign", ENUMS.breakdown_dimensions)).toBe(false);
  });
});

describe("assertNotIdentity", () => {
  it("throws a clear error", () => {
    expect(() => assertNotIdentity("properties.email", QUERY_BUILTINS)).toThrow(
      /properties.email is not available through MCP/,
    );
  });
  it("accepts undefined", () => {
    expect(() => assertNotIdentity(undefined, QUERY_BUILTINS)).not.toThrow();
  });
});
