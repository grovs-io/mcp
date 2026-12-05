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
