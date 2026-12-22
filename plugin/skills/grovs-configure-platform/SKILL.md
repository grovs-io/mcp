---
name: grovs-configure-platform
description: Configure iOS and Android platform settings — bundle IDs, Team IDs, package names, SHA-256 fingerprints, and redirect rules for Universal Links and App Links. Use when the user wants to set up Universal Links, App Links, change redirects, or update SDK configuration.
---

# Grovs: Configure Platform Settings

## Two tools, two different IDs

| Tool | ID type | Purpose |
|------|---------|---------|
| `configure_sdk` | **instance_id** (string) | Platform identity: bundle IDs, team IDs, package names, fingerprints |
| `configure_redirects` | **project_id** (string) | Where users without the app land: store toggles, fallback URLs, preview pages |

**These are different strings. Both come from `get_status`. Passing the wrong one is the #1 mistake.**

## Always show current state first

Call `get_project_settings` (project_id, plus instance_id for the apps section) and show the user what's currently configured before making changes. Prevents accidental overwrites.

## Redirect fields take full URLs

`ios_fallback_url`, `android_fallback_url` and `desktop_fallback_url` take full URLs like `"https://example.com/get-app"`. To send people to the stores, set `ios_open_app_store` / `android_open_app_store` to true instead of passing a store URL.

## Platform requirements

**iOS Universal Links** require both:
- `ios_bundle_id` (e.g., `com.company.app`)
- `ios_team_id` (the Apple Developer Team ID, also called the app ID prefix)

Missing either → deep links won't open the app on iOS. Use `ios_tablet_enabled` to also open the app on iPad.

**Android App Links** require both:
- `android_package_name` (e.g., `com.company.app`)
- `android_sha256_fingerprints` (array of strings from `keytool -list -v` or Play Console)

Missing either → deep links won't open the app on Android.

## Desktop and the dashboard

Desktop is set with `desktop_fallback_url` (where desktop visitors go), plus optional `desktop_mac_uri` and `desktop_windows_uri` to open a desktop app. Setting any field of a platform turns it on unless you pass `<platform>_enabled: false`.

Web apps and push notification certificates are not set by these tools. Configure them in the Grovs dashboard.

## Partial updates, with one catch

`configure_sdk`: only send fields the user wants to change. Omitted fields stay unchanged.

`configure_redirects`: platforms you leave out stay unchanged, but within a platform you set, any field you omit is cleared. Read the current settings first and resend that platform's other fields.

## Example

User: "Add Android support, package is com.foodies.android, here's the fingerprint: AB:CD:EF:..."

```
configure_sdk(
  instance_id: "x7k2",
  android_package_name: "com.foodies.android",
  android_sha256_fingerprints: ["AB:CD:EF:..."]
)
```

Don't resend the iOS fields — they stay as-is.

## More settings (need "Allow changes")

- `update_project_settings`: default social preview title, subtitle, image URL, and the Google tracking ID.
- `add_custom_domain`: returns DNS records a person must add at their DNS provider. On Grovs Cloud the domain activates on its own once DNS is in place (check with `get_project_settings`, section custom_domains). On self-hosted servers call `verify_custom_domain` after.
- `save_smart_banner` and `smart_banner_action`: website banners that invite visitors to the app. List them with `list_smart_banners`. Setting a banner's status to live, or editing (including pausing) one that is already live, needs `confirm: true` after the user approves.
- Removing a platform's app config, a custom domain or a smart banner goes through `delete_item` with `confirm: true`, only after the user approves.

## If something fails

- Error on `configure_sdk` → most likely you passed a project_id instead of instance_id
- Error on `configure_redirects` → check you passed a valid URL (not a bare domain like `"example.com"`, must be `"https://example.com"`)
- Per-link redirect overrides → that's `custom_redirects` on `create_link`/`update_link`, not these tools

## All tool responses are pre-formatted

Every Grovs tool returns human-readable formatted text. Don't reformat — just present and add context.
