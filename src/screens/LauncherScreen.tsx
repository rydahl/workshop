import { CheckIcon, DownloadIcon, LockIcon, PackageIcon, PencilIcon } from "@primer/octicons-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { findLocalApp, matchApps } from "../lib/appMatch";
import { appIcon, canManageApps, launchApp, useAppLinks, useInstalledApps, type InstalledApp } from "../lib/apps";
import { backend, type LocalApp } from "../lib/backend";
import { useDownload } from "../lib/downloads";
import { arrange, moveTo, useLauncherOrder } from "../lib/launcher";
import { to } from "../lib/nav";
import { currentPlatform, pickBuild, PLATFORM_NAMES, type Platform } from "../lib/platform";
import { useIsGuest } from "../lib/session";
import { toast } from "../lib/toast";
import { appQueries, type AppRepo } from "../queries/apps";
import { releaseQueries } from "../queries/releases";
import { Screen } from "../components/Screen";
import { EmptyState, ErrorView, Spinner } from "../components/ui";

interface Tile {
  key: string;
  repo: AppRepo;
  label: string;
  /** The app on this phone (Android). */
  phoneApp: InstalledApp | undefined;
  /** The app on this computer (desktop). */
  localApp: LocalApp | undefined;
  /** The release with this device's build; undefined when there's none (yet). */
  tag: string | undefined;
}

/** How long a press lasts before the home screen can be rearranged. */
const LONG_PRESS = 500;
/** A finger moving further than this is scrolling, not pressing. */
const SLOP = 10;

/**
 * Home: every app built from the user's repositories, as a launcher. Tapping an
 * app opens it, or installs it when this device has a build but not the app.
 * Apps not built for this device are greyed out. A long press (or Edit)
 * lets the apps be dragged into place.
 */
