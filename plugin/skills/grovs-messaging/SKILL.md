---
name: grovs-messaging
description: Report on and run Grovs push campaigns, in-app messages, surveys, journeys and A/B tests. Enterprise only. Use when the user asks how a push or in-app message performed, what survey answers say, how a journey converts, which variant won, or wants to draft, send, launch, pause or edit a message or journey.
---

# Grovs: Messaging

## Steps

1. **Check the feature.** Call `get_status` and check the features list. If the feature you need (push campaigns, in-app messages or journeys) is missing, tell the user these tools need Grovs Enterprise Edition. If you already have the project_id from this conversation, skip `get_status` and just try the tool: the error message says if the feature isn't available.
2. **Find the item.** Use the list tool, then the detail or report tool with the ID it returns:

| Question about | Find it | Then |
|----------------|---------|------|
| Push campaign | `list_push_campaigns` | `get_push_campaign` (delivery report) |
| In-app message | `list_in_app_messages` | `get_in_app_message` for setup, `get_in_app_report` for results |
| Journey | `list_journeys` | `get_journey` for setup, `get_journey_report` for results |
| A/B test | `list_push_campaigns` or `list_in_app_messages` | `get_experiment_results` with `kind: "push"` or `"in_app"` |
| Project-wide caps | `get_engagement_settings` | `update_engagement_settings` |

Lists can be filtered with `status` and paged with `limit` and `after` (pass `next_after` from the previous page).

Report ranges use `from` and `to` (YYYY-MM-DD) and can be up to 92 days. Without them the report covers the launch day to today, at most 91 days back.

## Making changes (needs "Allow changes")

Change tools only show up when the user ticked "Allow changes" when connecting Grovs. If they're missing, or a call says the connection is read-only, tell the user to get write access: revoke the app under Account → Connected Apps, then reconnect and tick "Allow changes".

1. **Draft.** `save_push_campaign`, `save_in_app_message` or `save_journey`. Without an ID they create a draft. With an ID they change only the fields you pass. Saving never sends anything.
2. **Add images** (optional). `save_push_campaign` takes `image_url`. `set_in_app_image` sets a `portrait` or `landscape` slot, or with `media` hosts an image and returns a URL for HTML messages. URLs must be https; Grovs downloads the file (PNG, JPEG or GIF, up to 1 MB). `image_url: null` removes the image.
3. **Test it** (optional). Ask the user for their own test identity in their app, then call `push_campaign_action` or `in_app_message_action` with `action: "test"`, `identifier` and `confirm: true`. It goes only to that person's devices and isn't counted in stats. In-app tests show at the next sync, within 30 minutes.
4. **Size the audience.** Push: `estimate_push_audience` with `segment_id` or `campaign_id`. In-app and journeys: `estimate_segment` with the target `segment_id` for a live count (the size on `get_segment` can be stale).
5. **Ask the user.** Show the name, the audience count, the content and the schedule. Ask them to approve.
6. **Run it** with `confirm: true`:
   - `push_campaign_action`: `send` (now, or at `scheduled_at`), `send_winner` (with `variant`), `cancel`.
   - `in_app_message_action`: `launch`, `pause`, `resume`, `end`, `duplicate`, `update_audience`.
   - `journey_action`: `launch`, `pause`, `resume`, `end`, `duplicate`.

`confirm: true` is required for send, send_winner, cancel, test, launch, resume, end and update_audience, for slot images and edits to a message or journey that is not a draft, and for `update_engagement_settings` with `enabled: false`. Pause and duplicate don't need it. Delete drafts with `delete_item` (type `in_app_message` or `journey`, `confirm: true`).

Push audiences are always a saved segment. Lists of people can't be targeted through MCP.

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

- Never send, launch or resume without the user's explicit approval of what you showed them.
- "Messaging is paused" means the project is over its free MAU quota. Sends and launches stay blocked until the plan is upgraded.
- A conflict error ("already been sent", "Only a draft can be launched") means the state changed. Read the item again and tell the user.
- Values shown as `[hidden]` identify people and are not shown through MCP.
- On "rate limit reached", wait the seconds given.
- Results are already formatted. Present them and add context.
