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
Any metric by any dimension over time and against the previous period, retention, custom events, and saved dashboards.

**Try:** "How did installs grow last month by country?"

### grovs-audience
Define, size and break down audience segments (Enterprise).

**Try:** "How many iOS users in Germany checked out twice this month?"

### grovs-engagement
Reports for push campaigns, in-app messages, surveys and journeys, including A/B results (Enterprise).

**Try:** "How did last week's push campaign do?"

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

The plugin connects to the Grovs MCP server which provides these tools:

| Tool | Description |
|------|-------------|
| `get_status` | View instances, projects, domains, and current config |
| `get_usage` | Check usage metrics and subscription status for an instance |
| `create_project` | Create a new instance with production and test projects |
| `create_link` | Create a deep link with metadata and custom data |
| `get_link` | Get details of a specific link |
| `update_link` | Update a link's metadata, tags, or redirects |
| `archive_link` | Deactivate a link permanently |
| `search_links` | Search and list links with filters |
| `get_analytics_overview` | Project-level analytics (views, installs, opens, revenue) |
| `get_link_analytics` | Analytics for a specific link |
| `get_top_links` | Top performing links by views/clicks |
| `create_campaign` | Create a campaign to group related links |
| `list_campaigns` | List campaigns with aggregated metrics |
| `archive_campaign` | Archive a campaign and deactivate its links |
| `configure_redirects` | Set redirect behavior for a project |
| `configure_sdk` | Configure iOS/Android SDK settings |
| `query_metric` | Any metric by any dimension, as a series, vs the previous period |
| `get_key_metrics` | Headline numbers for a period |
| `get_retention` | Day-1/7/30 retention |
| `list_event_fields` / `get_field_values` | Discover custom events, properties and their values |
| `search_events` | Recent individual events, identifiers removed |
| `list_dashboards` / `create_dashboard` | Saved analytics dashboards |
| `list_segments` / `get_segment_fields` / `estimate_segment` / `create_segment` / `get_segment_breakdown` | Audience segments (Enterprise) |
| `list_messaging_campaigns` / `get_messaging_report` | Push, in-app and journey reports (Enterprise) |

## Links

- [Grovs Documentation](https://docs.grovs.io)
- [Grovs Dashboard](https://app.grovs.io)
- [MCP Server Source](https://github.com/grovs-io/mcp)
