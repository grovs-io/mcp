---
name: grovs-funnels
description: Define and read the Grovs north star and conversion funnels, plus screen and path reports. Enterprise only. Use when the user asks what their key goal or north star is, how many people convert, where people drop off, which screens matter, or what path leads to a goal.
---

# Grovs: North Star and Funnels

## Steps

1. **Check the feature.** Call `get_status` and check that `north star` and `funnels` are in the features. If not, tell the user these need Grovs Enterprise Edition.
2. **Find the north star.** Call `get_north_star`. If none is set, call `list_north_star_candidates` and suggest the event, screen or purchase most people reach.
3. **Try a goal before saving it.** Call `get_north_star_report` with `goal` (a what-if). A goal is exactly one of `event`, `screen`, `system` (install, app_open...) or `purchase: true`, plus `window_hours` (a multiple of 24, up to 2160).
4. **Save it** with `set_north_star` once the user agrees. It changes the numbers everyone in the project sees.
5. **Funnels.** `get_funnel_report` with no `funnel_id` shows install → north star. For a custom one, `save_funnel` with `name` and 2 to 10 `steps` (same shape as a goal, without `window_hours`; `screen: "*"` means any screen). Then `get_funnel_report` with its ID. Add `breakdown` (source, platform, app_version, country, tracking_campaign) to compare groups.
6. **Screens and paths.** `get_screens_report` ranks screens by views, with exit rate and north star rate. `get_paths_report` with `mode: "after"` and an `anchor` screen shows where people go next. `mode: "before"` shows the paths that lead to the north star.

## Example

"How many people who install end up subscribing within a week?"

```
get_north_star_report(project_id: "p_m9f", goal: {purchase: true, window_hours: 168})
get_funnel_report(project_id: "p_m9f")
```

## Rules

- Reports cover up to 90 days. Rates are shown as percents.
- Property filters on steps use `properties.<key>`. Fields that identify people are refused, and stored values that identify people show as `[hidden]`.
- `set_north_star`, `save_funnel` and deletes need "Allow changes" at connect. Delete a funnel with `delete_item` (type `funnel`, `confirm: true`) only after the user approves.
- Results are already formatted. Present them and add context.
