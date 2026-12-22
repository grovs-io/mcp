---
name: grovs-segments
description: Build and size an audience on Grovs. Draft a segment definition, estimate how many people match, save it, and describe it by country or platform. Enterprise only. Use when the user asks to create, size or explore an audience or segment.
---

# Grovs: Segments

## Steps

1. **Check the feature.** Call `get_status` and check that `segments` is in the features. If it isn't, tell the user segments need Grovs Enterprise Edition. If you already have the project_id from this conversation, skip `get_status` and just try the tool: the error message says if segments isn't available.
2. **Learn the building blocks.** Call `get_segment_fields`. It lists the condition types, operators and limits for this project.
3. **Draft and size it.** Write a definition and call `estimate_segment` with `definition`. Show the people and device counts. Adjust until the user is happy.
4. **Save it.** Confirm the name with the user, then call `create_segment` with `name`, an optional `description` and the `definition`.
5. **Describe it.** Call `get_segment_breakdown` with the `segment_id` and `by: "country"` or `by: "platform"`.

To size a segment you already saved, call `estimate_segment` with `segment_id` (from `list_segments`). To read one with its size history, call `get_segment`.

## Changing a saved segment (needs "Allow changes")

- `update_segment` changes the name, description or definition. Estimate the new definition first.
- Live in-app messages keep their old audience until `in_app_message_action` with `action: "update_audience"` and `confirm: true`.
- Archive with `update_segment` `archived: true` or `delete_item` (type `segment`). Both need `confirm: true` after the user approves.

## Definition shape

An outer `operator` (`and` or `or`) with 1 to 5 `groups`. Each group has its own `operator` and 1 to 10 `conditions`.

Negative conditions (`negate`, `is_not`) only work inside an `and` group that also has a positive condition.

### "Bought in the last 30 days on iOS"

```json
{
  "operator": "and",
  "groups": [
    {
      "operator": "and",
      "conditions": [
        { "type": "purchase", "window": { "last_days": 30 } },
        { "type": "device", "field": "platform", "op": "is", "value": "ios" }
      ]
    }
  ]
}
```

### "Installed from campaign 12 but did not open the app in 7 days"

```json
{
  "operator": "and",
  "groups": [
    {
      "operator": "and",
      "conditions": [
        { "type": "acquisition", "field": "campaign_id", "op": "is", "value": 12 },
        {
          "type": "event",
          "event_type": "app_open",
          "window": { "last_days": 7 },
          "negate": true
        }
      ]
    }
  ]
}
```

Call `get_segment_fields` first to confirm the exact field names and value formats for the project.

## Rules

- Segment queries can take up to a minute. Warn the user.
- On "Too many segment queries are running; retry shortly.", wait a few seconds and try again.
- Properties that identify people can't be used in a breakdown.
- A purchase condition is not available when revenue collection is off for the project.
- Saved segments target push, in-app messages and journeys (see the grovs-messaging skill).
- Values shown as `[hidden]` identify people and are not shown through MCP.
