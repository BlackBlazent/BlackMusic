//! Bundled / importable external tools: yt-dlp, whisper.cpp (`whisper-cli`) and the whisper model manager.
//!
//! Lookup order for every tool:  user-IMPORTED (app data)  ->  BUNDLED sidecar (next to the app executable)  ->  PATH.
//! Placeholders written by scripts/fetch-sidecars.mjs (tiny files) are treated as "not bundled".
use serde::Serialize;
use serde_json::json;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const STUB_BYTES: u64 = 2048;

#[derive(Serialize)]
pub struct CmdOutput {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Serialize)]
pub struct ToolStatus {
    /// "imported" | "bundled" | "system" | "missing"
    pub source: String,
    pub path: Option<String>,
    pub version: Option<String>,
    /// Why a tool that exists on disk can't run (e.g. a missing DLL). `None` when healthy or simply absent.
    pub problem: Option<String>,
}

fn exe_name(base: &str) -> String {
    if cfg!(windows) { format!("{base}.exe") } else { base.to_string() }
}

fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

fn app_dir(app: &AppHandle, sub: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join(sub);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn is_real(p: &Path) -> bool {
    fs::metadata(p).map(|m| m.is_file() && m.len() > STUB_BYTES).unwrap_or(false)
}

/// (path, source) — `source` is "imported" | "bundled" | "system".
pub(crate) fn locate(app: &AppHandle, tool: &str) -> (PathBuf, &'static str) {
    if let Ok(dir) = app_dir(app, "tools") {
        let p = dir.join(exe_name(tool));
        if is_real(&p) { return (p, "imported"); }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let p = parent.join(exe_name(tool));
            if is_real(&p) { return (p, "bundled"); }
        }
    }
    (PathBuf::from(exe_name(tool)), "system")
}

