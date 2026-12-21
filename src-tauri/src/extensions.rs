//! 3.1.0 (Part VIII §8.11, 8.14) — RavenSyntha host services: extension storage and controlled process execution.
//!
//! Storage lives in the per-user app-data directory (`<app data>/extensions/<id>/`), never in the install directory and never next to the
//! bundled tools. The front end can only touch two fixed file names per extension, ids are strictly validated, and nothing here ever
//! interprets a path supplied by an extension.
//!
//! Execution: `ext_exec` starts ONE program by bare name with an argument LIST — no shell, so there is nothing to inject into. Output is
//! capped, a timeout kills the process, and it never blocks the UI thread (the command is async + spawn_blocking). The caller (the Hook
//! Portal) has already checked the extension's declared and user-approved programs; this layer re-validates independently.
//! Desktop only: mobile gets stubs, so process spawning is not compiled in on Android/iOS.

use serde::Serialize;

#[derive(Serialize)]
pub struct ExecOut {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

#[derive(Serialize)]
pub struct FetchOut {
    pub status: u16,
    pub ok: bool,
    pub text: String,
}

#[cfg(desktop)]
mod imp {
    use super::{ExecOut, FetchOut};
    use std::fs;
    use std::io::Read;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};
    use std::thread;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};

    const MAX_FILE: usize = 26 * 1024 * 1024;
    const MAX_OUT: usize = 1024 * 1024;
    const FILES: [&str; 2] = ["package.raven", "state.json"];

    fn valid_id(id: &str) -> bool {
        let b = id.as_bytes();
        (3..=64).contains(&b.len())
            && !id.contains("..")
            && b[0].is_ascii_alphanumeric()
            && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'.' || *c == b'-')
    }

    fn root(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("extensions");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }

    fn ext_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
        if !valid_id(id) {
            return Err("Invalid extension id.".into());
        }
        Ok(root(app)?.join(id))
    }

    const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    fn b64_encode(data: &[u8]) -> String {
        let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
        for chunk in data.chunks(3) {
            let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
            out.push(B64[(n >> 18) as usize & 63] as char);
            out.push(B64[(n >> 12) as usize & 63] as char);
            out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
            out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
        }
        out
    }

    fn b64_decode(text: &str) -> Result<Vec<u8>, String> {
        let mut out = Vec::with_capacity(text.len() / 4 * 3);
        let mut buf = 0u32;
        let mut bits = 0u32;
        for c in text.bytes() {
            let v = match c {
                b'A'..=b'Z' => c - b'A',
                b'a'..=b'z' => c - b'a' + 26,
                b'0'..=b'9' => c - b'0' + 52,
                b'+' => 62,
                b'/' => 63,
                b'=' | b'\n' | b'\r' => continue,
                _ => return Err("Invalid data.".into()),
            } as u32;
            buf = (buf << 6) | v;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push((buf >> bits) as u8);
                buf &= (1 << bits) - 1;
            }
        }
        Ok(out)
    }

    pub fn put(app: &AppHandle, id: &str, name: &str, data_b64: &str) -> Result<(), String> {
        if !FILES.contains(&name) {
            return Err("That file name isn't allowed.".into());
        }
        let data = b64_decode(data_b64)?;
        if data.len() > MAX_FILE {
            return Err("That file is too large.".into());
        }
        let dir = ext_dir(app, id)?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // Write to a temp name first so a crash mid-write can't leave a half-written package behind.
        let tmp = dir.join(format!("{name}.tmp"));
        fs::write(&tmp, data).map_err(|e| e.to_string())?;
        fs::rename(&tmp, dir.join(name)).map_err(|e| e.to_string())
    }

    pub fn get(app: &AppHandle, id: &str, name: &str) -> Result<Option<String>, String> {
        if !FILES.contains(&name) {
            return Err("That file name isn't allowed.".into());
        }
        let path = ext_dir(app, id)?.join(name);
        if !path.is_file() {
            return Ok(None);
        }
        fs::read(&path).map(|b| Some(b64_encode(&b))).map_err(|e| e.to_string())
    }

    pub fn list(app: &AppHandle) -> Result<Vec<String>, String> {
        let mut ids: Vec<String> = fs::read_dir(root(app)?)
            .map_err(|e| e.to_string())?
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| valid_id(n))
            .collect();
        ids.sort();
        Ok(ids)
    }

    pub fn remove(app: &AppHandle, id: &str) -> Result<(), String> {
        let dir = ext_dir(app, id)?;
        if dir.is_dir() {
            fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn dir_display(app: &AppHandle) -> Result<String, String> {
        Ok(root(app)?.to_string_lossy().to_string())
    }

    fn valid_program(p: &str) -> bool {
        let b = p.as_bytes();
        !b.is_empty() && b.len() <= 64 && b[0].is_ascii_alphanumeric() && b.iter().all(|c| c.is_ascii_alphanumeric() || matches!(*c, b'.' | b'_' | b'+' | b'-'))
    }

    fn drain<R: Read + Send + 'static>(mut r: R) -> thread::JoinHandle<String> {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let mut chunk = [0u8; 8192];
            loop {
                match r.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if buf.len() < MAX_OUT {
                            let take = n.min(MAX_OUT - buf.len());
                            buf.extend_from_slice(&chunk[..take]);
                        } // beyond the cap we keep reading (so the child never blocks on a full pipe) but drop the bytes
                    }
                }
            }
            String::from_utf8_lossy(&buf).to_string()
        })
    }

    fn host_allowed(u: &reqwest::Url, allowed: &[String]) -> bool {
        u.scheme() == "https"
            && u.host_str()
                .map(|h| {
                    let h = h.to_ascii_lowercase();
                    allowed.iter().any(|a| h == *a || h.ends_with(&format!(".{a}")))
                })
                .unwrap_or(false)
    }

    /// HTTPS only, only to hosts the extension declared AND the user approved, redirects only to those same hosts, size- and time-capped.
    pub async fn fetch(url: String, method: String, headers: Vec<(String, String)>, body: Option<String>, allowed: Vec<String>, timeout_ms: u64) -> Result<FetchOut, String> {
        let parsed = reqwest::Url::parse(&url).map_err(|_| "That isn't a valid URL.".to_string())?;
        if !host_allowed(&parsed, &allowed) {
            return Err("That host isn't allowed for this extension.".into());
        }
        let for_redirects = allowed.clone();
        let policy = reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() > 3 {
                attempt.error("Too many redirects.")
            } else if host_allowed(attempt.url(), &for_redirects) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        });
        let client = reqwest::Client::builder()
            .redirect(policy)
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_millis(timeout_ms.clamp(1000, 60_000)))
            .build()
            .map_err(|e| e.to_string())?;
        let mut req = if method.eq_ignore_ascii_case("POST") { client.post(parsed) } else { client.get(parsed) };
        for (k, v) in headers.into_iter().take(16) {
            req = req.header(k, v);
        }
        if let Some(b) = body {
            req = req.body(b);
        }
        let mut resp = req.send().await.map_err(|e| format!("The request failed: {e}"))?;
        let status = resp.status();
        let mut bytes: Vec<u8> = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
            if bytes.len() + chunk.len() > MAX_OUT {
                let room = MAX_OUT - bytes.len();
                bytes.extend_from_slice(&chunk[..room]);
                break;
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(FetchOut { status: status.as_u16(), ok: status.is_success(), text: String::from_utf8_lossy(&bytes).to_string() })
    }

    pub fn exec(app: &AppHandle, program: &str, args: &[String], timeout_ms: u64) -> Result<ExecOut, String> {
        if !valid_program(program) {
            return Err("That isn't a valid program name.".into());
        }
        if args.len() > 64 || args.iter().any(|a| a.len() > 4096 || a.contains('\0')) {
            return Err("Invalid arguments.".into());
        }
        // Bundled / imported tools resolve exactly as the rest of the app does; everything else is looked up on PATH by the OS.
        let bundled = matches!(program, "ffmpeg" | "yt-dlp" | "whisper-cli");
        let mut cmd = if bundled { Command::new(crate::tools::locate(app, program).0) } else { Command::new(program) };
        cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = cmd.spawn().map_err(|e| format!("Couldn't start {program}: {e}. Is it installed?"))?;
        let out = child.stdout.take().map(drain);
        let err = child.stderr.take().map(drain);
        let deadline = Instant::now() + Duration::from_millis(timeout_ms.clamp(1000, 600_000));
        let mut timed_out = false;
        let status = loop {
            match child.try_wait() {
                Ok(Some(s)) => break Some(s),
                Ok(None) => {
                    if Instant::now() >= deadline {
                        timed_out = true;
                        let _ = child.kill();
                        break child.wait().ok();
                    }
                    thread::sleep(Duration::from_millis(25));
                }
                Err(e) => return Err(e.to_string()),
            }
        };
        Ok(ExecOut {
            code: status.and_then(|s| s.code()),
            stdout: out.map(|h| h.join().unwrap_or_default()).unwrap_or_default(),
            stderr: err.map(|h| h.join().unwrap_or_default()).unwrap_or_default(),
            timed_out,
        })
    }
}

