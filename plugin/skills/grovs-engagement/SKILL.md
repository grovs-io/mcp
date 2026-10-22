---
name: grovs-engagement
description: Report on Grovs push campaigns, in-app messages, surveys and journeys — delivery, opens, views, clicks, survey answers and comments, journey progress, and A/B or control-group results. Use when the user asks how a campaign, message, survey or journey performed. Read-only; sending or launching happens in the Grovs dashboard. Enterprise feature.
---

# Grovs: Engagement reports

Check `get_status` → `features.push_campaigns`, `in_app`, `journeys` first.

## Flow

1. `list_messaging_campaigns(type: "push" | "in_app" | "journey")` — newest first. Pass `after` with the `next_after` value to page back.
2. `get_messaging_report(type, id, from?, to?)` — one call assembles everything for that campaign.

## Reading the report

- **Push**: delivery counters are **lifetime** totals (they ignore `from`/`to`); say so if the user asked about a period. Open rate = opened ÷ delivered.
- **In-app**: views, unique viewers, clicks, dismissals and click rate for the period, by platform. Surveys add the answer distribution, score and up to 25 recent comments, quoted as users wrote them.
- **Journey**: how many entered, are active, finished, reached the goal or expired, and how many reached each step.
- **Experiment** appears only when the campaign has variants, a control group or the project-wide control group. Lift and confidence compare against control or variant A. If it says more people are needed, the result isn't conclusive yet — say that rather than declaring a winner.

## Not available through MCP

Creating, editing, sending, launching, pausing or cancelling. Point the user to the Grovs dashboard for those.