export function LauncherScreen() {
  const guest = useIsGuest();
  const platform = currentPlatform();
  const repos = useQuery({ ...appQueries.repos(), enabled: !guest });
  const local = useQuery({ ...appQueries.local(), enabled: !guest && platform !== "android" });
  const installed = useInstalledApps();
  const links = useAppLinks();
  const [order, saveOrder] = useLauncherOrder();
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);

  const tiles = useMemo(() => {
    const list = repos.data ?? [];
    const phoneApps = new Map<string, InstalledApp>();
    for (const match of matchApps(installed, links, list)) phoneApps.set(repoKey(match.owner, match.repo), match.app);
    const localApps = local.data ?? [];
    const all = list.map((repo): Tile => {
      const key = repoKey(repo.owner, repo.name);
      const phoneApp = phoneApps.get(key);
      const localApp = platform === "android" ? undefined : findLocalApp(localApps, repo);
      return {
        key,
        repo,
        label: phoneApp?.label ?? localApp?.name ?? repo.productNames[0] ?? repo.name,
        phoneApp,
        localApp,
        tag: platform === null ? undefined : repo.builds[platform],
      };
    });
    all.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
    return arrange(all, order, (tile) => tile.key);
  }, [repos.data, local.data, installed, links, platform, order]);

  const move = (moved: string, target: string) => {
    if (moved === target) return;
    saveOrder(moveTo(tiles.map((tile) => tile.key), moved, target));
  };

  // Leaving the screen, or Escape, ends rearranging.
  useEffect(() => {
    if (!editing) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setEditing(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  const dragTo = (event: PointerEvent) => {
    if (dragging === null) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-app]")?.dataset.app;
    if (target !== undefined) move(dragging, target);
  };

  const device = platform === null ? "this device" : PLATFORM_NAMES[platform];

  return (
    <Screen
      title="Apps"
      onRefresh={guest ? undefined : () => Promise.all([repos.refetch(), local.refetch()])}
      actions={
        guest || tiles.length === 0 ? null : editing ? (
          <button className="btn btn-sm btn-primary" onClick={() => setEditing(false)}>
            <CheckIcon size={16} /> Done
          </button>
        ) : (
          <>
            {canManageApps() && (
              <Link {...to.installedApps()} className="icon-btn" aria-label="Installed apps and updates">
                <DownloadIcon size={20} />
              </Link>
            )}
            <button className="icon-btn" aria-label="Arrange apps" onClick={() => setEditing(true)}>
              <PencilIcon size={18} />
            </button>
          </>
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
        <div
          className={`launcher${editing ? " editing" : ""}`}
          role="group"
          aria-label={editing ? "Apps, being arranged" : "Apps"}
          onPointerMove={dragTo}
          onPointerUp={() => setDragging(null)}
          onPointerCancel={() => setDragging(null)}
          onClick={(event) => {
            // Tapping between the apps ends rearranging, as on a phone.
            if (editing && event.target === event.currentTarget) setEditing(false);
          }}
        >
          {tiles.map((tile, index) => (
            <TileView
              key={tile.key}
              tile={tile}
              platform={platform}
              device={device}
              editing={editing}
              dragging={dragging === tile.key}
              onArrange={(dragNow) => {
                setEditing(true);
                setDragging(dragNow ? tile.key : null);
              }}
              onStep={(step) => {
                const target = tiles[index + step];
                if (target !== undefined) move(tile.key, target.key);
              }}
            />
          ))}
        </div>
      )}
    </Screen>
  );
}

const repoKey = (owner: string, name: string) => `${owner}/${name}`.toLowerCase();

interface TileProps {
  tile: Tile;
  platform: Platform | null;
  device: string;
  editing: boolean;
  dragging: boolean;
  /** Rearranging starts; `dragNow` when this press goes on to drag the app. */
  onArrange: (dragNow: boolean) => void;
  /** Moves the app by `step` places (keyboard). */
  onStep: (step: number) => void;
}

/** One app, by what tapping it does: open it, install it, or say it isn't built for this device. */
function TileView(props: TileProps) {
  const { tile, platform, device } = props;
  if (tile.phoneApp !== undefined) {
    const app = tile.phoneApp;
    return (
      <TileButton {...props} label={`Open ${tile.label}`} onActivate={() => {
        if (!launchApp(app.packageName)) toast.show(`Couldn't open ${tile.label}.`, "error");
      }} />
    );
  }
  if (tile.localApp !== undefined) {
    const app = tile.localApp;
    return (
      <TileButton {...props} label={`Open ${tile.label}`} onActivate={() => {
        backend.launchLocalApp(app.path).catch(() => toast.show(`Couldn't open ${tile.label}.`, "error"));
      }} />
    );
  }
  if (tile.tag !== undefined && platform !== null) return <InstallableTile {...props} tag={tile.tag} platform={platform} />;
  return (
    <TileButton
      {...props}
      unavailable
      label={`${tile.label}, not built for ${device}`}
      onActivate={() => toast.show(`${tile.label} isn't built for ${device} yet.`)}
    />
  );
}

/** An app with a build for this device that isn't installed: tapping downloads it (and on Android, installs it). */
function InstallableTile(props: TileProps & { tag: string; platform: Platform }) {
  const { tile, tag, platform } = props;
  const release = useQuery(releaseQueries.one(tile.repo.owner, tile.repo.name, { tag }));
  const asset = release.data === undefined ? undefined : pickBuild(release.data.assets, platform, tile.repo.name);
  if (asset === undefined) {
    return (
      <TileButton
        {...props}
        badge
        label={`Install ${tile.label}`}
        onActivate={() => toast.show(release.isPending ? `Looking for ${tile.label}'s download…` : `Couldn't find ${tile.label}'s download.`)}
      />
    );
  }
  return <DownloadingTile {...props} asset={asset} />;
}

function DownloadingTile(props: TileProps & { asset: { id: number; name: string; content_type: string; browser_download_url: string } }) {
  const { tile, asset } = props;
  const download = useDownload(
    { kind: "asset", owner: tile.repo.owner, repo: tile.repo.name, assetId: asset.id, browserUrl: asset.browser_download_url },
    { name: asset.name, contentType: asset.content_type },
  );
  // One tap installs: download, then open the installer as soon as the file is there.
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (!wanted || !download.complete || download.busy) return;
    setWanted(false);
    download.open();
  }, [wanted, download]);
  return (
    <TileButton
      {...props}
      badge={!download.busy}
      busy={download.busy}
      status={download.message}
      label={`Install ${tile.label}`}
      onActivate={() => {
        if (download.busy) return;
        if (download.complete) return download.open();
        setWanted(true);
        download.start();
      }}
    />
  );
}

