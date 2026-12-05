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
Report on push campaigns, in-app messages, surveys, journeys and A/B tests. Enterprise only, read-only.

**Try:** "Which variant won in my onboarding push test?"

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

The plugin connects to the Grovs MCP server, which provides these tools:

### Account

| Tool | Description |
|------|-------------|
| `get_status` | Account info, projects and domains, and which features each instance has |
| `get_usage` | Usage and subscription status for an instance |
| `create_project` | Create a new instance with production and test projects |

### Links

| Tool | Description |
|------|-------------|
| `create_link` | Create a deep link with metadata, tags and custom data |
| `get_link` | Get the details of a link by path |
| `update_link` | Change a link's metadata, tags or redirects |
| `archive_link` | Deactivate a link (cannot be undone) |
| `search_links` | Search and list links with pagination and filters |

### Campaigns

| Tool | Description |
|------|-------------|
| `create_campaign` | Create a campaign to group related links |
| `list_campaigns` | List campaigns with their totals |
| `archive_campaign` | Archive a campaign and deactivate its links |

### Link analytics

| Tool | Description |
|------|-------------|
| `get_analytics_overview` | Project totals (views, installs, opens, revenue) against the previous period |
| `get_link_analytics` | Daily numbers for one link |
| `get_top_links` | Top links ranked by installs |

### Analytics

Platform values are `ios`, `android` and `web` (desktop counts as web).

| Tool | Description |
|------|-------------|
| `query_metric` | Count one metric, with optional grouping, time series, filters and comparison to the previous period |
| `get_key_metrics` | Headline numbers: views, opens, installs, users, revenue |
| `get_retention` | Day 1, day 7 and day 30 retention |

### Events

| Tool | Description |
|------|-------------|
| `search_events` | List raw events, newest first, with filters and text search |
| `list_event_fields` | List the fields and custom properties seen in a date range |
| `list_event_field_values` | List the values a field takes, to build exact filters |

### Dashboards

| Tool | Description |
|------|-------------|
| `list_dashboards` | List custom dashboards and their widgets |
| `create_dashboard` | Create a dashboard with up to 20 metric widgets |

### Segments (Enterprise)

| Tool | Description |
|------|-------------|
| `list_segments` | List saved segments with their latest size |
| `get_segment_fields` | Show the condition types and limits for building a segment |
| `estimate_segment` | Count the people matching a draft or saved segment |
| `create_segment` | Save a segment |
| `get_segment_breakdown` | Split a saved segment by country, platform and more |

### Messaging (Enterprise, read-only)

| Tool | Description |
|------|-------------|
| `list_push_campaigns` | List push campaigns with delivery and open counts |
| `get_push_campaign` | Show one push campaign and its delivery report |
| `list_in_app_messages` | List in-app messages (banners, modals, surveys) |
| `get_in_app_message` | Show one in-app message: content, triggers, targeting and schedule |
| `get_in_app_report` | Views, clicks, dismissals and survey answers for one in-app message |
| `list_in_app_comments` | Read the free-text comments left on a survey |
| `list_journeys` | List journeys with how many people entered and are active |
| `get_journey_report` | Step counts, goals and A/B path results for a journey |
| `get_experiment_results` | A/B test results for a push campaign or in-app message |

### Configuration

| Tool | Description |
|------|-------------|
| `configure_redirects` | Set per-platform redirect behavior (App Store, Play Store, web) |
| `configure_sdk` | Configure iOS and Android SDK settings (bundle ID, team ID, etc.) |

### Enterprise features

Segments and messaging need Grovs Enterprise Edition. `get_status` lists the features each instance has. On a server without them, those tools answer with a clear message instead of failing.

### Privacy

Fields that identify people (emails, user IDs and similar) cannot be grouped, listed or broken down. Raw event search leaves identifying columns out.

### Limits

The backend allows 120 requests a minute, and 30 a minute for heavy reports. Segment queries can take up to a minute. When the limit is hit, the tool says how many seconds to wait.

## Links

- [Grovs Documentation](https://docs.grovs.io)
- [Grovs Dashboard](https://app.grovs.io)
- [MCP Server Source](https://github.com/grovs-io/mcp)
