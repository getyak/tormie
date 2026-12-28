// Inspect other installations without executing binaries found on PATH.
use super::*;
use std::path::Path;
use std::time::Duration;

const NATIVE: &str = env!("CARGO_PKG_VERSION");

pub(super) fn bundled_mcp() -> Option<(PathBuf, PathBuf)> {
    let exe = env::current_exe().ok()?.canonicalize().ok()?;
    if !exe.ends_with("Contents/MacOS/tormie") {
        return None;
    }
    let resources = exe.parent()?.parent()?.join("Resources");
    let node = resources.join("runtime/node");
    let script = resources.join("prototype/cli/mcp.mjs");
    (node.is_file() && script.is_file()).then_some((node, script))
}

fn package_version() -> Option<String> {
    let version = env::var("TORMIE_PACKAGED_VERSION").ok()?;
    (env::var_os("TORMIE_PACKAGED_ENTRY").is_some() && beta_parts(&version).is_some())
        .then_some(version)
}

fn beta_parts(v: &str) -> Option<[u32; 4]> {
    let (core, n) = v.split_once("-beta.")?;
    let [a, b, c]: [&str; 3] = core.split('.').collect::<Vec<_>>().try_into().ok()?;
    Some([
        a.parse().ok()?,
        b.parse().ok()?,
        c.parse().ok()?,
        n.parse().ok()?,
    ])
}

pub(super) fn version() -> Value {
    let exe = env::current_exe().ok().and_then(|p| p.canonicalize().ok());
    let npm = package_version();
    let channel = if npm.is_some() {
        "npm"
    } else if exe
        .as_ref()
        .is_some_and(|p| p.ends_with("Contents/MacOS/tormie"))
    {
        "mac_app"
    } else {
        "standalone"
    };
    json!({"schema_version":1,"product":"Tormie","version":NATIVE,"package_version":npm,
           "channel":channel,"executable":exe,"arch":env::consts::ARCH,"os":env::consts::OS})
}

fn skill_status(home: &Path) -> Value {
    let path = home.join(".agents/skills/tormie-cli/SKILL.md");
    let state = if path.is_file() {
        "installed"
    } else if path.parent().is_some_and(Path::is_symlink) {
        "broken"
    } else {
        "missing"
    };
    json!({"state":state, "path":path,"target":path.canonicalize().ok()})
}

fn app_info(home: &Path) -> Vec<Value> {
    if !cfg!(target_os = "macos") {
        return vec![];
    }
    [
        home.join("Applications/Tormie.app"),
        PathBuf::from("/Applications/Tormie.app"),
    ]
    .into_iter()
    .filter_map(|app| {
        let cli = app.join("Contents/MacOS/tormie").canonicalize().ok()?;
        let path = app.join("Contents/Resources/cli/version");
        let v = std::fs::symlink_metadata(&path)
            .ok()
            .filter(|m| m.is_file() && m.len() < 64)
            .and_then(|_| std::fs::read_to_string(path).ok())
            .map(|s| s.trim().to_owned())
            .filter(|s| {
                s.split('.').count() == 3 && s.split('.').all(|n| n.parse::<u32>().is_ok())
            });
        Some(json!({"app":app, "cli":cli, "version":v}))
    })
    .collect()
}

fn report() -> Value {
    let mut value = doctor();
    let current = version();
    value["installation"] = current.clone();
    if let Some(home) = env::home_dir() {
        value["agent_skill"] = skill_status(&home);
        let apps = app_info(&home);
        let outside_app =
            !apps.is_empty() && apps.iter().all(|a| a["cli"] != value["path"]["target"]);
        value["mac_installations"] = json!(apps);
        if outside_app && current["channel"] != "npm" {
            value["installation"]["app_cli_selected"] = json!(false);
            value["next_action"] = json!(
                "A separate terminal command takes precedence. Review tormie doctor --fix to switch to the app-managed CLI and Skill."
            );
        } else if !apps.is_empty() {
            value["installation"]["app_cli_selected"] = json!(!outside_app);
        }
    }
    value
}

pub(super) fn diagnose(fix: bool) -> Result<(), Failure> {
    let value = report();
    if fix {
        #[cfg(target_os = "macos")]
        {
            crate::mac_account::open_installer()?;
            let mut value = value;
            value["repair"] = json!({"state":"confirmation_required","next_action":"Review the installation in Tormie, then rerun tormie doctor."});
            return output(value);
        }
        #[cfg(not(target_os = "macos"))]
        return Err(Failure::operational(
            "unsupported_platform",
            400,
            "Use your package manager to repair the CLI. The installation dialog requires macOS.",
        ));
    }
    output(value)
}

pub(super) fn update(check: bool) -> Result<(), Failure> {
    let mut info = report();
    let (state, action) = if let Some(installed) = package_version() {
        if check {
            let unavailable = || {
                Failure::operational(
                    "registry_unavailable",
                    0,
                    "Retry tormie update --check when the public npm registry is available.",
                )
            };
            // No API account, local application credential or package manager config is used.
            let response = reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(10))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|_| unavailable())?
                .get("https://registry.npmjs.org/@getyak%2ftormie/beta")
                .send()
                .and_then(|r| r.error_for_status())
                .map_err(|_| unavailable())?;
            let data: Value =
                serde_json::from_reader(response.take(512 * 1024)).map_err(|_| unavailable())?;
            let latest = data["version"]
                .as_str()
                .and_then(beta_parts)
                .ok_or_else(unavailable)?;
            if data["name"] != "@getyak/tormie" {
                return Err(unavailable());
            }
            info["latest_beta"] = data["version"].clone();
            if Some(latest) > beta_parts(&installed) {
                (
                    "available",
                    "Upgrade the npm installation with npm install --global @getyak/tormie@beta.",
                )
            } else {
                ("up_to_date", "No newer CLI beta was found.")
            }
        } else {
            (
                "not_checked",
                "Run tormie update --check to query the public npm beta channel.",
            )
        }
    } else if info["installation"]["channel"] == "mac_app" {
        (
            "app_managed",
            "Use Check for Updates in Tormie. The terminal link follows the installed application.",
        )
    } else if info["mac_installations"]
        .as_array()
        .is_some_and(|a| !a.is_empty())
    {
        (
            "separate_installation",
            "Run tormie doctor --fix to review switching to the installed Mac app's CLI.",
        )
    } else {
        (
            "standalone",
            "Upgrade through the original installer, or run npm run cli:install from an updated Tormie checkout.",
        )
    };
    info["update"] = json!({"state":state,"changed":false});
    info["next_action"] = json!(action);
    output(info)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compare_beta_versions_numerically() {
        assert!(beta_parts("0.4.0-beta.10") > beta_parts("0.4.0-beta.2"));
        assert!(beta_parts("0.4.1-beta.1") > beta_parts("0.4.0-beta.13"));
        assert_eq!(None, beta_parts("0.4.0"));
        assert_eq!(None, beta_parts("0.4.0-beta.1.0"));
    }
}