interface TileButtonProps extends TileProps {
  label: string;
  onActivate: () => void;
  unavailable?: boolean;
  /** Not installed yet: a download mark on the icon. */
  badge?: boolean;
  busy?: boolean;
  status?: string | null;
}

function TileButton({ tile, editing, dragging, onArrange, onStep, label, onActivate, unavailable = false, badge = false, busy = false, status = null }: TileButtonProps) {
  const press = useRef<{ x: number; y: number; timer: number; id: number } | null>(null);
  // A press that started rearranging isn't also a tap.
  const swallowClick = useRef(false);

  const cancelPress = () => {
    if (press.current !== null) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancelPress, []);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const target = event.currentTarget;
    if (editing) {
      target.setPointerCapture(event.pointerId);
      onArrange(true);
      return;
    }
    const pointerId = event.pointerId;
    const timer = window.setTimeout(() => {
      press.current = null;
      swallowClick.current = true;
      if ("vibrate" in navigator) navigator.vibrate(15);
      if (target.isConnected) target.setPointerCapture(pointerId);
      onArrange(true);
    }, LONG_PRESS);
    press.current = { x: event.clientX, y: event.clientY, timer, id: pointerId };
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const start = press.current;
    if (start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP) cancelPress();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!editing) return;
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    onStep(step);
  };

  const classes = ["launcher-tile", unavailable ? "unavailable" : "", dragging ? "dragging" : ""].filter((name) => name !== "").join(" ");
  return (
    <button
      className={classes}
      data-app={tile.key}
      aria-label={editing ? `${tile.label}: use the arrow keys or drag to move` : label}
      title={status ?? `${tile.repo.owner}/${tile.repo.name}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onPointerLeave={cancelPress}
      onContextMenu={(event) => {
        // A long press on a phone, or a right click: rearrange instead of the browser's menu.
        event.preventDefault();
        cancelPress();
        if (!editing) onArrange(false);
      }}
      onKeyDown={onKeyDown}
      onClick={() => {
        if (swallowClick.current) {
          swallowClick.current = false;
          return;
        }
        if (!editing) onActivate();
      }}
    >
      <span className="launcher-icon-wrap">
        <AppTileIcon tile={tile} />
        {busy && (
          <span className="launcher-busy" aria-hidden>
            <Spinner small />
          </span>
        )}
        {badge && !busy && (
          <span className="launcher-badge" aria-hidden>
            <DownloadIcon size={12} />
          </span>
        )}
      </span>
      <span className="launcher-label">{tile.label}</span>
    </button>
  );
}

/** Colors for apps without an icon, picked by repository so each keeps its color. */
const TILE_COLORS = ["#1f6feb", "#8250df", "#bf3989", "#cf222e", "#bc4c00", "#9a6700", "#1a7f37", "#0969da", "#6639ba", "#116329"];

function hash(text: string): number {
  let value = 0;
  for (let i = 0; i < text.length; i++) value = (value * 31 + text.charCodeAt(i)) % 1_000_003;
  return value;
}

/** The phone's own icon for an installed app, else the icon in the repository, else the app's initial. */
function AppTileIcon({ tile }: { tile: Tile }) {
  const phoneIcon = tile.phoneApp === undefined ? "" : appIcon(tile.phoneApp.packageName);
  const repoIcon = useQuery({
    ...appQueries.icon(tile.repo.owner, tile.repo.name, tile.repo.icon ?? { oid: "", path: "" }),
    enabled: phoneIcon === "" && tile.repo.icon !== undefined,
  });
  const src = phoneIcon !== "" ? phoneIcon : (repoIcon.data ?? "");
  let content: ReactNode;
  if (src !== "") content = <img src={src} alt="" width={56} height={56} draggable={false} />;
  else {
    const initial = /[\p{L}\p{N}]/u.exec(tile.label)?.[0]?.toUpperCase() ?? "?";
    return (
      <span className="launcher-icon launcher-monogram" style={{ background: TILE_COLORS[hash(tile.key) % TILE_COLORS.length] }} aria-hidden>
        {initial}
      </span>
    );
  }
  return (
    <span className="launcher-icon" aria-hidden>
      {content}
    </span>
  );
}
