//! 3.1.0 (Part XIV) — Playground terminal, DESKTOP ONLY.
//!
//! Std-only (no new crates). Each terminal tab is one child process of a shell/runtime that BlackMusic itself found installed on this
//! computer; output is streamed to the UI on background threads so nothing blocks the interface.
//!
//! Honest limits: sessions use plain pipes, not a pseudo-terminal, so line-oriented use works (commands, scripts, git, python, node,
//! pwsh, bash …) but full-screen programs (vim, htop) and colour/cursor control do not. `NO_COLOR`/`TERM=dumb` are set so output is clean.
//!
//! Security boundaries: the UI can only start a shell by the id of one this module detected (never an arbitrary path); the working
//! directory must be an existing folder; input and session count are capped; every child is killed when its tab closes and when the app
//! exits; nothing is started until the user opens a terminal tab.

use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct ShellInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    /// "shell" (interactive command line) or "runtime" (a language REPL).
    pub kind: String,
    #[serde(skip)]
    pub args: Vec<String>,
}

#[derive(Serialize, Clone)]
pub struct ToolInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub version: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct DirEntryInfo {
    pub name: String,
    pub is_dir: bool,
    pub size: Option<u64>,
}

#[derive(Serialize, Clone)]
pub struct DirListing {
    /// The folder that was listed (the user's home folder when none was asked for).
    pub path: String,
    /// `None` at a filesystem root (a drive such as `C:\`, or `/`) — the UI then offers the list of drives / roots instead.
    pub parent: Option<String>,
    pub entries: Vec<DirEntryInfo>,
    /// More than `MAX_DIR_ENTRIES` entries exist; only the first (sorted) ones are returned.
    pub truncated: bool,
}

#[derive(Serialize, Clone)]
pub struct RootInfo {
    pub name: String,
    pub path: String,
}

#[cfg(desktop)]
mod imp {
    use super::{DirEntryInfo, DirListing, RootInfo, ShellInfo, ToolInfo};
    use serde::Serialize;
    use std::io::{Read, Write};
    use std::path::{Path, PathBuf};
    use std::process::{Child, ChildStdin, Command, Stdio};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;
    use std::thread;
    use tauri::{AppHandle, Emitter};

    const MAX_SESSIONS: usize = 8;
    const MAX_INPUT: usize = 64 * 1024;

    struct Session {
        id: u64,
        child: Child,
        stdin: Option<ChildStdin>,
    }

    static SESSIONS: Mutex<Vec<Session>> = Mutex::new(Vec::new());
    static NEXT_ID: AtomicU64 = AtomicU64::new(1);

    #[derive(Serialize, Clone)]
    struct OutputEvent {
        id: u64,
        stream: &'static str,
        data: String,
    }

    #[derive(Serialize, Clone)]
    struct ExitEvent {
        id: u64,
        code: Option<i32>,
    }

    fn exe_names(base: &str) -> Vec<String> {
        if cfg!(windows) {
            vec![format!("{base}.exe"), format!("{base}.cmd"), format!("{base}.bat")]
        } else {
            vec![base.to_string()]
        }
    }