#[cfg(desktop)]
#[tauri::command]
pub fn ext_store_put(app: tauri::AppHandle, id: String, name: String, data: String) -> Result<(), String> {
    imp::put(&app, &id, &name, &data)
}
#[cfg(desktop)]
#[tauri::command]
pub fn ext_store_get(app: tauri::AppHandle, id: String, name: String) -> Result<Option<String>, String> {
    imp::get(&app, &id, &name)
}
#[cfg(desktop)]
#[tauri::command]
pub fn ext_store_list(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    imp::list(&app)
}
#[cfg(desktop)]
#[tauri::command]
pub fn ext_store_remove(app: tauri::AppHandle, id: String) -> Result<(), String> {
    imp::remove(&app, &id)
}
#[cfg(desktop)]
#[tauri::command]
pub fn ext_store_dir(app: tauri::AppHandle) -> Result<String, String> {
    imp::dir_display(&app)
}
#[cfg(desktop)]
#[tauri::command]
pub async fn ext_exec(app: tauri::AppHandle, program: String, args: Vec<String>, timeout_ms: u64) -> Result<ExecOut, String> {
    tauri::async_runtime::spawn_blocking(move || imp::exec(&app, &program, &args, timeout_ms)).await.map_err(|e| e.to_string())?
}

#[cfg(desktop)]
#[tauri::command]
pub async fn ext_fetch(url: String, method: String, headers: Vec<(String, String)>, body: Option<String>, allowed_hosts: Vec<String>, timeout_ms: u64) -> Result<FetchOut, String> {
    imp::fetch(url, method, headers, body, allowed_hosts, timeout_ms).await
}

