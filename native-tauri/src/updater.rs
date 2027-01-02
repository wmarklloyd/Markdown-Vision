#[tauri::command]
pub async fn install_linux_update(version: String, digest: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || install(&version, &digest))
        .await.map_err(|_| "The update process failed.".to_string())?
}

#[tauri::command]
pub fn restart_after_update(app: tauri::AppHandle, state: tauri::State<'_, std::sync::Mutex<crate::document::Documents>>, document_id: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let documents = state.lock().map_err(|_| "Could not restore the open document.")?;
        let path = crate::document::current_path(&documents, document_id.as_deref());
        drop(documents);
        let mut command = std::process::Command::new("/bin/sh");
        command.args(["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; shift; exec \"$@\"", "markdown-vision-restart"])
            .arg(std::process::id().to_string()).arg("/usr/bin/markdown-vision");
        if let Some(path) = path { command.arg(path); }
        command.spawn().map_err(|_| "Could not restart Markdown Vision.")?;
        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "linux"))]
    { let _ = (app, state, document_id); Err("Restart is not available on this platform.".into()) }
}

#[cfg(target_os = "linux")]
fn install(version: &str, digest: &str) -> Result<(), String> {
    use std::process::Command;
    let valid_version = version.split('.').count() == 3 && version.split('.').all(|part|
        !part.is_empty() && part.len() <= 9 && part.bytes().all(|c| c.is_ascii_digit()));
    if !valid_version || digest.len() != 64 || !digest.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("The update information is invalid.".into());
    }
    // Flatpak and AppImage packages cannot be replaced by the app itself.
    if std::env::var_os("APPIMAGE").is_some() || std::env::var_os("FLATPAK_ID").is_some() {
        return Err("Automatic updates require an installed DEB or RPM package.".into());
    }
    let arch = match std::env::consts::ARCH {
        "x86_64" => ("x86_64", "amd64"),
        "aarch64" => ("aarch64", "arm64"),
        _ => return Err("This architecture is not supported.".into()),
    };
    let os_release = std::fs::read_to_string("/etc/os-release").map_err(|_| "Could not identify the Linux distribution.")?;
    let distribution = linux_distribution(&os_release);
    if distribution == "arch" { return install_arch(version, digest, arch.0); }
    let rpm = matches!(distribution.as_str(), "fedora" | "rhel" | "centos" | "rocky" | "almalinux");
    if rpm {
        let installed = Command::new("rpm").args(["-q", "--qf", "%{VERSION}\\n%{ARCH}\\n", "markdown-vision"])
            .output().map_err(|_| "The RPM package manager is unavailable.")?;
        let installed_text = String::from_utf8_lossy(&installed.stdout);
        let mut lines = installed_text.lines();
        let current = lines.next().unwrap_or("");
        if !installed.status.success() || lines.next() != Some(arch.0) {
            return Err("Markdown Vision is not installed as a compatible RPM package.".into());
        }
        if !is_newer_version(version, current) {
            return Err("This update is not newer than the installed package.".into());
        }
    } else {
        let installed = Command::new("dpkg-query").args(["-W", "-f=${Status}\n${Version}", "markdown-vision"])
            .output().map_err(|_| "The Debian package manager is unavailable.")?;
        let installed_text = String::from_utf8_lossy(&installed.stdout);
        let mut lines = installed_text.lines();
        if !installed.status.success() || lines.next() != Some("install ok installed") {
            return Err("Markdown Vision is not installed as a DEB package.".into());
        }
        let current = lines.next().ok_or("Could not determine the installed version.")?;
        if !Command::new("dpkg").args(["--compare-versions", version, "gt", current])
            .status().map_err(|_| "Could not compare package versions.")?.success() {
            return Err("This update is not newer than the installed package.".into());
        }
    }
    let (distribution_name, extension) = if rpm { ("fedora", "rpm") } else { ("ubuntu", "deb") };
    let (_dir, package) = download(version, digest, distribution_name, arch.0, extension)?;
    if rpm {
        let output = Command::new("rpm").args(["-qp", "--qf", "%{NAME}\\n%{VERSION}\\n%{ARCH}\\n"])
            .arg(&package).output().map_err(|_| "Could not inspect the update package.")?;
        let text = String::from_utf8_lossy(&output.stdout);
        if !output.status.success() || text.lines().collect::<Vec<_>>() != ["markdown-vision", version, arch.0] {
            return Err("The downloaded package has unexpected metadata.".into());
        }
    } else {
        for (field, expected) in [("Package", "markdown-vision"), ("Version", version), ("Architecture", arch.1)] {
            let output = Command::new("dpkg-deb").arg("--field").arg(&package).arg(field)
                .output().map_err(|_| "Could not inspect the update package.")?;
            if !output.status.success() || String::from_utf8_lossy(&output.stdout).trim() != expected {
                return Err("The downloaded package has unexpected metadata.".into());
            }
        }
    }
    let installer = if rpm { "/usr/bin/dnf" } else { "/usr/bin/apt-get" };
    let status = Command::new("pkexec").args([installer, "install", "-y", "--"])
        .arg(&package).status().map_err(|_| "Could not start the system installer.")?;
    if !status.success() { return Err("Installation was cancelled or failed. Please try again.".into()); }
    if rpm {
        let result = Command::new("rpm").args(["-q", "--qf", "%{VERSION}\\n%{ARCH}\\n", "markdown-vision"])
            .output().map_err(|_| "Could not verify the installed update.")?;
        if !result.status.success() || String::from_utf8_lossy(&result.stdout).lines().collect::<Vec<_>>() != [version, arch.0] {
            return Err("The installer did not update Markdown Vision to the expected version.".into());
        }
    }
    Ok(())
}

