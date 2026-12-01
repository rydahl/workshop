//! Apps installed on this computer, for the launcher: found where each desktop
//! platform keeps them, and opened the way that platform opens them. Only apps
//! found by a fresh look can be launched, so the web view can't run arbitrary
//! programs.

use serde::Serialize;

use crate::error::{Error, Result};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalApp {
    /// Where the app is: an `.app` bundle, a `.desktop` file, a Start Menu shortcut or an AppImage.
    pub path: String,
    pub name: String,
    /// The bundle identifier (macOS), when there is one.
    pub id: Option<String>,
}

/// The apps installed on this computer; none on phones (Android lists its own, see Apps.kt).
pub fn list() -> Vec<LocalApp> {
    platform::list()
}

/// Opens the installed app at `path`, which must be one `list` finds.
pub fn launch(path: &str) -> Result<()> {
    let app = list()
        .into_iter()
        .find(|app| app.path == path)
        .ok_or_else(|| Error::Invalid("That app isn't installed any more.".into()))?;
    platform::launch(&app)
}

/// Starts a program without waiting for it, and reaps it when it exits.
#[cfg(desktop)]
fn spawn(mut command: std::process::Command) -> Result<()> {
    let mut child = command.spawn()?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// The entries of a directory; none when it can't be read.
#[cfg(desktop)]
fn entries(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    std::fs::read_dir(dir)
        .map(|read| {
            read.filter_map(|entry| entry.ok().map(|entry| entry.path()))
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn home() -> Option<std::path::PathBuf> {
    std::env::var_os("HOME").map(std::path::PathBuf::from)
}

#[cfg(target_os = "macos")]
mod platform {
    use std::path::{Path, PathBuf};
    use std::process::Command;

    use super::{entries, home, spawn, LocalApp};
    use crate::error::Result;

    pub fn list() -> Vec<LocalApp> {
        let mut dirs = vec![
            PathBuf::from("/Applications"),
            PathBuf::from("/Applications/Utilities"),
        ];
        if let Some(home) = home() {
            dirs.push(home.join("Applications"));
        }
        dirs.iter()
            .flat_map(|dir| entries(dir))
            .filter(|path| path.extension().is_some_and(|ext| ext == "app"))
            .filter_map(|path| bundle(&path))
            .collect()
    }

    fn bundle(path: &Path) -> Option<LocalApp> {
        let info = plist::Value::from_file(path.join("Contents/Info.plist"))
            .ok()?
            .into_dictionary()?;
        let text = |key: &str| {
            info.get(key)
                .and_then(plist::Value::as_string)
                .filter(|value| !value.is_empty())
                .map(str::to_owned)
        };
        let stem = path
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned());
        let name = text("CFBundleDisplayName")
            .or_else(|| text("CFBundleName"))
            .or(stem)?;
        Some(LocalApp {
            path: path.to_string_lossy().into_owned(),
            name,
            id: text("CFBundleIdentifier"),
        })
    }

    pub fn launch(app: &LocalApp) -> Result<()> {
        let mut command = Command::new("open");
        command.arg(&app.path);
        spawn(command)
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    use super::{entries, spawn, LocalApp};
    use crate::error::Result;

    /// No console window for the helper.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    pub fn list() -> Vec<LocalApp> {
        let mut apps = Vec::new();
        for var in ["APPDATA", "PROGRAMDATA"] {
            if let Some(base) = std::env::var_os(var) {
                let programs = PathBuf::from(base).join(r"Microsoft\Windows\Start Menu\Programs");
                shortcuts(&programs, 2, &mut apps);
            }
        }
        apps
    }

    /// Start Menu shortcuts, in folders up to `depth` deep.
    fn shortcuts(dir: &Path, depth: u8, apps: &mut Vec<LocalApp>) {
        for path in entries(dir) {
            if path.is_dir() {
                if depth > 0 {
                    shortcuts(&path, depth - 1, apps);
                }
                continue;
            }
            if !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"))
            {
                continue;
            }
            let Some(name) = path
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned())
            else {
                continue;
            };
            if name.to_lowercase().contains("uninstall") {
                continue;
            }
            apps.push(LocalApp {
                path: path.to_string_lossy().into_owned(),
                name,
                id: None,
            });
        }
    }

    pub fn launch(app: &LocalApp) -> Result<()> {
        // Explorer opens a shortcut the way a click in the Start Menu does.
        let mut command = Command::new("explorer.exe");
        command.arg(&app.path).creation_flags(CREATE_NO_WINDOW);
        spawn(command)
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::collections::HashSet;
    use std::path::PathBuf;
    use std::process::Command;

    use super::{entries, exec_args, home, parse_desktop_entry, spawn, LocalApp};
    use crate::error::{Error, Result};

    /// Where desktop entries live, most important first (XDG base directories, plus Flatpak's exports).
    fn application_dirs() -> Vec<PathBuf> {
        let home = home();
        let data_home = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| home.as_ref().map(|home| home.join(".local/share")));
        let data_dirs = std::env::var("XDG_DATA_DIRS")
            .ok()
            .filter(|dirs| !dirs.is_empty())
            .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
        let mut dirs: Vec<PathBuf> = data_home.into_iter().collect();
        dirs.extend(
            data_dirs
                .split(':')
                .filter(|dir| !dir.is_empty())
                .map(PathBuf::from),
        );
        if let Some(home) = &home {
            dirs.push(home.join(".local/share/flatpak/exports/share"));
        }
        dirs.push(PathBuf::from("/var/lib/flatpak/exports/share"));
        dirs.into_iter()
            .map(|dir| dir.join("applications"))
            .collect()
    }

    /// AppImages kept where people usually put them.
    fn appimage_dirs() -> Vec<PathBuf> {
        home()
            .map(|home| vec![home.join("Applications"), home.join(".local/bin")])
            .unwrap_or_default()
    }

    pub fn list() -> Vec<LocalApp> {
        let mut seen = HashSet::new();
        let mut apps = Vec::new();
        for dir in application_dirs() {
            for path in entries(&dir) {
                if !path.extension().is_some_and(|ext| ext == "desktop") {
                    continue;
                }
                // The first entry with a file name wins, as in XDG's lookup.
                let Some(file) = path.file_name().map(|name| name.to_os_string()) else {
                    continue;
                };
                if !seen.insert(file) {
                    continue;
                }
                let Ok(text) = std::fs::read_to_string(&path) else {
                    continue;
                };
                if let Some(entry) = parse_desktop_entry(&text) {
                    apps.push(LocalApp {
                        path: path.to_string_lossy().into_owned(),
                        name: entry.name,
                        id: None,
                    });
                }
            }
        }
        for dir in appimage_dirs() {
            for path in entries(&dir) {
                if !path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("appimage"))
                {
                    continue;
                }
                if let Some(name) = path
                    .file_stem()
                    .map(|stem| stem.to_string_lossy().into_owned())
                {
                    apps.push(LocalApp {
                        path: path.to_string_lossy().into_owned(),
                        name,
                        id: None,
                    });
                }
            }
        }
        apps
    }

    pub fn launch(app: &LocalApp) -> Result<()> {
        if app.path.to_lowercase().ends_with(".appimage") {
            return spawn(Command::new(&app.path));
        }
        let text = std::fs::read_to_string(&app.path)?;
        let entry = parse_desktop_entry(&text)
            .ok_or_else(|| Error::Invalid("This app can't be opened.".into()))?;
        let mut args = exec_args(&entry.exec).into_iter();
        let program = args
            .next()
            .ok_or_else(|| Error::Invalid("This app can't be opened.".into()))?;
        let mut command = Command::new(program);
        command.args(args);
        spawn(command)
    }
}

#[cfg(mobile)]
mod platform {
    use super::LocalApp;
    use crate::error::{Error, Result};

    pub fn list() -> Vec<LocalApp> {
        Vec::new()
    }

    pub fn launch(_app: &LocalApp) -> Result<()> {
        Err(Error::Invalid(
            "Apps on this device open through the app list.".into(),
        ))
    }
}

/// What the launcher needs from a desktop entry.
#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub struct DesktopEntry {
    pub name: String,
    pub exec: String,
}