    /// First match for `base` on PATH, then in `extra` fixed locations.
    fn find_exe(base: &str, extra: &[PathBuf]) -> Option<PathBuf> {
        if let Some(paths) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&paths) {
                for name in exe_names(base) {
                    let candidate = dir.join(&name);
                    if candidate.is_file() {
                        return Some(candidate);
                    }
                }
            }
        }
        extra.iter().find(|p| p.is_file()).cloned()
    }

    fn s(p: &Path) -> String {
        p.to_string_lossy().to_string()
    }

    fn shell(id: &str, name: &str, kind: &str, path: PathBuf, args: &[&str]) -> ShellInfo {
        ShellInfo { id: id.into(), name: name.into(), path: s(&path), kind: kind.into(), args: args.iter().map(|a| a.to_string()).collect() }
    }

    pub fn detect_shells() -> Vec<ShellInfo> {
        let mut out: Vec<ShellInfo> = Vec::new();
        #[cfg(windows)]
        {
            let root = PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into()));
            if let Some(p) = find_exe("pwsh", &[]) {
                out.push(shell("pwsh", "PowerShell 7", "shell", p, &["-NoLogo", "-NoProfile", "-Command", "-"]));
            }
            if let Some(p) = find_exe("powershell", &[root.join("System32/WindowsPowerShell/v1.0/powershell.exe")]) {
                out.push(shell("powershell", "Windows PowerShell", "shell", p, &["-NoLogo", "-NoProfile", "-Command", "-"]));
            }
            if let Some(p) = find_exe("cmd", &[root.join("System32/cmd.exe")]) {
                out.push(shell("cmd", "Command Prompt", "shell", p, &["/Q", "/D"]));
            }
            let git_bash = [PathBuf::from("C:/Program Files/Git/bin/bash.exe"), PathBuf::from("C:/Program Files (x86)/Git/bin/bash.exe")];
            if let Some(p) = find_exe("bash", &git_bash) {
                out.push(shell("bash", "Bash", "shell", p, &["--noprofile", "--norc"]));
            }
        }
        #[cfg(not(windows))]
        {
            for (id, name) in [("bash", "Bash"), ("zsh", "Zsh"), ("fish", "Fish"), ("sh", "sh")] {
                let fixed = [PathBuf::from(format!("/bin/{id}")), PathBuf::from(format!("/usr/bin/{id}")), PathBuf::from(format!("/usr/local/bin/{id}"))];
                if let Some(p) = find_exe(id, &fixed) {
                    out.push(shell(id, name, "shell", p, &[]));
                }
            }
            if let Some(p) = find_exe("pwsh", &[]) {
                out.push(shell("pwsh", "PowerShell", "shell", p, &["-NoLogo", "-NoProfile", "-Command", "-"]));
            }
        }
        if let Some(p) = find_exe("python3", &[]).or_else(|| find_exe("python", &[])) {
            out.push(shell("python", "Python", "runtime", p, &["-i", "-u"]));
        }
        if let Some(p) = find_exe("node", &[]) {
            out.push(shell("node", "Node.js", "runtime", p, &["-i"]));
        }
        out
    }

    fn tool_version(path: &Path) -> Option<String> {
        let mut cmd = Command::new(path);
        cmd.arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let out = cmd.output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout).trim().lines().next()?.to_string();
        if text.is_empty() { None } else { Some(text) }
    }

    /// Developer tools worth listing next to the shells (shown in the Extensions tab). BlackMusic's own bundled engines are deliberately not listed. Never started automatically.
    pub fn detect_tools() -> Vec<ToolInfo> {
        let mut out = Vec::new();
        for (id, name) in [("git", "Git"), ("python3", "Python"), ("node", "Node.js"), ("npm", "npm"), ("cargo", "Cargo")] {
            if let Some(p) = find_exe(id, &[]) {
                out.push(ToolInfo { id: id.into(), name: name.into(), path: s(&p), version: tool_version(&p) });
            }
        }
        out
    }

    fn home_dir() -> PathBuf {
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).filter(|p| p.is_dir()).unwrap_or_else(std::env::temp_dir)
    }

    fn pump<R: Read + Send + 'static>(app: AppHandle, id: u64, stream: &'static str, mut reader: R) {
        thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let _ = app.emit("terminal://output", OutputEvent { id, stream, data: String::from_utf8_lossy(&buf[..n]).to_string() });
                    }
                }
            }
        });
    }

    pub fn spawn(app: AppHandle, shell_id: String, cwd: Option<String>) -> Result<u64, String> {
        let info = detect_shells().into_iter().find(|x| x.id == shell_id).ok_or_else(|| "That shell isn't installed on this computer.".to_string())?;
        {
            let sessions = SESSIONS.lock().map_err(|_| "terminal state is unavailable".to_string())?;
            if sessions.len() >= MAX_SESSIONS {
                return Err(format!("At most {MAX_SESSIONS} terminals can be open at once — close one first."));
            }
        }
        let dir = cwd.map(PathBuf::from).filter(|p| p.is_dir()).unwrap_or_else(home_dir);
        let mut cmd = Command::new(&info.path);
        cmd.args(&info.args)
            .current_dir(dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env("NO_COLOR", "1")
            .env("TERM", "dumb");
        // Don't hand the web app's build-time keys to whatever the user runs here.
        // `vars_os` (not `vars`): the latter panics if any variable on the machine isn't valid Unicode.
        for (key, _) in std::env::vars_os() {
            if let Some(name) = key.to_str() {
                if name.starts_with("VITE_") || name.starts_with("SUPABASE") || name.starts_with("TAURI_SIGNING") {
                    cmd.env_remove(&key);
                }
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW — no stray console window
        }
        let mut child = cmd.spawn().map_err(|e| format!("Couldn't start {}: {e}", info.name))?;
        let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
        let stdin = child.stdin.take();
        if let Some(out) = child.stdout.take() {
            pump(app.clone(), id, "stdout", out);
        }
        if let Some(err) = child.stderr.take() {
            pump(app.clone(), id, "stderr", err);
        }
        SESSIONS.lock().map_err(|_| "terminal state is unavailable".to_string())?.push(Session { id, child, stdin });

        // Watcher: reports the exit (the shell ended on its own, or it was killed) and forgets the session.
        let watcher_app = app;
        thread::spawn(move || loop {
            thread::sleep(std::time::Duration::from_millis(400));
            let mut guard = match SESSIONS.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            match guard.iter().position(|x| x.id == id) {
                None => return, // already removed by terminal_kill
                Some(i) => {
                    if let Ok(Some(status)) = guard[i].child.try_wait() {
                        guard.remove(i);
                        drop(guard);
                        let _ = watcher_app.emit("terminal://exit", ExitEvent { id, code: status.code() });
                        return;
                    }
                }
            }
        });
        Ok(id)
    }

    pub fn write(id: u64, data: String) -> Result<(), String> {
        if data.len() > MAX_INPUT {
            return Err("That input is too large.".into());
        }
        let mut guard = SESSIONS.lock().map_err(|_| "terminal state is unavailable".to_string())?;
        let session = guard.iter_mut().find(|x| x.id == id).ok_or_else(|| "That terminal has ended.".to_string())?;
        let stdin = session.stdin.as_mut().ok_or_else(|| "That terminal can't take input.".to_string())?;
        stdin.write_all(data.as_bytes()).and_then(|_| stdin.flush()).map_err(|e| format!("Couldn't send input: {e}"))
    }

    pub fn kill(app: &AppHandle, id: u64) -> Result<(), String> {
        let mut guard = SESSIONS.lock().map_err(|_| "terminal state is unavailable".to_string())?;
        if let Some(i) = guard.iter().position(|x| x.id == id) {
            let mut session = guard.remove(i);
            drop(guard);
            session.stdin.take(); // close input first so well-behaved shells exit on their own
            let _ = session.child.kill();
            let _ = session.child.wait();
            let _ = app.emit("terminal://exit", ExitEvent { id, code: None });
        }
        Ok(())
    }

    const MAX_DIR_ENTRIES: usize = 5000;

    /// Lists any folder on this computer (the real OS filesystem — the terminal already runs shells with the user's own rights, so this
    /// adds no privilege). Unreadable entries are skipped, never fatal; directories sort first, then names case-insensitively.
    pub fn list_dir(path: Option<String>) -> Result<DirListing, String> {
        let dir = match path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
            Some(p) => PathBuf::from(p),
            None => home_dir(),
        };
        list_dir_at(&dir)
    }

    pub fn list_dir_at(dir: &Path) -> Result<DirListing, String> {
        if !dir.is_dir() {
            return Err(format!("“{}” isn't a folder that can be opened.", dir.display()));
        }
        let read = std::fs::read_dir(dir).map_err(|e| format!("Couldn't open “{}”: {e}", dir.display()))?;
        let mut entries: Vec<DirEntryInfo> = read
            .filter_map(|e| e.ok())
            .map(|e| {
                let p = e.path();
                let is_dir = p.is_dir(); // follows links, so a link to a folder opens like a folder
                let size = if is_dir { None } else { e.metadata().ok().map(|m| m.len()) };
                DirEntryInfo { name: e.file_name().to_string_lossy().to_string(), is_dir, size }
            })
            .collect();
        entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        let truncated = entries.len() > MAX_DIR_ENTRIES;
        entries.truncate(MAX_DIR_ENTRIES);
        Ok(DirListing { path: dir.to_string_lossy().to_string(), parent: dir.parent().map(|p| p.to_string_lossy().to_string()).filter(|p| !p.is_empty()), entries, truncated })
    }

    /// Drives (Windows) or mount points / `/` (macOS, Linux) so the whole computer can be browsed, not just the home folder.
    pub fn roots() -> Vec<RootInfo> {
        let mut out: Vec<RootInfo> = Vec::new();
        if cfg!(windows) {
            for letter in b'A'..=b'Z' {
                let p = format!("{}:\\", letter as char);
                if Path::new(&p).exists() {
                    out.push(RootInfo { name: format!("{}:", letter as char), path: p });
                }
            }
        } else {
            out.push(RootInfo { name: "/".into(), path: "/".into() });
            let extra: &[&str] = if cfg!(target_os = "macos") { &["/Volumes"] } else { &["/media", "/mnt", "/run/media"] };
            for base in extra {
                if let Ok(rd) = std::fs::read_dir(base) {
                    for e in rd.filter_map(|e| e.ok()) {
                        let p = e.path();
                        if p.is_dir() {
                            out.push(RootInfo { name: e.file_name().to_string_lossy().to_string(), path: p.to_string_lossy().to_string() });
                        }
                    }
                }
            }
        }
        out
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn lists_real_folders_directories_first() {
            let base = std::env::temp_dir().join(format!("bm-term-test-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&base);
            std::fs::create_dir_all(base.join("Zeta")).unwrap();
            std::fs::create_dir_all(base.join("alpha")).unwrap();
            std::fs::write(base.join("b.txt"), b"hello").unwrap();
            let listing = list_dir_at(&base).unwrap();
            let names: Vec<&str> = listing.entries.iter().map(|e| e.name.as_str()).collect();
            assert_eq!(names, vec!["alpha", "Zeta", "b.txt"]);
            assert!(listing.entries[0].is_dir && !listing.entries[2].is_dir);
            assert_eq!(listing.entries[2].size, Some(5));
            assert!(listing.parent.is_some() && !listing.truncated);
            assert!(list_dir_at(&base.join("missing")).is_err());
            let _ = std::fs::remove_dir_all(&base);
        }

        #[test]
        fn roots_are_not_empty() {
            assert!(!roots().is_empty());
        }
    }

    /// Called when the app exits: no orphaned shells.
    pub fn shutdown_all() {
        if let Ok(mut guard) = SESSIONS.lock() {
            for mut session in guard.drain(..) {
                session.stdin.take();
                let _ = session.child.kill();
                let _ = session.child.wait();
            }
        }
    }
}

// ------------------------------------------------------------------------------------------------------------- commands

#[cfg(desktop)]
#[tauri::command]
pub fn terminal_shells() -> Vec<ShellInfo> {
    imp::detect_shells()
}
#[cfg(desktop)]
#[tauri::command]
pub fn terminal_tools() -> Vec<ToolInfo> {
    imp::detect_tools()
}
#[cfg(desktop)]
#[tauri::command]
pub fn terminal_spawn(app: tauri::AppHandle, shell: String, cwd: Option<String>) -> Result<u64, String> {
    imp::spawn(app, shell, cwd)
}
#[cfg(desktop)]
#[tauri::command]
pub fn terminal_write(id: u64, data: String) -> Result<(), String> {
    imp::write(id, data)
}
#[cfg(desktop)]
#[tauri::command]
pub fn terminal_kill(app: tauri::AppHandle, id: u64) -> Result<(), String> {
    imp::kill(&app, id)
}
#[cfg(desktop)]
#[tauri::command]
pub fn terminal_list_dir(path: Option<String>) -> Result<DirListing, String> {
    imp::list_dir(path)
}
#[cfg(desktop)]
#[tauri::command]
pub fn terminal_roots() -> Vec<RootInfo> {
    imp::roots()
}
#[cfg(desktop)]
pub fn shutdown_all() {
    imp::shutdown_all();
}

// Mobile: same command names so the handler list stays uniform — the terminal is desktop-only (Part XIV §14.1).
#[cfg(mobile)]
#[tauri::command]
pub fn terminal_shells() -> Vec<ShellInfo> {
    Vec::new()
}
#[cfg(mobile)]
#[tauri::command]
pub fn terminal_tools() -> Vec<ToolInfo> {
    Vec::new()
}
#[cfg(mobile)]
#[tauri::command]
pub fn terminal_spawn(_shell: String, _cwd: Option<String>) -> Result<u64, String> {
    Err("The terminal is desktop-only.".into())
}
#[cfg(mobile)]
#[tauri::command]
pub fn terminal_write(_id: u64, _data: String) -> Result<(), String> {
    Err("The terminal is desktop-only.".into())
}
#[cfg(mobile)]
#[tauri::command]
pub fn terminal_kill(_id: u64) -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
pub fn terminal_list_dir(_path: Option<String>) -> Result<DirListing, String> {
    Err("The terminal is desktop-only.".into())
}
#[cfg(mobile)]
#[tauri::command]
pub fn terminal_roots() -> Vec<RootInfo> {
    Vec::new()
}
#[cfg(mobile)]
pub fn shutdown_all() {}