// Returns the folder too, because the package is deleted with it.
#[cfg(target_os = "linux")]
fn download(version: &str, digest: &str, distribution: &str, arch: &str, extension: &str) -> Result<(tempfile::TempDir, std::path::PathBuf), String> {
    use std::process::Command;
    let dir = tempfile::tempdir().map_err(|_| "Could not create a temporary download folder.")?;
    let package = dir.path().join(format!("markdown-vision-update.{extension}"));
    let url = format!("https://github.com/wmarklloyd/Markdown-Vision/releases/download/v{version}/Markdown-Vision-{version}-{distribution}-{arch}.{extension}");
    let downloaded = Command::new("curl").args(["--fail", "--silent", "--show-error", "--location", "--proto", "=https", "--proto-redir", "=https", "--max-time", "300", "--output"])
        .arg(&package).arg(url).status().map_err(|_| "Could not start the download.")?;
    if !downloaded.success() { return Err("The update could not be downloaded.".into()); }
    let hash = Command::new("sha256sum").arg(&package).output().map_err(|_| "Could not verify the update.")?;
    if !hash.status.success() || String::from_utf8_lossy(&hash.stdout).split_whitespace().next()
        .map(|actual| !actual.eq_ignore_ascii_case(digest)).unwrap_or(true) {
        return Err("The downloaded update failed verification.".into());
    }
    Ok((dir, package))
}

#[cfg(target_os = "linux")]
fn install_arch(version: &str, digest: &str, arch: &str) -> Result<(), String> {
    use std::process::Command;
    // Arch Linux itself, and the package built for it, are x86_64 only.
    if arch != "x86_64" { return Err("This architecture is not supported.".into()); }
    let installed_version = || Command::new("pacman").args(["-Q", "markdown-vision"]).output().ok()
        .filter(|output| output.status.success())
        .and_then(|output| pacman_version(&String::from_utf8_lossy(&output.stdout)));
    let current = installed_version().ok_or("Could not determine the installed version.")?;
    if !is_newer_version(version, &current) {
        return Err("This update is not newer than the installed package.".into());
    }
    let (_dir, package) = download(version, digest, "arch", arch, "pkg.tar.zst")?;
    let output = Command::new("pacman").arg("-Qp").arg(&package)
        .output().map_err(|_| "Could not inspect the update package.")?;
    if !output.status.success() || pacman_version(&String::from_utf8_lossy(&output.stdout)).as_deref() != Some(version) {
        return Err("The downloaded package has unexpected metadata.".into());
    }
    let status = Command::new("pkexec").args(["/usr/bin/pacman", "-U", "--noconfirm", "--"])
        .arg(&package).status().map_err(|_| "Could not start the system installer.")?;
    if !status.success() { return Err("Installation was cancelled or failed. Please try again.".into()); }
    if installed_version().as_deref() != Some(version) {
        return Err("The installer did not update Markdown Vision to the expected version.".into());
    }
    Ok(())
}

