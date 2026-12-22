# Grovs Plugin for Claude Code

Manage deep links, analytics, and app configuration for your mobile apps — directly from Claude Code.

## What is Grovs?

[Grovs](https://grovs.io) is a deep linking platform for mobile apps. It provides Universal Links (iOS), App Links (Android), deferred deep linking, analytics, and social preview configuration.

## Installation

```bash
claude plugin install grovs
```

This installs the Grovs MCP server and a set of skills that teach Claude how to use it.

## Authentication

On first use, Claude Code will open a browser window to authenticate with your Grovs account via OAuth. No API keys needed.

## Available Skills

### grovs-setup-project
Set up a new Grovs project for your mobile app. Creates an instance, configures SDK settings for iOS/Android, and sets up redirect behavior.

**Try:** "Set up Grovs for my iOS app with bundle ID com.mycompany.myapp"

### grovs-create-link
Create deep links with social previews, tags, custom data, and redirect overrides.

**Try:** "Create a deep link for our summer sale that opens the promotions screen"

### grovs-analytics
View link performance: overview metrics, top links (ranked by installs), and per-link analytics.

**Try:** "How are my deep links performing this month?"

### grovs-insights
Answer product questions with analytics: headline numbers, metrics split by country or platform, trends, retention, and saved dashboards.

**Try:** "Installs by country last month, compared with the month before"

### grovs-segments
Build and size an audience, save it, and describe it by country or platform. Enterprise only.

**Try:** "How many people bought in the last 30 days on iOS?"

### grovs-messaging
Report on and run push campaigns, in-app messages, surveys, journeys and A/B tests. Enterprise only. Sends and launches need Allow changes and the user's approval.

**Try:** "Which variant won in my onboarding push test?"

### grovs-funnels
Define and read the north star and funnels, plus screen and path reports. Enterprise only.

### grovs-manage-links
Search, view, update, and archive your existing links.

**Try:** "Show me all links tagged 'marketing'" or "Update the title on my /summer-sale link"

### grovs-campaigns
Group links into campaigns and track them as a whole — views, opens, installs, and revenue.

**Try:** "Create a Summer Sale campaign and add these links to it"

### grovs-configure-platform
Configure iOS/Android SDK settings, Universal Links, App Links, and redirect behavior.

**Try:** "Set up Android App Links for package com.mycompany.myapp"

## MCP Tools

85 tools: 50 reads and 35 changes. Every connection can use the reads. The change tools only appear when the user ticks **Allow changes** on the consent screen; a read-only connection never sees them. To change access, first revoke the app in the Grovs dashboard under **Account → Connected Apps**, then reconnect. Disconnecting only in your AI tool leaves the old access working for up to 90 days.

These also need `confirm: true`: push send, send_winner, cancel and test; in-app and journey launch, resume and end; in-app update_audience and test; in-app slot images on a message past draft; inviting, re-roling and removing team members; edits to an in-app message or journey that is not a draft; setting a smart banner live, or editing (including pausing) one that is already live; turning in-app messages off; archiving a segment (`update_segment` with `archived: true`), a link (`archive_link`) or a campaign (`archive_campaign`); and every delete except a project. Deleting a project takes two calls: the first returns a preview and a one-time `confirm_code` (10 minutes), and the second sends that code after the user approves. The tool descriptions tell the AI to show the user what will happen and ask first. `confirm` is a guardrail for the AI, not a security boundary: the write scope and the user's role decide what a token can do.

### Reads

| Area | Tools |
|------|-------|
| Account | `get_status`, `get_usage`, `list_members`, `get_setup_progress` |
| Links and campaigns | `get_link` (with last open), `search_links`, `list_campaigns`, `get_campaign_analytics` |
| Link analytics | `get_analytics_overview`, `get_link_analytics`, `get_top_links` |
| Analytics | `query_metric`, `get_key_metrics` (optional series), `get_retention`, `get_user_trends`, `get_version_distribution`, `get_sources_breakdown`, `get_event_volume`, `get_revenue` |
| North star and funnels (Enterprise) | `get_north_star`, `list_north_star_candidates`, `get_north_star_report`, `list_funnels`, `get_funnel_report`, `get_screens_report`, `get_paths_report` |
| Events | `search_events`, `list_event_fields`, `list_event_field_values` |
| Dashboards | `list_dashboards` |
| Segments (Enterprise) | `list_segments`, `get_segment`, `get_segment_fields`, `estimate_segment`, `get_segment_breakdown` |
| Messaging (Enterprise) | `list_push_campaigns`, `get_push_campaign`, `estimate_push_audience`, `list_in_app_messages`, `get_in_app_message`, `get_in_app_report`, `list_in_app_comments`, `list_journeys`, `get_journey`, `get_journey_report`, `get_experiment_results`, `get_engagement_settings` |
| Settings | `get_project_settings`, `list_smart_banners`, `list_event_destinations` (Enterprise) |

### Changes (needs Allow changes)

| Area | Tools |
|------|-------|
| Projects | `create_project`, `update_project`, `set_setup_step` |
| Team (admins) | `invite_member`, `update_member_role`, `remove_member` |
| Links and campaigns | `create_link`, `update_link`, `archive_link`, `create_campaign`, `update_campaign`, `archive_campaign` |
| Settings | `configure_redirects`, `configure_sdk`, `update_project_settings`, `add_custom_domain`, `verify_custom_domain`, `save_smart_banner`, `smart_banner_action` |
| Analytics | `set_north_star`, `save_funnel`, `create_dashboard`, `update_dashboard`, `save_dashboard_widget` |
| Segments | `create_segment`, `update_segment` |
| Messaging | `save_push_campaign`, `push_campaign_action` (send, send winner, cancel, test), `save_in_app_message`, `set_in_app_image`, `in_app_message_action` (launch, pause, resume, end, duplicate, update audience, test), `save_journey`, `journey_action` (launch, pause, resume, end, duplicate), `update_engagement_settings` |
| Deletes | `delete_item`: funnel, dashboard, widget, segment, smart banner, in-app message, journey, custom domain, platform app config, project |

Secrets (push certificates, API keys), billing, per-person data and file uploads stay in the Grovs dashboard. Images can be set from an https URL instead: Grovs downloads the file (push and in-app: PNG, JPEG or GIF; banner icons: PNG, JPEG or WebP; up to 1 MB).

### Enterprise features

Segments, messaging, north star, funnels, revenue and event destinations need Grovs Enterprise Edition. `get_status` lists the features each instance has. On a server without them, those tools answer with a clear message instead of failing.

### Privacy

Fields that identify people (emails, user IDs and similar) cannot be grouped, listed or broken down. Raw event search leaves identifying columns out.

### Limits

The backend allows 120 requests a minute per connection (user + app, not per access token — a token refresh doesn't reset it), and 30 a minute for heavy reports. Changes are capped at 30 a minute, and destructive actions at 10 a minute (push send and send_winner, test sends, team changes, launches, resumes and deletes). Segment queries can take up to a minute. When the limit is hit, the tool says how many seconds to wait.

## Links

- [Grovs Documentation](https://docs.grovs.io)
- [Grovs Dashboard](https://app.grovs.io)
- [MCP Server Source](https://github.com/grovs-io/mcp)
