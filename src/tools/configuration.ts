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
