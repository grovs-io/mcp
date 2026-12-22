<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://s3.eu-north-1.amazonaws.com/grovs.io/full-white.svg">
    <img src="https://s3.eu-north-1.amazonaws.com/grovs.io/full-black.svg" width="120" alt="Grovs">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/grovs-io/mcp/releases"><img src="https://img.shields.io/github/v/release/grovs-io/mcp?style=flat-square&color=4F46E5" alt="Latest release"/></a>
  <a href="#"><img src="https://img.shields.io/badge/MCP-1.0-4F46E5?style=flat-square" alt="MCP 1.0"/></a>
  <a href="#"><img src="https://img.shields.io/badge/Claude%20Code-supported-4F46E5?style=flat-square" alt="Claude Code"/></a>
  <a href="#"><img src="https://img.shields.io/badge/Cursor-supported-4F46E5?style=flat-square" alt="Cursor"/></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/grovs-io/mcp?style=flat-square&color=4F46E5" alt="MIT License"/></a>
  <a href="https://github.com/grovs-io/mcp/stargazers"><img src="https://img.shields.io/github/stars/grovs-io/mcp?style=flat-square&color=4F46E5" alt="GitHub stars"/></a>
</p>

<p align="center">
  MCP server for managing deep links, analytics, and app configuration on <a href="https://grovs.io">Grovs</a>.
  <br />
  Works with Claude Code, Cursor, Windsurf, and any MCP-compatible client.
</p>

<p align="center">
  <a href="https://grovs.io">Website</a> &middot;
  <a href="https://docs.grovs.io">Documentation</a> &middot;
  <a href="https://github.com/grovs-io/mcp/issues">Issues</a>
</p>

---

## What is Grovs?

[Grovs](https://grovs.io) is an open-source, privacy-first growth platform for mobile apps — a self-hostable alternative to Branch.io and AppsFlyer. It provides:

- **Deep Linking** — one link that routes users to the right content across iOS, Android, and web. Deferred deep links survive the install flow so users land on the right screen on first open.
- **Attribution** — deterministic, first-party install and event attribution. No fingerprinting, no data sharing with ad networks.
- **Revenue Analytics** — in-app purchases, subscriptions, and custom revenue events matched back to the campaign that drove the install.
- **Campaigns** — group links, track performance, and compare results across channels.

EU-hosted, open-source SDKs, 20M+ daily active users in production. See the [backend repo](https://github.com/grovs-io/backend) for self-hosting.

## What is this MCP server?

This is an [MCP (Model Context Protocol)](https://modelcontextprotocol.io) server that lets AI assistants manage your Grovs platform through natural language. Create deep links, check analytics, configure redirects, run campaigns — without leaving your editor.

## Quick Start

### Claude Code

```
/plugin marketplace add grovs-io/mcp
/plugin install grovs@grovs
```

Installs the MCP server and skills that teach Claude how to use Grovs. On first use, a browser window opens for OAuth — no API keys needed.

### Cursor

Open **Settings > MCP** and add a new server:

```json
{
  "mcpServers": {
    "grovs": {
      "url": "https://mcp.grovs.io/mcp"
    }
  }
}
```

### Windsurf

Add to `~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "grovs": {
      "serverUrl": "https://mcp.grovs.io/mcp"
    }
  }
}
```

### VS Code (GitHub Copilot)

Add to your `.vscode/mcp.json`:

```json
{
  "servers": {
    "grovs": {
      "type": "http",
      "url": "https://mcp.grovs.io/mcp"
    }
  }
}
```

### ChatGPT Desktop

Open **Settings > MCP Servers > Add Server** and enter:

```
https://mcp.grovs.io/mcp
```

### Self-Hosted

If you're running your own Grovs backend, run the MCP server locally and point your client to it:

```bash
git clone https://github.com/grovs-io/mcp.git
cd mcp
npm install && npm run build
npm start
```

Or with Docker:

```bash
docker build -t grovs-mcp .
docker run -p 8080:8080 grovs-mcp
```

Then use `http://localhost:8080/mcp` as the server URL in any of the client configs above.

> All clients will trigger an OAuth flow on first use — a browser window opens to authenticate with your Grovs account.

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `8080` | Server port |
| `GROVS_API_URL` | `https://mcp.grovs.io` | Grovs backend URL (override for self-hosted) |
| `PUBLIC_URL` | `http://localhost:8080` | Public URL of this MCP server (used for OAuth callbacks) |

Copy `.env.example` to `.env` for local development.

## Tools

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

## Architecture

```
MCP Client (Claude Code, Cursor, etc.)
    │
    │  MCP protocol over HTTP
    ▼
Express app (src/app.ts)
    │
    ├── OAuth flow (/authorize, /callback, /register)
    │
    └── MCP endpoint (/mcp)
            │
            ├── Tool registration (src/server.ts)
            │       Zod schema validation + runWithAuth error boundary
            │
            ├── Handlers (src/tools/handlers.ts)
            │       Business logic, plain functions, throw on error
            │
            ├── Formatters (src/tools/formatters.ts)
            │       Convert API JSON to human-readable text
            │
            └── API client (src/api-client.ts)
                    HTTP calls to Grovs backend
```

## Development

```bash
npm run dev          # start with auto-reload
npm run build        # compile TypeScript
npm test             # run tests
npm run test:watch   # run tests in watch mode
npm run lint         # ESLint
npm run format       # Prettier
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for project structure and PR guidelines.

## SDKs

| Platform | Repository |
|----------|-----------|
| iOS | [grovs-io/grovs-ios](https://github.com/grovs-io/grovs-ios) |
| Android | [grovs-io/grovs-android](https://github.com/grovs-io/grovs-android) |
| React Native | [grovs-io/grovs-react-native](https://github.com/grovs-io/grovs-react-native) |
| Flutter | [grovs-io/grovs-flutter](https://github.com/grovs-io/grovs-flutter) |

## License

[MIT](LICENSE)