fn run(path: &Path, args: &[String]) -> Result<CmdOutput, String> {
    let mut cmd = Command::new(path);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    no_window(&mut cmd);
    let out = cmd.output().map_err(|e| format!("Couldn't start {}: {e}", path.display()))?;
    Ok(CmdOutput {
        code: out.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&out.stdout).to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).to_string(),
    })
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn ytdlp_run(app: AppHandle, args: Vec<String>) -> Result<CmdOutput, String> {
    let (path, _) = locate(&app, "yt-dlp");
    tauri::async_runtime::spawn_blocking(move || {
        run(&path, &args).map_err(|e| format!("Finding available media isn't set up ({e}). Check Settings → Plug-ins & Tools."))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 3.0.0 (IMP-09): on Android/iOS this tool is not compiled in at all — no process spawning, no bundled binary — only this stub that
/// answers with a clear message. (Hiding the button is not enough for store review; the code itself is excluded from the build.)
#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
// Mobile stub: keeps the same command signature as the desktop runner so the front end never hits "command not found"; args are unused here.
#[allow(unused_variables)]
pub async fn ytdlp_run(args: Vec<String>) -> Result<CmdOutput, String> {
    Err("This desktop tool is not part of the mobile app. Video search and playback use the YouTube API instead.".into())
}

fn version_arg(tool: &str) -> &'static str {
    match tool { "yt-dlp" => "--version", "ffmpeg" => "-version", _ => "--help" }
}

#[tauri::command]
pub async fn tool_status(app: AppHandle, tool: String) -> Result<ToolStatus, String> {
    let (path, source) = locate(&app, &tool);
    let libs = if tool == "whisper-cli" { whisper_lib_dirs(&app, &path) } else { Vec::new() };
    tauri::async_runtime::spawn_blocking(move || {
        let missing = |problem: Option<String>| Ok(ToolStatus { source: "missing".into(), path: None, version: None, problem });
        if tool == "whisper-cli" {
            if let Some(why) = whisper_preflight_cli(&path, &libs) { return missing(Some(why)); }
            return match run_ext(&path, &["--help".to_string()], path.parent(), &libs, None, Duration::from_secs(20)) {
                Ok(out) => {
                    let text = format!("{}{}", out.stdout, out.stderr).to_lowercase();
                    // whisper-cli prints its usage and exits 0 (older builds: 1). A loader failure prints nothing at all.
                    if out.code == 0 || text.contains("usage") {
                        Ok(ToolStatus { source: source.to_string(), path: Some(path.to_string_lossy().to_string()), version: None, problem: None })
                    } else {
                        missing(Some(describe_exit(out.code, &out.stderr, &out.stdout)))
                    }
                }
                Err(RunFail::Spawn(e)) => missing(if source == "system" { None } else { Some(e) }),
                Err(_) => missing(Some("whisper-cli did not answer in time.".into())),
            };
        }
        match run(&path, &[version_arg(&tool).to_string()]) {
            Ok(out) if out.code == 0 => {
                let first = out.stdout.lines().next().unwrap_or("").trim().to_string();
                Ok(ToolStatus { source: source.to_string(), path: Some(path.to_string_lossy().to_string()), version: if first.is_empty() { None } else { Some(first) }, problem: None })
            }
            _ => missing(None),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Copy a user-chosen executable into app data so it wins over the bundled one.
#[tauri::command]
pub fn tool_import(app: AppHandle, tool: String, source_path: String) -> Result<(), String> {
    let allowed = ["yt-dlp", "whisper-cli", "ffmpeg"];
    if !allowed.contains(&tool.as_str()) { return Err("Unknown tool.".into()); }
    let dest = app_dir(&app, "tools")?.join(exe_name(&tool));
    fs::copy(&source_path, &dest).map_err(|e| format!("Couldn't import that file: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&dest, fs::Permissions::from_mode(0o755));
    }
    Ok(())
}

#[tauri::command]
pub fn tool_reset(app: AppHandle, tool: String) -> Result<(), String> {
    let p = app_dir(&app, "tools")?.join(exe_name(&tool));
    if p.exists() { fs::remove_file(p).map_err(|e| e.to_string())?; }
    Ok(())
}

/// `yt-dlp -U` only works on a copy we can write to, so the bundled binary is first copied into app data.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn ytdlp_update(app: AppHandle) -> Result<String, String> {
    let dir = app_dir(&app, "tools")?;
    let target = dir.join(exe_name("yt-dlp"));
    if !is_real(&target) {
        let (src, source) = locate(&app, "yt-dlp");
        if source != "bundled" { return Err("Nothing to update — import a yt-dlp executable first, or use a build that bundles it.".into()); }
        fs::copy(&src, &target).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o755));
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        let out = run(&target, &["-U".to_string()])?;
        let text = format!("{}{}", out.stdout, out.stderr).trim().to_string();
        if out.code == 0 { Ok(text) } else { Err(text) }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 3.0.0 (IMP-09): on Android/iOS this tool is not compiled in at all — no process spawning, no bundled binary — only this stub that
/// answers with a clear message. (Hiding the button is not enough for store review; the code itself is excluded from the build.)
#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn ytdlp_update() -> Result<String, String> {
    Err("The yt-dlp updater is not part of the mobile app.".into())
}

// ------------------------------------------------------------------------------------ whisper models --

#[derive(Serialize)]
pub struct ModelInfo {
    pub id: String,
    pub file: String,
    pub approx_mb: u32,
    pub installed: bool,
    pub bundled: bool,
    pub english_only: bool,
    /// 3.1.0 (21.2): size on disk of the model that is actually in use, when it can be measured.
    pub installed_bytes: Option<u64>,
    /// 3.1.0 (21.3): a file with this model's name exists but is incomplete / not a whisper.cpp model — shown as an error, never as installed.
    pub corrupt: bool,
    /// 3.1.0 (21.2): a transcription is running with this model right now — it can't be removed until it finishes.
    pub in_use: bool,
    /// 3.1.0 (21.2): a download of this model is in progress.
    pub downloading: bool,
}

/// Model currently opened by a running transcription (desktop). Removal is refused while it is set.
static ACTIVE_MODEL: Mutex<Option<String>> = Mutex::new(None);
/// Downloads in progress: (model id, cancel requested).
static DOWNLOADS: Mutex<Vec<(String, bool)>> = Mutex::new(Vec::new());

fn model_in_use(id: &str) -> bool {
    ACTIVE_MODEL.lock().map(|g| g.as_deref() == Some(id)).unwrap_or(false)
}
fn model_downloading(id: &str) -> bool {
    DOWNLOADS.lock().map(|g| g.iter().any(|(m, _)| m == id)).unwrap_or(false)
}

/// Registers a download for its lifetime; the entry is removed on every exit path (success, error, cancel).
struct DownloadGuard(String);
impl DownloadGuard {
    fn start(id: &str) -> Option<DownloadGuard> {
        let mut g = DOWNLOADS.lock().ok()?;
        if g.iter().any(|(m, _)| m == id) { return None; }
        g.push((id.to_string(), false));
        Some(DownloadGuard(id.to_string()))
    }
    fn cancelled(&self) -> bool {
        DOWNLOADS.lock().map(|g| g.iter().any(|(m, c)| *m == self.0 && *c)).unwrap_or(false)
    }
}
impl Drop for DownloadGuard {
    fn drop(&mut self) {
        if let Ok(mut g) = DOWNLOADS.lock() { g.retain(|(m, _)| *m != self.0); }
    }
}

const MODELS: &[(&str, u32)] = &[
    ("tiny", 75), ("tiny.en", 75), ("base", 142), ("base.en", 142), ("small", 466), ("small.en", 466),
    ("medium", 1500), ("medium.en", 1500), ("large-v1", 2900), ("large-v2", 2900), ("large-v3", 2900), ("large-v3-turbo", 1600),
];

fn model_file(id: &str) -> String { format!("ggml-{id}.bin") }

/// 3.1.0 (21.3): discovery is separate from packaging — a model bundled with the installer is found here only when it is present AND valid;
/// a lightweight build simply has none, and that is a normal state (the user downloads one in Settings).
fn bundled_model(app: &AppHandle, id: &str) -> Option<PathBuf> {
    let res = app.path().resource_dir().ok()?;
    [res.join("resources").join("models").join(model_file(id)), res.join("models").join(model_file(id))]
        .into_iter()
        .find(|p| is_real(p) && model_looks_valid(p))
}

/// The user-managed copy (writable app-data folder, filled by the Settings downloader / import).
fn managed_model_file(app: &AppHandle, id: &str) -> Option<PathBuf> {
    let p = app_dir(app, "models").ok()?.join(model_file(id));
    if p.is_file() { Some(p) } else { None }
}

fn model_path(app: &AppHandle, id: &str) -> Option<PathBuf> {
    if let Some(p) = managed_model_file(app, id) {
        if is_real(&p) && model_looks_valid(&p) { return Some(p); }
    }
    bundled_model(app, id)
}

#[tauri::command]
pub fn whisper_list_models(app: AppHandle) -> Result<Vec<ModelInfo>, String> {
    Ok(MODELS
        .iter()
        .map(|(id, mb)| {
            let path = model_path(&app, id);
            // A same-named managed file that is NOT usable (and no good copy elsewhere) is reported as damaged, never as installed.
            let corrupt = path.is_none() && managed_model_file(&app, id).is_some();
            ModelInfo {
                id: id.to_string(),
                file: model_file(id),
                approx_mb: *mb,
                installed: path.is_some(),
                bundled: bundled_model(&app, id).is_some(),
                english_only: id.ends_with(".en"),
                installed_bytes: path.as_ref().and_then(|p| fs::metadata(p).ok()).map(|m| m.len()),
                corrupt,
                in_use: model_in_use(id),
                downloading: model_downloading(id),
            }
        })
        .collect())
}

/// Streams the model from Hugging Face (ggerganov/whisper.cpp), emitting `whisper:progress` events.
#[tauri::command]
pub async fn whisper_download_model(app: AppHandle, id: String) -> Result<(), String> {
    use futures_util::StreamExt;
    if !MODELS.iter().any(|(m, _)| *m == id) { return Err("Unknown model.".into()); }
    // 21.6 (7): never download a second copy of a model that is already installed and valid.
    if model_path(&app, &id).is_some() {
        let _ = app.emit("whisper:progress", json!({ "id": id, "downloaded": 0, "total": 0, "done": true }));
        return Ok(());
    }
    let dl = DownloadGuard::start(&id).ok_or("That model is already downloading.")?;
    let dir = app_dir(&app, "models")?;
    let final_path = dir.join(model_file(&id));
    let part_path = dir.join(format!("{}.part", model_file(&id)));
    let url = format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{}", model_file(&id));

    let client = reqwest::Client::builder().connect_timeout(std::time::Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
    let response = client.get(&url).send().await.map_err(|e| format!("Download failed: {e}"))?;
    if !response.status().is_success() { return Err(format!("Hugging Face answered {}.", response.status())); }
    let total = response.content_length().unwrap_or(0);
    let mut file = fs::File::create(&part_path).map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let mut done: u64 = 0;
    let mut last_emit: u64 = 0;
    while let Some(chunk) = stream.next().await {
        if dl.cancelled() {
            drop(file);
            let _ = fs::remove_file(&part_path);
            return Err("Download cancelled.".into());
        }
        let chunk = chunk.map_err(|e| { let _ = fs::remove_file(&part_path); format!("Download interrupted: {e}") })?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        if done - last_emit > 512 * 1024 {
            last_emit = done;
            let _ = app.emit("whisper:progress", json!({ "id": id, "downloaded": done, "total": total }));
        }
    }
    drop(file);
    // 3.0.0 (IMP-09 / mobile-integrations §1.2): a truncated or wrong file handed to native whisper code can crash the whole app,
    // so prove the download is whole BEFORE it becomes a usable model: size matches, and it carries the ggml magic number.
    if total > 0 && done != total {
        let _ = fs::remove_file(&part_path);
        return Err(format!("The download stopped early ({done} of {total} bytes). Check your connection and try again."));
    }
    let mut magic = [0u8; 4];
    let magic_ok = fs::File::open(&part_path).and_then(|mut f| { use std::io::Read; f.read_exact(&mut magic) }).is_ok()
        && (&magic == b"lmgg" || &magic == b"ggml" || &magic == b"ggjt" || &magic == b"GGUF");
    if !magic_ok {
        let _ = fs::remove_file(&part_path);
        return Err("The downloaded file isn't a valid whisper model, so it was discarded. Try again.".into());
    }
    fs::rename(&part_path, &final_path).map_err(|e| e.to_string())?;
    let _ = app.emit("whisper:progress", json!({ "id": id, "downloaded": done, "total": total, "done": true }));
    Ok(())
}

/// For when a download fails: import a `ggml-*.bin` the user fetched themselves.
#[tauri::command]
pub fn whisper_import_model(app: AppHandle, source_path: String) -> Result<String, String> {
    let name = Path::new(&source_path).file_name().and_then(|n| n.to_str()).ok_or("Bad path.")?.to_string();
    if !(name.starts_with("ggml-") && name.ends_with(".bin")) {
        return Err("Pick a whisper.cpp model file named like ggml-tiny.bin.".into());
    }
    let dest = app_dir(&app, "models")?.join(&name);
    fs::copy(&source_path, &dest).map_err(|e| e.to_string())?;
    Ok(name.trim_start_matches("ggml-").trim_end_matches(".bin").to_string())
}

#[tauri::command]
pub fn whisper_delete_model(app: AppHandle, id: String) -> Result<(), String> {
    if !MODELS.iter().any(|(m, _)| *m == id) { return Err("Unknown model.".into()); }
    // 21.2: removal must never pull a model out from under a running transcription or an unfinished download.
    if model_in_use(&id) { return Err(format!("The “{id}” model is being used by a transcription right now. Remove it after that finishes.")); }
    if model_downloading(&id) { return Err(format!("The “{id}” model is downloading. Cancel the download first.")); }
    // 21.6: only this model's managed files (the file and any leftover partial download) — nothing else.
    let dir = app_dir(&app, "models")?;
    let p = dir.join(model_file(&id));
    if p.exists() { fs::remove_file(p).map_err(|e| e.to_string())?; }
    let part = dir.join(format!("{}.part", model_file(&id)));
    if part.exists() { let _ = fs::remove_file(part); }
    Ok(())
}

/// 3.1.0 (21.2): stop an in-progress model download; the partial file is discarded and any installed copy is left alone.
#[tauri::command]
pub fn whisper_cancel_download(id: String) {
    if let Ok(mut g) = DOWNLOADS.lock() {
        for (m, c) in g.iter_mut() { if *m == id { *c = true; } }
    }
}

#[derive(Serialize)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

// ------------------------------------------------------------------------------- whisper execution --

/// Only one transcription at a time (the model is hundreds of MB of RAM; a second click must not start a second run).
#[cfg(not(any(target_os = "android", target_os = "ios")))]
static WHISPER_BUSY: AtomicBool = AtomicBool::new(false);
static WHISPER_CANCEL: AtomicBool = AtomicBool::new(false);
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const WHISPER_TIMEOUT: Duration = Duration::from_secs(45 * 60);

#[cfg(not(any(target_os = "android", target_os = "ios")))]
struct BusyGuard;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
impl BusyGuard {
    fn acquire() -> Option<BusyGuard> {
        WHISPER_BUSY.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).ok().map(|_| {
            WHISPER_CANCEL.store(false, Ordering::SeqCst);
            BusyGuard
        })
    }
}
#[cfg(not(any(target_os = "android", target_os = "ios")))]
impl Drop for BusyGuard {
    fn drop(&mut self) {
        if let Ok(mut g) = ACTIVE_MODEL.lock() { *g = None; }
        WHISPER_BUSY.store(false, Ordering::SeqCst);
    }
}

enum RunFail {
    Spawn(String),
    Cancelled,
    TimedOut,
}

/// Like `run`, but with a working directory, extra PATH entries (for DLL lookup), a timeout and cancellation.
fn run_ext(path: &Path, args: &[String], cwd: Option<&Path>, extra_path: &[PathBuf], cancel: Option<&AtomicBool>, timeout: Duration) -> Result<CmdOutput, RunFail> {
    let mut cmd = Command::new(path);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(dir) = cwd { cmd.current_dir(dir); }
    if !extra_path.is_empty() {
        let existing = std::env::var_os("PATH").unwrap_or_default();
        if let Ok(joined) = std::env::join_paths(extra_path.iter().cloned().chain(std::env::split_paths(&existing))) {
            cmd.env("PATH", joined);
        }
    }
    no_window(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| RunFail::Spawn(format!("{}: {e}", path.display())))?;
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let t_out = std::thread::spawn(move || { let mut b = Vec::new(); if let Some(p) = out_pipe.as_mut() { let _ = p.read_to_end(&mut b); } b });
    let t_err = std::thread::spawn(move || { let mut b = Vec::new(); if let Some(p) = err_pipe.as_mut() { let _ = p.read_to_end(&mut b); } b });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if cancel.map(|c| c.load(Ordering::SeqCst)).unwrap_or(false) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(RunFail::Cancelled);
                }
                if started.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(RunFail::TimedOut);
                }
                std::thread::sleep(Duration::from_millis(120));
            }
            Err(e) => return Err(RunFail::Spawn(e.to_string())),
        }
    };
    Ok(CmdOutput {
        code: status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&t_out.join().unwrap_or_default()).to_string(),
        stderr: String::from_utf8_lossy(&t_err.join().unwrap_or_default()).to_string(),
    })
}

