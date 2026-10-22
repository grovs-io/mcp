---
name: grovs-analytics
description: Answer questions about app and link performance with Grovs analytics — installs, opens, views, users, revenue, retention, custom events — split by country, platform, app version, campaign, source or any custom event property, over any period and against the previous one. Use when the user asks about metrics, growth, traffic, trends, retention, events or wants a dashboard.
---

# Grovs: Analytics

## Pick the tool

| Question | Tool |
|---|---|
| "How are we doing?" | `get_key_metrics` |
| "Installs by country", "opens per day", "vs last month" | `query_metric` |
| "Is D7 retention improving?" | `get_retention` |
| "Which custom events / properties do we track?" | `list_event_fields`, then `get_field_values` |
| "Did `checkout` fire on Android yesterday?" | `search_events` (built-in fields only, no custom properties) |
| "Build me a dashboard for X" | `query_metric` to check the numbers, then `create_dashboard` |
| One link's daily numbers, top links | `get_link_analytics`, `get_top_links` |

## Discover before you query

Custom events and properties differ per project. Never guess names:

1. `list_event_fields` → property keys (e.g. `plan`).
2. `get_field_values(field: "event_name")` → this project's custom event names.
3. `get_field_values(field: "plan")` → the values a property takes.

Then group or filter with them. Grouping takes the prefix, filters take the bare key:
`group_by: "properties.plan"`, `filters: [{ field: "plan", operator: "is", value: "pro" }]`.

## `query_metric`

- `metric`: views, link_views, opens, installs, link_driven_installs, reinstalls, app_opens, referred_users, unique_visitors, unique_devices, events.
- `group_by`: platform, country, city, os, os_version, device_model, app_version, event_name, screen_name, link_id, campaign_id, source, tracking_source/medium/campaign, ads_platform, language, or `properties.<key>`.
- `granularity`: day / week / month for a trend.
- `compare: true` adds the previous period of the same length. Always use it for "growth", "up or down", "vs last …".
- Top 10 groups by default (`limit` up to 50); everything else is "Other".

If the output says the previous period is only partly retained, don't quote a growth %: the plan's data retention cut the older window.

## Limits you will hit

- Unique counts on raw dimensions (city, os, event_name, properties) are capped at 90 days; plain counters at a year. A `query_too_heavy` error means: narrow the range or group by a rolled-up dimension (country, platform, app_version, source).
- Dates before the plan's retention window are refused.
- Identifiers (visitor, device, session, SDK id) and identity-like properties (email, phone, name, `*_id`) are never available. Don't try to work around it.
- `rate_limited` → wait the seconds given, don't retry immediately.

## Dashboards

`create_dashboard` saves widgets for the whole team in the web app. Each widget is a `query_metric` query plus optional filters/platform. Run the queries first, show the user the numbers and the widget list, and create only after they agree.

## Dates

- No range → last 30 days.
- "This month" → 1st of the month to today. "Last month" → its 1st to its last day.

## Example

User: "How did installs grow last month, by country?"

```
query_metric(project_id: "p_m9f", metric: "installs", group_by: "country", compare: true,
             start_date: "2026-09-01", end_date: "2026-09-30")
→ Total 4,210 (previous 3,580, +17.6%); RO +40%, DE −5% …
```

All tool responses are pre-formatted text. Present them and add the insight; don't reformat.
