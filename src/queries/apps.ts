import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { graphql, rest } from "../lib/api";
import { backend } from "../lib/backend";
import { appReleaseTag, packageIdsFromFiles, productNamesFromFiles } from "../lib/appMatch";
import { platformBuilds, type Platform } from "../lib/platform";
import { APP_ICON_FILES, APP_IDS, APP_IDS_BATCH, APP_REPOS } from "../lib/queries";
import type { AppReposResult } from "../lib/types";
import { keys } from "./keys";

/** A repository that publishes executables: the release each platform's build is on, and the package names its build files declare. */
export interface AppRepo {
  owner: string;
  name: string;
  /** The release with its APK, when it has one. */
  tag: string | undefined;
  builds: Partial<Record<Platform, string>>;
  packageIds: string[];
  productNames: string[];
  /** The app's icon in the repository (a blob on its default branch). */
  icon: AppIconFile | undefined;
}

export interface AppIconFile {
  oid: string;
  path: string;
}

/** Icons bigger than this are left for the initial: they'd weigh down the cache. */
const MAX_ICON_BYTES = 100_000;

/** Enough for anyone's repositories; more pages than this stop the search. */
const MAX_PAGES = 10;

async function appRepos(): Promise<AppRepo[]> {
  const candidates: { id: string; owner: string; name: string; tag: string | undefined; builds: Partial<Record<Platform, string>> }[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data: AppReposResult = await graphql(APP_REPOS, { after });
    const { repositories } = data.viewer;
    for (const repo of repositories.nodes) {
      const tag = appReleaseTag(repo.latestRelease, repo.releases.nodes);
      const builds = platformBuilds(repo.latestRelease, repo.releases.nodes);
      if (tag !== undefined || Object.keys(builds).length > 0) candidates.push({ id: repo.id, owner: repo.owner.login, name: repo.name, tag, builds });
    }
    if (!repositories.pageInfo.hasNextPage || repositories.pageInfo.endCursor === null) break;
    after = repositories.pageInfo.endCursor;
  }

  const found = new Map<string, { packageIds: string[]; productNames: string[]; icon: AppIconFile | undefined }>();
  for (let start = 0; start < candidates.length; start += APP_IDS_BATCH) {
    const batch = candidates.slice(start, start + APP_IDS_BATCH);
    const data = await graphql(APP_IDS, { ids: batch.map((repo) => repo.id) });
    for (const node of data.nodes) {
      if (node?.__typename !== "Repository" || !("id" in node)) continue;
      const files = [node.f0, node.f1, node.f2, node.f3, node.f4, node.f5, node.f6, node.f7, node.f8, node.f9];
      const texts = files.flatMap((file) => (file?.text !== undefined && file.text !== null ? [file.text] : []));
      const icons = [node.i0, node.i1, node.i2, node.i3, node.i4, node.i5, node.i6, node.i7, node.i8, node.i9, node.i10, node.i11];
      let icon: AppIconFile | undefined;
      for (const [index, file] of icons.entries()) {
        const path = APP_ICON_FILES[index];
        if (file?.oid === undefined || file.byteSize === undefined || file.byteSize > MAX_ICON_BYTES || path === undefined) continue;
        icon = { oid: file.oid, path };
        break;
      }
      found.set(node.id, { packageIds: packageIdsFromFiles(texts), productNames: productNamesFromFiles(texts), icon });
    }
  }
  return candidates.map((repo) => {
    const files = found.get(repo.id);
    return {
      owner: repo.owner,
      name: repo.name,
      tag: repo.tag,
      builds: repo.builds,
      packageIds: files?.packageIds ?? [],
      productNames: files?.productNames ?? [],
      icon: files?.icon,
    };
  });
}

/** A git blob as GitHub's REST API returns it. */
export const RestBlob = z.object({ content: z.string(), encoding: z.string() });

const ICON_TYPES: Record<string, string> = { png: "image/png", svg: "image/svg+xml", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

async function iconUrl(owner: string, repo: string, icon: AppIconFile): Promise<string> {
  const blob = await rest(RestBlob, `/repos/${owner}/${repo}/git/blobs/${icon.oid}`);
  const type = ICON_TYPES[icon.path.split(".").pop()?.toLowerCase() ?? ""];
  if (blob.encoding !== "base64" || type === undefined) return "";
  return `data:${type};base64,${blob.content.replace(/\s+/g, "")}`;
}

export const appQueries = {
  /** The viewer's repositories that publish an app for any platform. */
  repos: () =>
    queryOptions({
      queryKey: keys.viewer.apps(),
      queryFn: appRepos,
      // New apps and new build files are rare; updates themselves come from each release.
      staleTime: 30 * 60_000,
    }),
  /** An app's icon from its repository, as a data URL ("" when it can't be shown). */
  icon: (owner: string, repo: string, icon: AppIconFile) =>
    queryOptions({
      queryKey: keys.appIcon(owner, repo, icon.oid),
      queryFn: () => iconUrl(owner, repo, icon),
      // A blob's content never changes; a new icon is a new blob.
      staleTime: Number.POSITIVE_INFINITY,
      gcTime: 7 * 24 * 60 * 60_000,
    }),
  /** The apps installed on this computer (desktop only). */
  local: () =>
    queryOptions({
      queryKey: keys.device.localApps(),
      queryFn: () => backend.localApps(),
      // Installs happen outside the app: look again whenever it comes back to the front.
      staleTime: 0,
      refetchOnWindowFocus: "always",
      meta: { persist: false },
    }),
};