/// Directories searched for whisper's companion DLLs / shared libraries. A *shared* whisper.cpp build (the official
/// Windows zip) cannot start without them, and Tauri only copies the sidecar .exe — never its DLLs — next to the app.
fn whisper_lib_dirs(app: &AppHandle, cli: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut push = |p: PathBuf| { if p.is_dir() && !dirs.contains(&p) { dirs.push(p); } };
    if let Some(parent) = cli.parent() { push(parent.to_path_buf()); }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() { push(parent.to_path_buf()); push(parent.join("whisper-libs")); }
    }
    if let Ok(res) = app.path().resource_dir() {
        for sub in ["whisper-libs", "resources/whisper-libs", "binaries", "resources/binaries"] { push(res.join(sub)); }
    }
    if let Ok(dir) = app_dir(app, "tools") { push(dir); }
    // `tauri dev` runs straight from the repo, where the loose DLLs sit in src-tauri/binaries.
    #[cfg(debug_assertions)]
    push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries"));
    dirs
}

/// A shared (DLL) build of whisper-cli is ~0.5 MB; a static build is several MB. Catch "DLL build without its DLLs" up front.
fn whisper_preflight_cli(cli: &Path, libs: &[PathBuf]) -> Option<String> {
    if !is_real(cli) {
        return Some("Generating lyrics isn't set up in this build. Check Settings → Plug-ins & Tools.".into());
    }
    if cfg!(windows) {
        let size = fs::metadata(cli).map(|m| m.len()).unwrap_or(0);
        let has_whisper_dll = libs.iter().any(|d| is_real(&d.join("whisper.dll")));
        if size < 1_500_000 && !has_whisper_dll {
            return Some("Lyrics generation is missing some of its supporting files. Reinstall the app, or check Settings → Plug-ins & Tools.".into());
        }
    }
    None
}

