use std::env;
use std::fs;
use std::path::Path;
use std::process::Command;

fn run_git(args: &[&str]) -> Option<String> {
    let output = Command::new("git").args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8(output.stdout).ok()?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn watch_git_metadata() {
    println!("cargo:rerun-if-env-changed=GITHUB_ACTIONS");
    println!("cargo:rerun-if-env-changed=GITHUB_REF_TYPE");
    println!("cargo:rerun-if-env-changed=GITHUB_REF_NAME");

    let git_dir = Path::new("../../../.git");
    let head_path = git_dir.join("HEAD");
    if head_path.exists() {
        println!("cargo:rerun-if-changed={}", head_path.display());
        if let Ok(head_contents) = fs::read_to_string(&head_path) {
            if let Some(ref_rel) = head_contents.trim().strip_prefix("ref: ") {
                let ref_path = git_dir.join(ref_rel.trim());
                if ref_path.exists() {
                    println!("cargo:rerun-if-changed={}", ref_path.display());
                }
            }
        }
    }
    let tags_dir = git_dir.join("refs/tags");
    if tags_dir.exists() {
        println!("cargo:rerun-if-changed={}", tags_dir.display());
    }
}

fn resolve_display_version() -> String {
    let pkg_version = env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "0.1.0".to_string());

    // 1. Oficjalny build release w GitHub Actions (tag v* lub workflow_dispatch)
    if env::var("GITHUB_ACTIONS").as_deref() == Ok("true") {
        if env::var("GITHUB_REF_TYPE").as_deref() == Ok("tag") {
            if let Ok(tag) = env::var("GITHUB_REF_NAME") {
                let trimmed = tag.trim();
                if !trimmed.is_empty() {
                    return if trimmed.starts_with('v') {
                        trimmed.to_string()
                    } else {
                        format!("v{trimmed}")
                    };
                }
            }
        }
        return format!("v{pkg_version}");
    }

    // 2. Lokalny build / dev: bazuj na najnowszym tagu v* z gita (fallback: Cargo.toml)
    let base_tag = run_git(&["describe", "--tags", "--match", "v*", "--abbrev=0"])
        .unwrap_or_else(|| format!("v{pkg_version}"));

    let on_exact_tag = run_git(&["describe", "--tags", "--match", "v*", "--exact-match"]).is_some();
    let is_dirty = run_git(&["status", "--porcelain"]).is_some();

    if on_exact_tag && !is_dirty {
        return base_tag;
    }

    match run_git(&["rev-parse", "--short=7", "HEAD"]) {
        Some(hash) if is_dirty => format!("{base_tag}-dev+{hash}*"),
        Some(hash) => format!("{base_tag}-dev+{hash}"),
        None => format!("{base_tag}-dev"),
    }
}

fn main() {
    watch_git_metadata();
    for icon in [
        "icons/32x32.png",
        "icons/128x128.png",
        "icons/128x128@2x.png",
        "icons/icon.ico",
        "icons/icon.png",
    ] {
        println!("cargo:rerun-if-changed={icon}");
    }
    let display_version = resolve_display_version();
    println!("cargo:rustc-env=APP_DISPLAY_VERSION={display_version}");
    tauri_build::build()
}
