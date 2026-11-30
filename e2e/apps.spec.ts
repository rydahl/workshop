import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";
import { activeScreen, open, screenTitle, trackErrors } from "./helpers";

const DAY = 24 * 60 * 60_000;

/** What the fake phone has installed, kept in sessionStorage so the test can change it. */
function installedApps(now: number) {
  return [
    // Installed before Rocket 2.0 was uploaded (two days ago): an update.
    { packageName: "dev.acme.rocket", label: "Rocket", versionName: "1.4.2", versionCode: 1004002, lastUpdated: now - 3 * DAY },
    // Installed after notes.apk was last replaced (two hours ago): up to date.
    { packageName: "dev.octocat.notes", label: "Notes", versionName: "0.3.0", versionCode: 3000214, lastUpdated: now - 60 * 60_000 },
    // From no repository the viewer has.
    { packageName: "com.example.bank", label: "Bank", versionName: "9.1", versionCode: 91, lastUpdated: now - DAY },
  ];
}

/** Stands in for the phone: the installed apps and PackageInstaller (Apps.kt), and the download manager (Downloads.kt). */
async function fakePhone(page: Page) {
  await page.addInitScript((apps) => {
    const read = (key: string, fallback: string): unknown => {
      const text = sessionStorage.getItem(key);
      return JSON.parse(text === null || text === "" ? fallback : text);
    };
    const write = (key: string, value: unknown) => sessionStorage.setItem(key, JSON.stringify(value));
    const list = (key: string): unknown[] => {
      const value = read(key, "[]");
      return Array.isArray(value) ? value : [];
    };
    if (sessionStorage.getItem("fake-apps") === null) write("fake-apps", apps);
    Object.assign(window, {
      GhCommanderApps: {
        installed: () => sessionStorage.getItem("fake-apps") ?? "[]",
        icon: () => "",
        launch: (name: string) => {
          write("launched", [...list("launched"), name]);
          return true;
        },
        install: (id: string) => {
          write("installs", [...list("installs"), id]);
          write("install-status", { status: "waiting" });
          return JSON.stringify({ result: "started", id: "install-1" });
        },
        installStatus: () => sessionStorage.getItem("install-status") ?? JSON.stringify({ status: "missing" }),
      },
      GhCommanderDownloads: {
        download: () => false,
        enqueue: (_url: string, name: string) => {
          write("downloads", [...list("downloads"), name]);
          return "1";
        },
        status: () => sessionStorage.getItem("download-status") ?? JSON.stringify({ status: "running", downloadedBytes: 512, totalBytes: 1024 }),
        open: (id: string) => {
          write("opened", [...list("opened"), id]);
          return "opened";
        },
      },
    });
  }, installedApps(Date.now()));
}

const strings = z.array(z.string());
async function stored(page: Page, key: string): Promise<unknown> {
  const text = await page.evaluate((name) => sessionStorage.getItem(name), key);
  return JSON.parse(text === null || text === "" ? "null" : text);
}

