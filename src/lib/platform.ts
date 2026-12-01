// Which kind of device this is, and which release assets are executables for
// which kind of device. Pure apart from `currentPlatform`, which reads the browser.
import { canManageApps } from "./apps";

export type Platform = "android" | "ios" | "macos" | "windows" | "linux";

export const PLATFORM_NAMES: Record<Platform, string> = {
  android: "Android",
  ios: "iOS",
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
};

/** The platform a browser's user agent and `navigator.platform` describe; null when neither says. */
export function platformOf(userAgent: string, platform: string): Platform | null {
  if (/Android/i.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  if (/Mac/.test(platform) || /Macintosh|Mac OS X/.test(userAgent)) return "macos";
  if (/Win/.test(platform) || /Windows/.test(userAgent)) return "windows";
  if (/Linux|X11|CrOS/.test(platform) || /Linux|X11|CrOS/.test(userAgent)) return "linux";
  return null;
}

/** The platform this app runs on. The Android app's bridge settles it even when the user agent doesn't. */
export function currentPlatform(): Platform | null {
  if (canManageApps()) return "android";
  return platformOf(navigator.userAgent, navigator.platform);
}

const BY_EXTENSION: [RegExp, Platform][] = [
  [/\.apk$/, "android"],
  [/\.ipa$/, "ios"],
  [/\.(dmg|pkg)$|\.app\.(tar\.gz|zip)$/, "macos"],
  [/\.(exe|msi|msix|appx)$/, "windows"],
  [/\.(appimage|deb|rpm|flatpak|snap)$/, "linux"],
];

const ARCHIVE = /\.(zip|tar\.gz|tgz|tar\.xz|tar\.bz2)$/;

/** Words in archive names that say which platform they're for. */
const BY_WORD: [ReadonlySet<string>, Platform][] = [
  [new Set(["darwin", "macos", "mac", "osx", "apple"]), "macos"],
  [new Set(["windows", "win", "win32", "win64"]), "windows"],
  [new Set(["linux"]), "linux"],
  [new Set(["android"]), "android"],
];

/** The platform a release asset runs on, when it's an executable or an archive named for one; otherwise undefined. */
export function assetPlatform(name: string): Platform | undefined {
  const lower = name.toLowerCase();
  for (const [pattern, platform] of BY_EXTENSION) if (pattern.test(lower)) return platform;
  if (!ARCHIVE.test(lower)) return undefined;
  const words = lower.split(/[^a-z0-9]+/);
  for (const [names, platform] of BY_WORD) if (words.some((word) => names.has(word))) return platform;
  return undefined;
}

interface ReleaseFiles {
  tagName: string;
  isDraft?: boolean;
  releaseAssets: { nodes: readonly { name: string }[] };
}

/**
 * The release to get each platform's build from: GitHub's latest release when it has one,
 * otherwise the newest release that has one, prereleases included. Never a draft.
 */
export function platformBuilds(latest: ReleaseFiles | null, newest: readonly ReleaseFiles[]): Partial<Record<Platform, string>> {
  const builds: Partial<Record<Platform, string>> = {};
  for (const release of [...(latest === null ? [] : [latest]), ...newest]) {
    if (release.isDraft === true) continue;
    for (const asset of release.releaseAssets.nodes) {
      const platform = assetPlatform(asset.name);
      if (platform !== undefined && builds[platform] === undefined) builds[platform] = release.tagName;
    }
  }
  return builds;
}

/** What each platform's installers are best taken as, most preferred first. */
const PREFERRED: Record<Platform, RegExp[]> = {
  android: [/universal/, /^(?!.*debug)/],
  ios: [/./],
  // Most Macs today have Apple silicon; universal builds run on either.
  macos: [/universal/, /arm64|aarch64/, /\.dmg$/],
  windows: [/setup\.exe$|\.msi$/, /x64|x86_64|amd64/],
  linux: [/\.deb$/, /\.appimage$/, /\.rpm$/],
};

/** The build to install on `platform` from a release's assets, if it has one. */
export function pickBuild<A extends { name: string }>(assets: readonly A[], platform: Platform, repo: string): A | undefined {
  const builds = assets.filter((asset) => assetPlatform(asset.name) === platform);
  const name = repo.toLowerCase();
  const score = (asset: A) => {
    const lower = asset.name.toLowerCase();
    let value = lower.includes(name) ? 1 : 0;
    for (const [index, pattern] of PREFERRED[platform].entries()) if (pattern.test(lower)) value += 2 ** (PREFERRED[platform].length - index + 1);
    return value;
  };
  let best: A | undefined;
  for (const build of builds) if (best === undefined || score(build) > score(best)) best = build;
  return best;
}