// Mobile: extension packages are kept by the web layer (IndexedDB); process execution is not compiled in at all.
#[cfg(mobile)]
#[tauri::command]
pub fn ext_store_put(_id: String, _name: String, _data: String) -> Result<(), String> {
    Err("Desktop only.".into())
}
#[cfg(mobile)]
#[tauri::command]
pub fn ext_store_get(_id: String, _name: String) -> Result<Option<String>, String> {
    Ok(None)
}
#[cfg(mobile)]
#[tauri::command]
pub fn ext_store_list() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}
#[cfg(mobile)]
#[tauri::command]
pub fn ext_store_remove(_id: String) -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
pub fn ext_store_dir() -> Result<String, String> {
    Ok(String::new())
}
#[cfg(mobile)]
#[tauri::command]
pub async fn ext_exec(_program: String, _args: Vec<String>, _timeout_ms: u64) -> Result<ExecOut, String> {
    Err("Running programs isn't available on mobile.".into())
}
#[cfg(mobile)]
#[tauri::command]
pub async fn ext_fetch(_url: String, _method: String, _headers: Vec<(String, String)>, _body: Option<String>, _allowed_hosts: Vec<String>, _timeout_ms: u64) -> Result<FetchOut, String> {
    Err("Extension network access isn't available on mobile yet.".into())
}
