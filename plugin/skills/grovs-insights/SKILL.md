---
name: grovs-insights
description: Answer product questions with Grovs analytics. Headline numbers, metrics split by country or platform, trends over time, comparison with the previous period, retention, raw events, and saved dashboards. Use when the user asks "how many", "by country", "over time", "retention", or wants a dashboard.
---

# Grovs: Product Insights

## Steps

1. **Check the project.** Call `get_status`. Take the project ID (use the Prod or Test Project ID, not the instance ID) and check that `analytics` is in the features. If you already have the project_id from this conversation, skip `get_status` and just try the tool: the error message says if analytics isn't available.
2. **Pick the tool.**
   - Headline numbers: `get_key_metrics` (add `series` for one metric over time).
   - New users and revenue trend: `get_user_trends`. App versions: `get_version_distribution`. Install sources: `get_sources_breakdown`.
   - Revenue per product: `get_revenue`. Event volume and tracking gaps: `get_event_volume`.
   - Goals, funnels, screens and paths: see the grovs-funnels skill.
   - "X by Y" or trends: `query_metric` with `metric`, `group_by`, `granularity` (day, week or month) and `compare: true` for the previous period.
3. **Filter on a value you don't know exactly.** Call `list_event_fields` to see the field names, then `list_event_field_values` (use `q` to search) to get the exact values. Then pass them in `filters` as `{field, operator, value}`. Operators are `is`, `is_not` and `contains`.
4. **Retention questions.** Call `get_retention`. It gives day 1, day 7 and day 30 retention and the median churn day.
5. **Save a view.** Call `create_dashboard` with widgets that use the same queries (`metric`, `group_by`, `granularity`, `limit`, `compare`) and no dates. Each widget needs a `title` and can take `viz`, `size` and `filters`. The dashboard picks the date range. Try each query with `query_metric` first.

Use `search_events` only when the user wants to look at individual events.

To change a dashboard (needs "Allow changes"): `update_dashboard` renames or reorders, `save_dashboard_widget` adds or edits a widget, and `delete_item` (type `dashboard` or `dashboard_widget`, `confirm: true`) removes one after the user approves.

## Example

User: "Installs by country last month, compared with the month before."

```
query_metric(project_id: "p_m9f", metric: "installs", group_by: "country",
             start_date: "2026-03-01", end_date: "2026-03-31", compare: true)
```

User: "Only on iOS, daily."

```
query_metric(project_id: "p_m9f", metric: "installs", platform: "ios",
             granularity: "day", start_date: "2026-03-01", end_date: "2026-03-31")
```

## Rules

- Dates are inclusive and written YYYY-MM-DD. With no dates, tools use the last 30 days.
- Platform values are `ios`, `android` and `web`. Desktop counts as web.
- Revenue numbers are not available when you filter by anything other than platform.
- Fields that identify people (emails, user IDs and similar) are refused for grouping, listing and breakdowns. Don't try them.
- On "rate limit reached", wait the number of seconds given, then try again.
- Results are already formatted. Present them and add context, don't reformat.
