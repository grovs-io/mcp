import { describe, it, expect } from "vitest";
import { toSearchLinksParams } from "../tools/links.js";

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
    expect(toSearchLinksParams({ status: "all" }).active).toBeNull();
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