/// Strip anything that identifies the machine/user from text we hand to the UI.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn sanitize(app: &AppHandle, text: &str) -> String {
    let mut t = text.to_string();
    for p in [app.path().home_dir().ok(), app.path().app_data_dir().ok()].into_iter().flatten() {
        let needle = p.to_string_lossy().to_string();
        if !needle.is_empty() { t = t.replace(&needle, "…"); }
    }
    t.chars().take(300).collect()
}

/// Turn "process died with code N" into something a person can act on. `unknown error` is never produced.
fn describe_exit(code: i32, stderr: &str, stdout: &str) -> String {
    let tail = |s: &str| s.lines().map(str::trim).filter(|l| !l.is_empty()).rev().take(2).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" · ");
    let detail = { let e = tail(stderr); if e.is_empty() { tail(stdout) } else { e } };
    let hex = format!("0x{:08X}", code as u32);
    let known = match code as u32 {
        0xC000_0135 => Some("whisper-cli couldn't start because a required DLL (whisper.dll / ggml*.dll) is missing. Use a static build (`pnpm sidecars:whisper`) or keep the DLLs with the app."),
        0xC000_007B => Some("whisper-cli couldn't start: it (or one of its DLLs) is built for a different CPU architecture."),
        0xC000_0139 | 0xC000_0142 => Some("whisper-cli couldn't start: a bundled DLL is the wrong version."),
        0xC000_001D => Some("whisper-cli crashed: this CPU lacks an instruction the binary was built for. Import a build compiled for your CPU."),
        0xC000_0005 | 0xC000_0409 => Some("Lyrics generation crashed — the speech model file may be damaged. Delete and re-download it in Settings → Plug-ins & Tools."),
        _ => None,
    };
    match (known, detail.is_empty()) {
        (Some(k), true) => format!("{k} (exit {hex})"),
        (Some(k), false) => format!("{k} (exit {hex}) — {detail}"),
        (None, false) => format!("Generating lyrics stopped unexpectedly (code {code}) — {detail}"),
        (None, true) if code < 0 => format!("Generating lyrics was stopped by the system before it finished (code {code}). It may have run out of memory — try a smaller speech model in Settings → Plug-ins & Tools."),
        (None, true) => format!("Generating lyrics ended without a result (code {code}). Check the speech model in Settings → Plug-ins & Tools."),
    }
}

