import { describe, it, expect } from "vitest";
import { buildSdkPlatforms, buildRedirectRequests } from "../tools/configuration.js";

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

describe("buildRedirectRequests", () => {
  it("maps the fallback and preview flags", () => {
    expect(
      buildRedirectRequests({ default_fallback_url: "https://a.com", show_preview_ios: true }),
    ).toEqual([{ default_fallback: "https://a.com", show_preview_ios: true }]);
  });

  it("refuses preview flags without a fallback, because the backend ignores them", () => {
    expect(() => buildRedirectRequests({ show_preview_android: false })).toThrow(
      /default_fallback_url/,
    );
  });

  it("builds phone and tablet requests for mobile platforms", () => {
    expect(
      buildRedirectRequests({
        ios_open_app_store: true,
        android_fallback_url: "https://a.com/android",
      }),
    ).toEqual([
      {
        platforms: {
          ios: { variation: "phone", appstore: true, enabled: true },
          android: {
            variation: "phone",
            fallback_url: "https://a.com/android",
            appstore: false,
            enabled: true,
          },
        },
      },
      {
        platforms: {
          ios: { variation: "tablet", appstore: true, enabled: true },
          android: {
            variation: "tablet",
            fallback_url: "https://a.com/android",
            appstore: false,
            enabled: true,
          },
        },
      },
    ]);
  });

  it("uses the desktop variation and sends one request when tablets are skipped", () => {
    expect(
      buildRedirectRequests({ desktop_fallback_url: "https://a.com", include_tablets: false }),
    ).toEqual([
      {
        platforms: {
          desktop: {
            variation: "desktop",
            fallback_url: "https://a.com",
            appstore: false,
            enabled: true,
          },
        },
      },
    ]);
  });

  it("refuses an empty call", () => {
    expect(() => buildRedirectRequests({})).toThrow(/at least one/);
  });
});
