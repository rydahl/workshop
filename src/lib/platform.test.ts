import { describe, expect, it } from "vitest";
import { assetPlatform, pickBuild, platformBuilds, platformOf } from "./platform";

const assets = (...names: string[]) => ({ nodes: names.map((name) => ({ name })) });

describe("assetPlatform", () => {
  it.each([
    ["app.apk", "android"],
    ["App.ipa", "ios"],
    ["workshop-macos-arm64.dmg", "macos"],
    ["Workshop.app.tar.gz", "macos"],
    ["tool-aarch64-apple-darwin.tar.gz", "macos"],
    ["workshop-windows-x64-setup.exe", "windows"],
    ["installer.msi", "windows"],
    ["tool-x86_64-pc-windows-msvc.zip", "windows"],
    ["workshop-linux-x86_64.AppImage", "linux"],
    ["workshop_amd64.deb", "linux"],
    ["tool-x86_64-unknown-linux-gnu.tar.gz", "linux"],
  ])("%s runs on %s", (name, platform) => {
    expect(assetPlatform(name)).toBe(platform);
  });

  it.each(["checksums.txt", "site.zip", "workshop.dmg.sig", "latest.json", "notes.tar.gz"])("%s runs nowhere", (name) => {
    expect(assetPlatform(name)).toBeUndefined();
  });
});

describe("platformOf", () => {
  it("reads the user agent", () => {
    expect(platformOf("Mozilla/5.0 (Linux; Android 14; Pixel 8)", "Linux armv8l")).toBe("android");
    expect(platformOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", "iPhone")).toBe("ios");
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)", "MacIntel")).toBe("macos");
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32")).toBe("windows");
    expect(platformOf("Mozilla/5.0 (X11; Linux x86_64)", "Linux x86_64")).toBe("linux");
    expect(platformOf("", "")).toBeNull();
  });
});

describe("platformBuilds", () => {
  it("takes each platform from the latest release, then the newest one with it, never a draft", () => {
    const latest = { tagName: "v2", releaseAssets: assets("app-v2.apk") };
    const newest = [
      { tagName: "next", isDraft: true, releaseAssets: assets("app.dmg") },
      { tagName: "v2", isDraft: false, releaseAssets: assets("app-v2.apk") },
      { tagName: "v1", isDraft: false, releaseAssets: assets("app-v1.apk", "app-v1.msi") },
    ];
    expect(platformBuilds(latest, newest)).toEqual({ android: "v2", windows: "v1" });
    expect(platformBuilds(null, [])).toEqual({});
  });
});

describe("pickBuild", () => {
  const files = (...names: string[]) => names.map((name) => ({ name }));
  it("picks the likeliest installer for the platform", () => {
    const assets = files("app-macos-x64.dmg", "app-macos-arm64.dmg", "app-windows-x64-setup.exe", "app_amd64.deb", "app.AppImage", "app.apk");
    expect(pickBuild(assets, "macos", "app")?.name).toBe("app-macos-arm64.dmg");
    expect(pickBuild(assets, "windows", "app")?.name).toBe("app-windows-x64-setup.exe");
    expect(pickBuild(assets, "linux", "app")?.name).toBe("app_amd64.deb");
    expect(pickBuild(assets, "android", "app")?.name).toBe("app.apk");
    expect(pickBuild(assets, "ios", "app")).toBeUndefined();
  });
});
