import { describe, it, expect } from "vitest";
import {
  toSearchLinksParams,
  normalizeRedirects,
  mergeRedirects,
  pathFromName,
} from "../tools/links.js";

describe("toSearchLinksParams", () => {
  it("renames the tool fields to the backend names", () => {
    expect(
      toSearchLinksParams({ limit: 50, search: "promo", sort_by: "installs", sort_order: "asc" }),
    ).toEqual({
      per_page: 50,
      term: "promo",
      sort_by: "installs",
      ascending: true,
    });
  });

  it("maps status to the active flag", () => {
    expect(toSearchLinksParams({ status: "archived" }).active).toBe(false);
    expect(toSearchLinksParams({ status: "active" }).active).toBeUndefined();
    expect(toSearchLinksParams({}).active).toBeUndefined();
  });

  it("passes filters through", () => {
    expect(
      toSearchLinksParams({ campaign_id: 4, platform: "ios", start_date: "2026-11-01" }),
    ).toEqual({
      campaign_id: 4,
      platform: "ios",
      start_date: "2026-11-01",
    });
  });
});

describe("normalizeRedirects", () => {
  it("defaults open_app_if_installed to true, as the docs promise", () => {
    expect(
      normalizeRedirects({
        ios: "https://a",
        android: { url: "https://b" },
        desktop: { url: "https://c", open_app_if_installed: false },
      }),
    ).toEqual({
      ios: { url: "https://a", open_app_if_installed: true },
      android: { url: "https://b", open_app_if_installed: true },
      desktop: { url: "https://c", open_app_if_installed: false },
    });
  });
  it("drops platforms set to null", () => {
    expect(normalizeRedirects({ ios: null })).toEqual({});
  });
});

describe("mergeRedirects", () => {
  const current = {
    ios_custom_redirect: { url: "https://old-ios", open_app_if_installed: true },
    android_custom_redirect: { url: "https://old-android", open_app_if_installed: false },
    desktop_custom_redirect: null,
  };
  it("keeps platforms the caller did not mention", () => {
    expect(mergeRedirects(current, { ios: "https://new-ios" })).toEqual({
      ios: { url: "https://new-ios", open_app_if_installed: true },
      android: { url: "https://old-android", open_app_if_installed: false },
    });
  });
  it("removes a platform set to null", () => {
    expect(mergeRedirects(current, { android: null })).toEqual({
      ios: { url: "https://old-ios", open_app_if_installed: true },
    });
  });
});

describe("pathFromName", () => {
  it("slugifies a latin name", () => expect(pathFromName("Summer Sale")).toBe("summer-sale"));
  it("lets the backend pick a path when the name has no latin characters", () =>
    expect(pathFromName("夏のセール")).toBeUndefined());
});