/// The `[Desktop Entry]` group of a `.desktop` file, when it's an application shown in menus.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_desktop_entry(text: &str) -> Option<DesktopEntry> {
    let mut in_entry = false;
    let mut name = None;
    let mut exec = None;
    let mut application = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            in_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_entry {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        match key.trim() {
            "Name" => name = Some(value.trim().to_owned()),
            "Exec" => exec = Some(value.trim().to_owned()),
            "Type" => application = value.trim() == "Application",
            "NoDisplay" | "Hidden" if value.trim() == "true" => return None,
            _ => {}
        }
    }
    let name = name.filter(|name| !name.is_empty())?;
    let exec = exec.filter(|exec| !exec.is_empty())?;
    application.then_some(DesktopEntry { name, exec })
}

/// An `Exec` line as program and arguments: quoting resolved, field codes (`%f`, `%U`…) dropped.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn exec_args(exec: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut has_arg = false;
    let mut quoted = false;
    let mut chars = exec.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                quoted = !quoted;
                has_arg = true;
            }
            '\\' if quoted => {
                if let Some(next) = chars.next() {
                    current.push(next);
                }
            }
            c if c.is_whitespace() && !quoted => {
                if has_arg {
                    args.push(std::mem::take(&mut current));
                    has_arg = false;
                }
            }
            _ => {
                current.push(c);
                has_arg = true;
            }
        }
    }
    if has_arg {
        args.push(current);
    }
    args.into_iter()
        .filter(|arg| !(arg.len() == 2 && arg.starts_with('%') && arg != "%%"))
        .map(|arg| arg.replace("%%", "%"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_applications_from_desktop_entries() {
        let text = "[Desktop Entry]\nType=Application\nName=Workshop\nName[da]=Værksted\nExec=workshop %U\n\n[Desktop Action new]\nName=New window\nExec=workshop --new\n";
        assert_eq!(
            parse_desktop_entry(text),
            Some(DesktopEntry {
                name: "Workshop".into(),
                exec: "workshop %U".into()
            })
        );
    }

    #[test]
    fn skips_hidden_entries_and_links() {
        assert_eq!(
            parse_desktop_entry(
                "[Desktop Entry]\nType=Application\nName=X\nExec=x\nNoDisplay=true\n"
            ),
            None
        );
        assert_eq!(
            parse_desktop_entry("[Desktop Entry]\nType=Link\nName=X\nURL=https://example.com\n"),
            None
        );
        assert_eq!(
            parse_desktop_entry("[Desktop Entry]\nType=Application\nName=X\n"),
            None
        );
    }

    #[test]
    fn splits_exec_lines() {
        assert_eq!(exec_args("workshop %U"), vec!["workshop"]);
        assert_eq!(
            exec_args(r#""/opt/My App/app" --name "a \"b\"" 100%% %f"#),
            vec!["/opt/My App/app", "--name", r#"a "b""#, "100%"]
        );
        assert_eq!(exec_args(r#"env "" x"#), vec!["env", "", "x"]);
    }

    #[test]
    fn launches_only_apps_that_are_installed() {
        assert!(launch("/nowhere/Not An App.app").is_err());
    }
}
