import { describe, it, expect } from "vitest";
import { buildSdkPlatforms } from "../tools/configuration.js";

describe("buildSdkPlatforms", () => {
  it("maps flat tool fields to the backend platform blocks", () => {
    expect(
      buildSdkPlatforms({
        ios_bundle_id: "com.a.ios",
        ios_team_id: "TEAM123",
        android_package_name: "com.a.android",
        android_sha256_fingerprints: ["AA:BB"],
        desktop_fallback_url: "https://a.com",
      }),
    ).toEqual({
      ios: { bundle_id: "com.a.ios", app_prefix: "TEAM123" },
      android: { identifier: "com.a.android", sha256s: ["AA:BB"] },
      desktop: { fallback_url: "https://a.com" },
    });
  });

  it("only includes platforms that have a setting", () => {
    expect(buildSdkPlatforms({ android_enabled: false })).toEqual({ android: { enabled: false } });
  });

  it("refuses an empty call", () => {
    expect(() => buildSdkPlatforms({})).toThrow(/at least one/);
  });
});
