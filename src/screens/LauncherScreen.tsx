import { DownloadIcon, LockIcon, PackageIcon } from "@primer/octicons-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { matchApps } from "../lib/appMatch";
import { appIcon, canManageApps, launchApp, useAppLinks, useInstalledApps, type InstalledApp } from "../lib/apps";
import { to } from "../lib/nav";
import { currentPlatform, PLATFORM_NAMES, type Platform } from "../lib/platform";
import { useIsGuest } from "../lib/session";
import { toast } from "../lib/toast";
import { appQueries, type AppRepo } from "../queries/apps";
import { Screen } from "../components/Screen";
import { EmptyState, ErrorView } from "../components/ui";

interface Tile {
  repo: AppRepo;
  /** The release with this device's build; undefined when there's none (yet). */
  tag: string | undefined;
  /** The app as installed on this phone, when it is. */
  app: InstalledApp | undefined;
}

/**
 * Home: every app built from the user's repositories, as a launcher. Apps with
 * a build for this device come first; the rest are greyed out below them.
 */
export function LauncherScreen() {
  const guest = useIsGuest();
  const platform = currentPlatform();
  const repos = useQuery({ ...appQueries.repos(), enabled: !guest });
  const installed = useInstalledApps();
  const links = useAppLinks();

  const tiles = useMemo(() => {
    const list = repos.data ?? [];
    const apps = new Map<string, InstalledApp>();
    for (const match of matchApps(installed, links, list)) apps.set(repoKey(match.owner, match.repo), match.app);
    return list
      .map((repo): Tile => ({ repo, tag: platform === null ? undefined : repo.builds[platform], app: apps.get(repoKey(repo.owner, repo.name)) }))
      .sort((a, b) => tileLabel(a).localeCompare(tileLabel(b), undefined, { sensitivity: "base" }));
  }, [repos.data, installed, links, platform]);

  const ready = tiles.filter((tile) => tile.tag !== undefined || tile.app !== undefined);
  const elsewhere = tiles.filter((tile) => tile.tag === undefined && tile.app === undefined);
  const device = platform === null ? "this device" : PLATFORM_NAMES[platform];

  return (
    <Screen
      title="Apps"
      onRefresh={guest ? undefined : () => repos.refetch()}
      actions={
        canManageApps() &&
        !guest && (
          <Link {...to.installedApps()} className="icon-btn" aria-label="Installed apps and updates">
            <DownloadIcon size={20} />
          </Link>
        )
      }
    >
      {guest ? (
        <EmptyState icon={<LockIcon size={32} />} title="Sign in to see your apps">
          Apps are found in the releases of the repositories your account can see.
        </EmptyState>
      ) : tiles.length === 0 && repos.isPending ? (
        <div className="launcher" aria-hidden>
          {Array.from({ length: 8 }, (_, i) => (
            <div className="launcher-tile" key={i}>
              <span className="launcher-icon skeleton" />
              <span className="skeleton" style={{ width: 48, height: 10 }} />
            </div>
          ))}
        </div>
      ) : tiles.length === 0 && repos.isError ? (
        <ErrorView error={repos.error} onRetry={() => void repos.refetch()} />
      ) : tiles.length === 0 ? (
        <EmptyState icon={<PackageIcon size={32} />} title="Nothing built yet">
          An app shows up here when one of your repositories publishes a build in a release: an APK, a disk image, an installer or an AppImage.
        </EmptyState>
      ) : (
        <>
          {ready.length > 0 && (
            <div className="launcher" role="group" aria-label={`Apps for ${device}`}>
              {ready.map((tile) => (
                <LauncherTile key={repoKey(tile.repo.owner, tile.repo.name)} tile={tile} platform={platform} />
              ))}
            </div>
          )}
          {elsewhere.length > 0 && (
            <>
              <div className="group-header">Not built for {device} · {elsewhere.length}</div>
              <div className="launcher" role="group" aria-label={`Not built for ${device}`}>
                {elsewhere.map((tile) => (
                  <LauncherTile key={repoKey(tile.repo.owner, tile.repo.name)} tile={tile} platform={platform} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </Screen>
  );
}

const repoKey = (owner: string, name: string) => `${owner}/${name}`.toLowerCase();

function tileLabel(tile: Tile): string {
  return tile.app?.label ?? tile.repo.name;
}

/** One app: opens it when it's installed, its release when this device has a build, and its repository otherwise. */
function LauncherTile({ tile, platform }: { tile: Tile; platform: Platform | null }) {
  const { repo, tag, app } = tile;
  const label = tileLabel(tile);
  const icon = <AppTileIcon name={label} seed={repoKey(repo.owner, repo.name)} packageName={app?.packageName} />;
  const text = <span className="launcher-label">{label}</span>;
  const title = `${repo.owner}/${repo.name}`;

  if (app !== undefined) {
    return (
      <button
        className="launcher-tile"
        title={title}
        aria-label={`Open ${label}`}
        onClick={() => {
          if (!launchApp(app.packageName)) toast.show(`Couldn't open ${label}.`, "error");
        }}
      >
        {icon}
        {text}
      </button>
    );
  }
  if (tag !== undefined) {
    return (
      <Link {...to.release(repo.owner, repo.name, tag)} className="launcher-tile" title={title} preload="viewport">
        {icon}
        {text}
      </Link>
    );
  }
  const builtFor = Object.keys(repo.builds).flatMap((key) => {
    const found = PLATFORMS.find((value) => value === key);
    return found === undefined ? [] : [PLATFORM_NAMES[found]];
  });
  return (
    <Link
      {...to.repo(repo.owner, repo.name)}
      className="launcher-tile unavailable"
     
      title={`${title} · built for ${builtFor.join(", ")}`}
      aria-label={`${label}, not built for ${platform === null ? "this device" : PLATFORM_NAMES[platform]}`}
    >
      {icon}
      {text}
    </Link>
  );
}

const PLATFORMS: readonly Platform[] = ["android", "ios", "macos", "windows", "linux"];

/** Colors for apps without an icon of their own, picked by repository so each keeps its color. */
const TILE_COLORS = ["#1f6feb", "#8250df", "#bf3989", "#cf222e", "#bc4c00", "#9a6700", "#1a7f37", "#0969da", "#6639ba", "#116329"];

function hash(text: string): number {
  let value = 0;
  for (let i = 0; i < text.length; i++) value = (value * 31 + text.charCodeAt(i)) % 1_000_003;
  return value;
}

/** The installed app's own icon, or a tile with the app's initial. */
function AppTileIcon({ name, seed, packageName }: { name: string; seed: string; packageName: string | undefined }) {
  const src = packageName === undefined ? "" : appIcon(packageName);
  if (src !== "") {
    return (
      <span className="launcher-icon" aria-hidden>
        <img src={src} alt="" width={56} height={56} />
      </span>
    );
  }
  const initial = /[A-Za-z0-9]/.exec(name)?.[0]?.toUpperCase() ?? "?";
  return (
    <span className="launcher-icon launcher-monogram" style={{ background: TILE_COLORS[hash(seed) % TILE_COLORS.length] }} aria-hidden>
      {initial}
    </span>
  );
}