test.describe("in a desktop browser on Linux", () => {
  test.use({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36" });

  // Spec: APP-10, APP-11, APP-12
  test("Apps is home: a launcher with this device's builds first and the rest greyed out", async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, "/");
    await expect(page).toHaveURL(/#\/apps$/);
    await expect(screenTitle(page)).toHaveText("Apps");
    const navigation = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
    await expect(navigation.getByRole("button")).toHaveText(["Apps", "Repos", "Orgs", "You", "Settings"]);

    // The browser runs on Linux here: only acme/workbench has a build for it.
    const screen = activeScreen(page);
    const ready = screen.getByRole("group", { name: "Apps for Linux" });
    await expect(ready.locator(".launcher-label")).toHaveText(["workbench"]);
    await expect(screen.locator(".group-header")).toHaveText("Not built for Linux · 3");
    const elsewhere = screen.getByRole("group", { name: "Not built for Linux" });
    await expect(elsewhere.locator(".launcher-tile.unavailable .launcher-label")).toHaveText(["ledger", "notes", "rocket"]);
    await expect(screen).not.toContainText("website");
    await expect(screen).not.toContainText("dotfiles");
    // Installed apps and updates are an Android matter.
    await expect(screen.getByRole("link", { name: "Installed apps and updates" })).toHaveCount(0);

    // A greyed-out app opens its repository; an available one its release.
    await elsewhere.getByRole("link", { name: "ledger, not built for Linux" }).click();
    await expect(screenTitle(page)).toHaveText("ledger");
    await page.goBack();
    await ready.getByRole("link", { name: "workbench" }).click();
    await expect(screenTitle(page)).toHaveText("Rocket 2.0");
    expect(errors).toEqual([]);
  });
});

// Spec: APP-11, APP-12
test("on the phone, installed apps open from the launcher", async ({ page }) => {
  const errors = trackErrors(page);
  await fakePhone(page);
  await open(page, "/apps");
  const screen = activeScreen(page);
  await expect(screen.getByRole("group", { name: "Apps for Android" }).locator(".launcher-label")).toHaveText(["Notes", "Rocket"]);
  await expect(screen.getByRole("group", { name: "Not built for Android" }).locator(".launcher-label")).toHaveText(["ledger", "workbench"]);
  await screen.getByRole("button", { name: "Open Notes" }).click();
  expect(strings.parse(await stored(page, "launched"))).toEqual(["dev.octocat.notes"]);
  await screen.getByRole("link", { name: "Installed apps and updates" }).click();
  await expect(screenTitle(page)).toHaveText("Installed apps");
  expect(errors).toEqual([]);
});

// Spec: APP-1, APP-2, APP-3, APP-4, APP-7
test("installed apps from your repositories have a page of their own, with updates first", async ({ page }) => {
  const errors = trackErrors(page);
  await fakePhone(page);
  await open(page, "/apps/installed");
  await expect(screenTitle(page)).toHaveText("Installed apps");

  const screen = activeScreen(page);
  await expect(screen.locator(".group-header")).toHaveText(["Updates · 1", "Installed · 1"]);
  const rows = screen.locator(".download-row");
  await expect(rows.locator(".row-title")).toHaveText(["Rocket", "Notes"]);
  await expect(rows.nth(0).locator(".row-meta")).toHaveText(/^acme\/rocket·\s*1\.4\.2$/);
  await expect(rows.nth(0).getByRole("status")).toHaveText("New build · 2d");
  await expect(rows.nth(1).locator(".row-meta")).toHaveText(/^octocat\/notes·\s*0\.3\.0$/);
  await expect(screen).not.toContainText("Bank");

  // An app that's up to date opens.
  await screen.getByRole("button", { name: "Open Notes" }).click();
  expect(strings.parse(await stored(page, "launched"))).toEqual(["dev.octocat.notes"]);

  // The app opens its repository's latest release.
  await rows.nth(1).locator(".row").click();
  await expect(screenTitle(page)).toHaveText("Latest build");
  expect(errors).toEqual([]);
});

// Spec: APP-5, APP-6
test("one tap downloads the newest build and installs it once downloaded", async ({ page }) => {
  await fakePhone(page);
  await open(page, "/apps/installed");
  const screen = activeScreen(page);
  await screen.getByRole("button", { name: "Update Rocket" }).click();
  await expect.poll(async () => stored(page, "downloads")).toEqual(["rocket-v2.0.0.apk"]);
  await expect(screen.getByRole("status").first()).toContainText("Downloading");

  // The download finishes: installing starts by itself, through PackageInstaller rather than the file viewer.
  await page.evaluate(() => sessionStorage.setItem("download-status", JSON.stringify({ status: "successful", downloadedBytes: 1024, totalBytes: 1024 })));
  await expect.poll(async () => stored(page, "installs")).toEqual(["1"]);
  expect(await stored(page, "opened")).toBeNull();
  await expect(screen.getByRole("status").first()).toHaveText("Confirm the installation in Android's dialog.");

  // Android installs it: the app is up to date, and remembered as coming from acme/rocket.
  await page.evaluate((now) => {
    const apps: unknown = JSON.parse(sessionStorage.getItem("fake-apps") ?? "[]");
    if (!Array.isArray(apps)) return;
    const updated: unknown[] = apps.map((app: unknown) =>
      typeof app === "object" && app !== null && "packageName" in app && app.packageName === "dev.acme.rocket" ? { ...app, versionName: "2.0.0", versionCode: 2000000, lastUpdated: now } : app,
    );
    sessionStorage.setItem("fake-apps", JSON.stringify(updated));
    sessionStorage.setItem("install-status", JSON.stringify({ status: "installed", packageName: "dev.acme.rocket", versionName: "2.0.0", versionCode: 2000000 }));
  }, Date.now());
  await expect(screen.locator(".group-header")).toHaveText(["Installed · 2"]);
  await expect(page.getByText("Installed Rocket")).toBeVisible();
  const links = await page.evaluate(() => localStorage.getItem("ghc.apps.links"));
  expect(JSON.parse(links ?? "{}")).toEqual({
    "dev.acme.rocket": { owner: "acme", repo: "rocket", assetId: 11, assetName: "rocket-v2.0.0.apk", versionCode: 2000000 },
  });
});

// Spec: APP-1
test("without the Android app, the installed apps page says why", async ({ page }) => {
  await open(page, "/apps/installed");
  await expect(activeScreen(page)).toContainText("Apps live on your phone");
});

// Spec: APP-9
test("a build of an app on its way shows under it, and opens its run", async ({ page }) => {
  const errors = trackErrors(page);
  await fakePhone(page);
  await open(page, "/apps/installed");
  const screen = activeScreen(page);
  const builds = screen.locator(".app-build");
  // Notes' Android workflow is building on main (not the run on another branch); Rocket has nothing on its way.
  await expect(builds).toHaveCount(1);
  await expect(builds).toHaveText(/^Building · Android · 4m/);
  await expect(screen.locator(".app-entry").filter({ hasText: "Notes" }).locator(".app-build")).toHaveCount(1);
  await builds.click();
  await expect(screenTitle(page)).toHaveText("Sync notes offline");
  expect(errors).toEqual([]);
});