/// ggml models start with the magic "ggml" (little-endian "lmgg"); newer ones with "GGUF".
fn model_looks_valid(p: &Path) -> bool {
    let mut magic = [0u8; 4];
    fs::File::open(p).and_then(|mut f| f.read_exact(&mut magic)).is_ok() && (&magic == b"lmgg" || &magic == b"ggml" || &magic == b"ggjt" || &magic == b"GGUF")
}

#[tauri::command]
pub fn whisper_cancel() {
    WHISPER_CANCEL.store(true, Ordering::SeqCst);
}

/// Speech-to-text for lyrics/captions. Audio is decoded + resampled to 16 kHz mono WAV in Rust first, so any format
/// the app plays (mp3, flac, m4a, aac, ogg, wav) works; `translate` asks whisper to translate to English (offline).
/// Desktop only — there is no whisper-cli for Android/iOS, and we say so instead of failing obscurely.
/// 3.0.0: absolute path of an installed, valid model — lets the mobile native whisper bridge open it. Errors say what to do.
#[tauri::command]
pub async fn whisper_model_path(app: AppHandle, id: String) -> Result<String, String> {
    let path = model_path(&app, &id).ok_or_else(|| format!("The “{id}” model isn't installed. Download it in Settings → Plug-ins & Tools."))?;
    if !model_looks_valid(&path) {
        return Err(format!("The “{id}” model file is damaged. Delete it and download it again in Settings → Plug-ins & Tools."));
    }
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn whisper_transcribe(app: AppHandle, audio_path: String, model_id: String, language: Option<String>, translate: bool) -> Result<Vec<Segment>, String> {
    let guard = BusyGuard::acquire().ok_or("A transcription is already running — wait for it to finish or cancel it.")?;

    // ---- preflight: every failure here names exactly what is wrong ----
    if !Path::new(&audio_path).is_file() {
        return Err("The audio file couldn't be found. It may have been moved, renamed or sit on a disconnected drive.".into());
    }
    let model = model_path(&app, &model_id).ok_or_else(|| format!("The “{model_id}” model isn't installed. Download or import it in Settings → Plug-ins & Tools."))?;
    if let Ok(mut g) = ACTIVE_MODEL.lock() { *g = Some(model_id.clone()); } // cleared by the guard's Drop
    if !model_looks_valid(&model) {
        return Err(format!("The “{model_id}” model file is damaged or isn't a valid speech model. Remove it and download it again in Settings → Plug-ins & Tools."));
    }
    let (cli, _) = locate(&app, "whisper-cli");
    let libs = whisper_lib_dirs(&app, &cli);
    if let Some(why) = whisper_preflight_cli(&cli, &libs) { return Err(why); }
    // Each run gets its own scratch folder (no clash with another run, nothing stale to read back), always cleaned up.
    let job = app_dir(&app, "tmp")?.join(format!("whisper-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    fs::create_dir_all(&job).map_err(|e| format!("Couldn't create a scratch folder for transcription: {e}"))?;

    let app2 = app.clone();
    let job2 = job.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<Segment>, String> {
        let _guard = guard; // held until the work finishes, even if the UI navigates away
        let wav = job2.join("input.wav");
        crate::audio_tools::decode_to_wav_16k(&audio_path, &wav).map_err(|e| format!("Couldn't read this audio file ({e}). The format may be unsupported or the file corrupt."))?;
        let out_base = job2.join("out");

        let mut args: Vec<String> = vec![
            "-m".into(), model.to_string_lossy().to_string(),
            "-f".into(), wav.to_string_lossy().to_string(),
            "-oj".into(), "-of".into(), out_base.to_string_lossy().to_string(), "-np".into(),
            "-l".into(), language.filter(|l| !l.is_empty()).unwrap_or_else(|| "auto".into()),
        ];
        if translate { args.push("-tr".into()); }

        let out = match run_ext(&cli, &args, cli.parent(), &libs, Some(&WHISPER_CANCEL), WHISPER_TIMEOUT) {
            Ok(o) => o,
            Err(RunFail::Cancelled) => return Err("Transcription was cancelled.".into()),
            Err(RunFail::TimedOut) => return Err("Transcription took longer than 45 minutes and was stopped. Try a smaller model.".into()),
            Err(RunFail::Spawn(e)) => return Err(format!("Generating lyrics couldn't be started ({}). Check Settings → Plug-ins & Tools.", sanitize(&app2, &e))),
        };
        #[cfg(debug_assertions)]
        eprintln!("[whisper] exit={} stdout={:?} stderr={:?}", out.code, out.stdout.chars().take(600).collect::<String>(), out.stderr.chars().take(600).collect::<String>());
        if out.code != 0 { return Err(sanitize(&app2, &describe_exit(out.code, &out.stderr, &out.stdout))); }

        let json_path = job2.join("out.json");
        let raw = fs::read_to_string(&json_path).map_err(|_| "whisper-cli finished but wrote no transcript. The audio may be silent or too short.".to_string())?;
        let json: serde_json::Value = serde_json::from_str(&raw).map_err(|_| "whisper-cli wrote a transcript that couldn't be read.".to_string())?;
        let segments: Vec<Segment> = json["transcription"].as_array().cloned().unwrap_or_default()
            .iter()
            .filter_map(|s| {
                let text = s["text"].as_str()?.trim().to_string();
                if text.is_empty() { return None; }
                Some(Segment {
                    start: s["offsets"]["from"].as_f64().unwrap_or(0.0) / 1000.0,
                    end: s["offsets"]["to"].as_f64().unwrap_or(0.0) / 1000.0,
                    text,
                })
            })
            .collect();
        // Never hand back an empty transcript as if it were a success — callers would save blank lyrics.
        if segments.is_empty() { return Err("No speech was detected in this track.".into()); }
        Ok(segments)
    })
    .await
    .map_err(|e| format!("Transcription task failed: {e}"));
    let _ = fs::remove_dir_all(&job);
    result?
}

/// 3.0.0: the whisper.cpp EXECUTABLE is desktop-only. Mobile transcribes through the native library add-on instead
/// (src/lib/whisper.ts -> window.BMNative), so no process-spawning transcription code is compiled into mobile builds.
#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
// Mobile stub: same signature as the desktop runner (transcription uses the native speech library there); the arguments are intentionally unused.
#[allow(unused_variables)]
pub async fn whisper_transcribe(audio_path: String, model_id: String, language: Option<String>, translate: bool) -> Result<Vec<Segment>, String> {
    Err("On mobile, transcription runs through the built-in speech library, not this desktop runner.".into())
}

/// ffmpeg is NOT bundled (size/licensing); the Format Converter uses it when present on PATH or imported.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn ffmpeg_run(app: AppHandle, args: Vec<String>) -> Result<CmdOutput, String> {
    let (path, _) = locate(&app, "ffmpeg");
    tauri::async_runtime::spawn_blocking(move || run(&path, &args).map_err(|_| "ffmpeg isn't installed. Import it in Settings → Plug-ins & Tools, or install it on your PATH.".to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// 3.0.0 (IMP-09): on Android/iOS this tool is not compiled in at all — no process spawning, no bundled binary — only this stub that
/// answers with a clear message. (Hiding the button is not enough for store review; the code itself is excluded from the build.)
#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
// Mobile stub: same signature as the desktop runner (conversion uses the native FFmpeg add-on there); args are intentionally unused.
#[allow(unused_variables)]
pub async fn ffmpeg_run(args: Vec<String>) -> Result<CmdOutput, String> {
    Err("On mobile, audio conversion uses the built-in FFmpeg add-on, not this desktop runner.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_dll_exit_code_is_explained_not_unknown() {
        // STATUS_DLL_NOT_FOUND with empty stderr/stdout was the original "whisper-cli failed: unknown error".
        let msg = describe_exit(0xC000_0135u32 as i32, "", "");
        assert!(msg.contains("DLL"), "{msg}");
        assert!(!msg.to_lowercase().contains("unknown error"));
    }

    #[test]
    fn other_failures_always_say_something_actionable() {
        assert!(describe_exit(0xC000_007Bu32 as i32, "", "").contains("architecture"));
        assert!(describe_exit(3, "", "").contains("exited with code 3"));
        assert!(describe_exit(2, "error: failed to load model", "").contains("failed to load model"));
        assert!(describe_exit(-1, "", "").contains("stopped by the system"));
        // stderr wins over stdout, and only the last lines are kept.
        let msg = describe_exit(1, "a\nb\nc\nd", "ignored");
        assert!(msg.contains("c · d") && !msg.contains("ignored"), "{msg}");
    }

    #[test]
    fn model_magic_is_checked() {
        let dir = std::env::temp_dir().join(format!("bm-model-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let good = dir.join("ggml-tiny.bin");
        fs::write(&good, b"lmggrest-of-model").unwrap();
        let bad = dir.join("ggml-bad.bin");
        fs::write(&bad, b"<html>404</html>").unwrap(); // what a failed download page looks like
        assert!(model_looks_valid(&good));
        assert!(!model_looks_valid(&bad));
        assert!(!model_looks_valid(&dir.join("missing.bin")));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn shared_whisper_build_without_dlls_is_caught_before_running() {
        let dir = std::env::temp_dir().join(format!("bm-cli-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let cli = dir.join(exe_name("whisper-cli"));
        fs::write(&cli, vec![0u8; 480_000]).unwrap(); // the size of the shared-DLL whisper-cli.exe from the report
        let why = whisper_preflight_cli(&cli, &[dir.clone()]);
        if cfg!(windows) {
            assert!(why.unwrap().contains("whisper.dll"));
        } else {
            assert!(why.is_none());
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
