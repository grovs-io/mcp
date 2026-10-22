---
name: grovs-audience
description: Build and size Grovs audience segments — people who did an event, use a platform or app version, came from a campaign, bought something, or have a profile property — and see who is in them. Use when the user asks "how many users…", wants to define a target group, or asks for a segment to use in push, in-app messages or journeys. Enterprise feature.
---

# Grovs: Audience segments

Check `get_status` → `features.segments` first. If false, segments are not available on this install.

## Flow

1. `get_segment_fields` — the condition catalogue and limits. Read it before writing a definition.
2. Write the definition, then `estimate_segment` to size it. Iterate with the user.
3. `create_segment` only after the user agrees on the definition and name.
4. `get_segment_breakdown(segment_id, by)` to see the mix: platform, country, app_version, source, campaign, first_seen_week, or `properties.<key>`.
5. `list_segments` shows saved segments with their latest size.

## Definition format

```json
{
  "version": 1,
  "operator": "or",
  "groups": [
    { "operator": "and", "conditions": [
      { "type": "device", "field": "platform", "op": "is", "value": ["ios"], "mode": "current" },
      { "type": "event", "event_name": "checkout", "count": 2, "window": { "last_days": 30 } }
    ] }
  ]
}
```

- Top-level `operator` joins groups, each group's `operator` joins its conditions. 1–5 groups, 1–10 conditions each.
- Windows: `{ "last_days": N }` or `{ "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }`.
- Condition types: `event` (event_type / event_name / any, count, filters, negate), `device` (platform, os, app_version, country… with mode current/used), `profile` (`properties.<key>`), `first_seen` (gte/lte date), `acquisition` (link_id, campaign_id, tracking_source/medium), `purchase` (needs revenue collection).
- Find real event names with `get_field_values(field: "event_name")` before using them.

## Notes

- A breakdown of a segment nobody has counted yet can take over 90s and time out; retry it once, the count is cached by then.
- Estimates can take up to a minute on big projects. `segment_busy` means too many segment queries are running: wait a few seconds and retry once.
- "Did not" conditions that reach past data retention are refused (`window_expired`).
- Member lists are not available through MCP; counts and breakdowns are.