/// Reads "markdown-vision 3.0.7-1", as pacman prints it, without the package release.
#[cfg(target_os = "linux")]
fn pacman_version(line: &str) -> Option<String> {
    let mut words = line.split_whitespace();
    if words.next() != Some("markdown-vision") { return None; }
    let version = words.next()?;
    Some(version.rsplit_once('-').map_or(version, |(version, _)| version).to_owned())
}

/// The distribution named in /etc/os-release. Systems built on Arch Linux, such
/// as EndeavourOS and Manjaro, use its packages and are reported as "arch".
#[cfg(target_os = "linux")]
pub fn linux_distribution(os_release: &str) -> String {
    let value = |key: &str| os_release.lines().find_map(|line| line.strip_prefix(key))
        .map(|value| value.trim().trim_matches(|c| c == '"' || c == '\'').to_ascii_lowercase()).unwrap_or_default();
    let id = value("ID=");
    if id == "arch" || value("ID_LIKE=").split_whitespace().any(|like| like == "arch") { "arch".into() } else { id }
}

#[cfg(target_os = "linux")]
fn is_newer_version(candidate: &str, current: &str) -> bool {
    fn parts(value: &str) -> Option<[u64; 3]> {
        let values = value.split('.').map(str::parse::<u64>).collect::<Result<Vec<_>, _>>().ok()?;
        values.try_into().ok()
    }
    matches!((parts(candidate), parts(current)), (Some(new), Some(old)) if new > old)
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::{is_newer_version, linux_distribution, pacman_version};

    #[test]
    fn recognizes_arch_linux_and_systems_built_on_it() {
        assert_eq!(linux_distribution("NAME=\"Arch Linux\"\nID=arch\nBUILD_ID=rolling\n"), "arch");
        assert_eq!(linux_distribution("NAME=EndeavourOS\nID=\"endeavouros\"\nID_LIKE=\"arch\"\n"), "arch");
        assert_eq!(linux_distribution("ID='cachyos'\nID_LIKE='arch'\n"), "arch");
        assert_eq!(linux_distribution("ID=ubuntu\nID_LIKE=debian\n"), "ubuntu");
        assert_eq!(linux_distribution("NAME=\"Fedora Linux\"\nVERSION_ID=44\nID=fedora\n"), "fedora");
        assert_eq!(linux_distribution("ID=example\nID_LIKE=\"archaic other\"\n"), "example");
        assert_eq!(linux_distribution(""), "");
    }

    #[test]
    fn reads_the_version_pacman_prints() {
        assert_eq!(pacman_version("markdown-vision 3.0.7-1\n").as_deref(), Some("3.0.7"));
        assert_eq!(pacman_version("markdown-vision 3.0.7-12\n").as_deref(), Some("3.0.7"));
        assert_eq!(pacman_version("another-package 3.0.7-1\n"), None);
        assert_eq!(pacman_version(""), None);
    }

    #[test]
    fn compares_rpm_versions_numerically_and_rejects_invalid_versions() {
        assert!(is_newer_version("2.8.23", "2.8.22"));
        assert!(is_newer_version("2.10.0", "2.9.99"));
        assert!(is_newer_version("2.9.0", "2.8.99"));
        assert!(!is_newer_version("2.9.0", "2.10.0"));
        assert!(!is_newer_version("2.8.22", "2.8.22"));
        assert!(!is_newer_version("2.8.21", "2.8.22"));
        assert!(!is_newer_version("2.8.23", "invalid"));
    }
}

#[cfg(not(target_os = "linux"))]
fn install(_version: &str, _digest: &str) -> Result<(), String> {
    Err("Automatic DEB updates are only available on Linux.".into())
}
