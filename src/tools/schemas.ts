import { z } from "zod/v4";
import enums from "../backend-enums.json" with { type: "json" };

type NonEmpty = [string, ...string[]];

export const ENUMS = enums;

export const PROJECT_ID_DESC =
  "Prod or Test Project ID from get_status (use the Prod/Test Project ID columns, NOT the instance ID)";

// IDs that go into URL paths: "." and ".." would resolve to a parent route.
export const pathSegment = z
  .string()
  .min(1)
  .refine((s) => s !== "." && s !== "..", "Invalid ID");

export const projectId = pathSegment.describe(PROJECT_ID_DESC);

export const platform = z
  .enum(["ios", "android", "web"])
  .optional()
  .describe("Filter by platform: ios, android or web (desktop browsers count as web)");

export const startDate = z.iso
  .date()
  .optional()
  .describe("Start date YYYY-MM-DD, inclusive. Defaults to 30 days ago");
export const endDate = z.iso
  .date()
  .optional()
  .describe("End date YYYY-MM-DD, inclusive. Defaults to today");

export const metric = z
  .enum(enums.metrics as NonEmpty)
  .describe(
    "What to count. views: link page views; link_views: views of a specific link; opens: app opened from a link; " +
      "installs; link_driven_installs: installs that came from a link; reinstalls; app_opens: app launches; " +
      "referred_users; unique_visitors; unique_devices; events: every event",
  );

export const QUERY_BUILTINS: string[] = [...enums.dimensions, ...enums.identity_fields];

export const groupBy = z
  .string()
  .optional()
  .describe(
    `Split results by one of: ${enums.dimensions.join(", ")}, or properties.<key> for a custom event property`,
  );

export const granularity = z
  .enum(enums.granularities as NonEmpty)
  .optional()
  .describe("Add a time series by day, week or month. Leave out for totals only");

export const queryLimit = z
  .int()
  .min(1)
  .max(enums.max_limit)
  .optional()
  .describe(`Top groups to return, 1-${enums.max_limit} (default 10)`);

const scalar = z.union([z.string(), z.number()]);

export const filter = z.object({
  field: z
    .string()
    .min(1)
    .max(256)
    .describe(
      "A built-in field (platform, country, event_name, link_id, ...), a bare event property key, or purchase.<key>",
    ),
  operator: z
    .enum(enums.event_filter_operators as NonEmpty)
    .describe("is, is_not, or contains (case-insensitive, single value)"),
  value: z
    .union([scalar, z.array(scalar).min(1).max(100)])
    .describe("A value, or a list of values for is / is_not"),
});
export type Filter = z.infer<typeof filter>;

export const filters = z
  .array(filter)
  .max(25)
  .optional()
  .describe("Up to 25 filters, all must match");

export const listLimit = z
  .int()
  .min(1)
  .max(200)
  .optional()
  .describe("Rows per page, 1-200 (default 200)");
export const after = z
  .string()
  .optional()
  .describe("Pass next_after from the previous page to get the next page");

export const reportFrom = z.iso
  .date()
  .optional()
  .describe("Report start date YYYY-MM-DD. Defaults to the launch day, at most 91 days back");
export const reportTo = z.iso
  .date()
  .optional()
  .describe("Report end date YYYY-MM-DD. Defaults to today");

const DAY_MS = 86_400_000;

export function assertReportRange(from?: string, to?: string): void {
  if (!from || !to) return;
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS;
  if (days < 0 || days > enums.report_max_days - 1) {
    throw new Error(
      `The report range must be 1 to ${enums.report_max_days} days, with from on or before to.`,
    );
  }
}

export const instanceId = pathSegment.describe("Instance ID from get_status (not a project ID)");

export const confirm = z
  .literal(true)
  .describe("Set true only after the user approved this exact action");
