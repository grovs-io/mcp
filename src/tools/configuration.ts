import type { Obj } from "./utils.js";

function defined(o: Obj): Obj {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

function nonEmpty(blocks: Record<string, Obj>): Record<string, Obj> {
  return Object.fromEntries(Object.entries(blocks).filter(([, b]) => Object.keys(b).length > 0));
}

export interface SdkArgs {
  ios_enabled?: boolean;
  ios_bundle_id?: string;
  ios_team_id?: string;
  ios_tablet_enabled?: boolean;
  android_enabled?: boolean;
  android_package_name?: string;
  android_sha256_fingerprints?: string[];
  android_tablet_enabled?: boolean;
  desktop_enabled?: boolean;
  desktop_fallback_url?: string;
  desktop_generated_page?: boolean;
  desktop_mac_uri?: string;
  desktop_windows_uri?: string;
  desktop_mac_enabled?: boolean;
  desktop_windows_enabled?: boolean;
}

export function buildSdkPlatforms(a: SdkArgs): Record<string, Obj> {
  const platforms = nonEmpty({
    ios: defined({
      enabled: a.ios_enabled,
      bundle_id: a.ios_bundle_id,
      app_prefix: a.ios_team_id,
      tablet_enabled: a.ios_tablet_enabled,
    }),
    android: defined({
      enabled: a.android_enabled,
      identifier: a.android_package_name,
      sha256s: a.android_sha256_fingerprints,
      tablet_enabled: a.android_tablet_enabled,
    }),
    desktop: defined({
      enabled: a.desktop_enabled,
      fallback_url: a.desktop_fallback_url,
      generated_page: a.desktop_generated_page,
      mac_uri: a.desktop_mac_uri,
      windows_uri: a.desktop_windows_uri,
      mac_enabled: a.desktop_mac_enabled,
      windows_enabled: a.desktop_windows_enabled,
    }),
  });
  if (Object.keys(platforms).length === 0) {
    throw new Error("Give at least one iOS, Android or desktop setting.");
  }
  return platforms;
}

export interface RedirectArgs {
  default_fallback_url?: string;
  show_preview_ios?: boolean;
  show_preview_android?: boolean;
  copy_to_clipboard_ios?: boolean;
  copy_to_clipboard_android?: boolean;
  in_app_browser_page_ios?: boolean;
  in_app_browser_page_android?: boolean;
  ios_fallback_url?: string;
  ios_open_app_store?: boolean;
  ios_enabled?: boolean;
  android_fallback_url?: string;
  android_open_app_store?: boolean;
  android_enabled?: boolean;
  desktop_fallback_url?: string;
  desktop_enabled?: boolean;
  include_tablets?: boolean;
}

function platformBlock(
  variation: string,
  url?: string,
  appstore?: boolean,
  enabled?: boolean,
): Obj | undefined {
  if (url === undefined && appstore === undefined && enabled === undefined) return undefined;
  return defined({
    variation,
    fallback_url: url,
    appstore: appstore ?? false,
    enabled: enabled ?? true,
  });
}

export function buildRedirectRequests(a: RedirectArgs): Obj[] {
  if (
    (a.show_preview_ios !== undefined || a.show_preview_android !== undefined) &&
    !a.default_fallback_url
  ) {
    throw new Error(
      "show_preview_ios and show_preview_android only apply together with default_fallback_url. Pass default_fallback_url too.",
    );
  }
  const settings = defined({
    default_fallback: a.default_fallback_url,
    show_preview_ios: a.show_preview_ios,
    show_preview_android: a.show_preview_android,
    copy_to_clipboard_ios: a.copy_to_clipboard_ios,
    copy_to_clipboard_android: a.copy_to_clipboard_android,
    in_app_browser_page_ios: a.in_app_browser_page_ios,
    in_app_browser_page_android: a.in_app_browser_page_android,
  });
  const mobile = (variation: string) =>
    nonEmpty({
      ios: platformBlock(variation, a.ios_fallback_url, a.ios_open_app_store, a.ios_enabled) ?? {},
      android:
        platformBlock(
          variation,
          a.android_fallback_url,
          a.android_open_app_store,
          a.android_enabled,
        ) ?? {},
    });
  const phone = {
    ...mobile("phone"),
    ...nonEmpty({
      desktop: platformBlock("desktop", a.desktop_fallback_url, undefined, a.desktop_enabled) ?? {},
    }),
  };

  const first = { ...settings, ...(Object.keys(phone).length ? { platforms: phone } : {}) };
  if (Object.keys(first).length === 0) {
    throw new Error("Give at least one redirect setting.");
  }
  const tablet = mobile("tablet");
  return a.include_tablets !== false && Object.keys(tablet).length
    ? [first, { platforms: tablet }]
    : [first];
}
