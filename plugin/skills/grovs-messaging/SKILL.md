---
name: grovs-messaging
description: Report on Grovs push campaigns, in-app messages, surveys, journeys and A/B tests. Enterprise only and read-only. Use when the user asks how a push or in-app message performed, what survey answers say, how a journey converts, or which test variant won.
---

# Grovs: Messaging Reports

## Steps

1. **Check the feature.** Call `get_status` and check the features list. If the feature you need (push campaigns, in-app messages or journeys) is missing, tell the user these tools need Grovs Enterprise Edition. If you already have the project_id from this conversation, skip `get_status` and just try the tool: the error message says if the feature isn't available.
2. **Find the item.** Use the list tool, then the report tool with the ID it returns:

| Question about | Find it | Then |
|----------------|---------|------|
| Push campaign | `list_push_campaigns` | `get_push_campaign` (delivery report) |
| In-app message | `list_in_app_messages` | `get_in_app_message` for setup, `get_in_app_report` for results |
| Journey | `list_journeys` | `get_journey_report` |
| A/B test | `list_push_campaigns` or `list_in_app_messages` | `get_experiment_results` with `kind: "push"` or `"in_app"` |

Lists can be filtered with `status` and paged with `limit` and `after` (pass `next_after` from the previous page).

Report ranges use `from` and `to` (YYYY-MM-DD) and can be up to 92 days. Without them the report covers the launch day to today, at most 91 days back.

## A/B tests

Call `get_experiment_results` and explain it in plain words:

- Lift is how much better or worse a variant did than the baseline.
- Confidence of 95% or more means the result is likely real.
- Below that, say it is not proven yet.
- `more_people_needed` means the test has too little data. Wait before picking a winner.

## Surveys

1. Call `get_in_app_report` and read the answers.
2. Call `list_in_app_comments` with `values` set to the low scores (for example `["1", "2"]`) to read why people were unhappy. Page with `before` (pass `next_before` from the previous page).

## Rules

- These tools are read-only. Creating, editing or sending messages happens in the Grovs dashboard.
- On "rate limit reached", wait the seconds given.
- Results are already formatted. Present them and add context.
