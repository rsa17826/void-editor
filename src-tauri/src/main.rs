#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod handoff;
mod reveal;

/// Where this editor listens for files handed over by `e` runs in its own terminals.
struct HandoffSocket(std::path::PathBuf);

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{path}: {e}"))?;
    }
    std::fs::write(&path, contents).map_err(|e| format!("{path}: {e}"))
}

/// Modification times (ms since the epoch) of files; None for a file that does not exist.
#[tauri::command]
fn file_mtimes(paths: Vec<String>) -> Result<Vec<Option<u64>>, String> {
    paths
        .iter()
        .map(|p| match std::fs::metadata(p) {
            Ok(m) => {
                let t = m.modified().map_err(|e| format!("{p}: {e}"))?;
                let ms = t.duration_since(std::time::UNIX_EPOCH).map_err(|e| format!("{p}: {e}"))?;
                Ok(Some(ms.as_millis() as u64))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("{p}: {e}")),
        })
        .collect()
}

#[derive(serde::Serialize)]
struct LaunchPath {
    path: String,
    is_dir: bool,
}

/// Shows a file in the desktop's file manager.
#[tauri::command]
async fn reveal_in_file_manager(path: String) -> Result<(), String> {
    reveal::reveal(std::path::Path::new(&path))
}

/// Files and folders given on the command line (flags starting with "-" are skipped).
#[tauri::command]
fn launch_paths() -> Result<Vec<LaunchPath>, String> {
    let mut out = Vec::new();
    for arg in std::env::args().skip(1) {
        if arg.starts_with('-') {
            continue;
        }
        let path = std::fs::canonicalize(&arg).map_err(|e| format!("{arg}: {e}"))?;
        out.push(LaunchPath {
            is_dir: path.is_dir(),
            path: path.to_string_lossy().into_owned(),
        });
    }
    Ok(out)
}

/// Contents of a file, or None when it does not exist.
#[tauri::command]
fn read_text_if_exists(path: String) -> Result<Option<String>, String> {
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{path}: {e}")),
    }
}

/// An image file as a data: URL.
#[tauri::command]
fn read_data_url(path: String) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let bytes = std::fs::read(&path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => format!("{path}: file not found"),
        _ => format!("{path}: {e}"),
    })?;
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return Err(format!("{path}: not a supported image (png, jpg, gif, webp, svg)")),
    };
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

/// Every file under `root` (relative paths); folders named in `skip` are not entered.
#[tauri::command]
fn list_files(root: String, skip: Vec<String>) -> Result<Vec<String>, String> {
    walk_files(&root, &skip)
}

#[derive(serde::Serialize)]
struct FileStamp {
    path: String,
    mtime: u64,
    size: u64,
}

/// `list_files` with each file's modification time and size, to tell which ones changed. Async: off the main thread.
#[tauri::command]
async fn scan_files(root: String, skip: Vec<String>) -> Result<Vec<FileStamp>, String> {
    let mut out = Vec::new();
    for path in walk_files(&root, &skip)? {
        let full = std::path::Path::new(&root).join(&path);
        let meta = match std::fs::metadata(&full) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue, // deleted since it was listed
            Err(e) => return Err(format!("{}: {e}", full.display())),
        };
        let modified = meta.modified().map_err(|e| format!("{}: {e}", full.display()))?;
        let since = modified.duration_since(std::time::UNIX_EPOCH).map_err(|e| format!("{}: {e}", full.display()))?;
        out.push(FileStamp { path, mtime: since.as_millis() as u64, size: meta.len() });
    }
    Ok(out)
}

#[derive(serde::Serialize)]
struct ReadResult {
    text: Option<String>,
    error: Option<String>,
}

/// Several files at once; one that cannot be read as text reports why and does not fail the others.
#[tauri::command]
async fn read_texts(paths: Vec<String>) -> Vec<ReadResult> {
    paths
        .into_iter()
        .map(|p| match read_text(p) {
            Ok(text) => ReadResult { text: Some(text), error: None },
            Err(error) => ReadResult { text: None, error: Some(error) },
        })
        .collect()
}

fn walk_files(root: &str, skip: &[String]) -> Result<Vec<String>, String> {
    const MAX: usize = 50_000;
    let root_path = std::path::PathBuf::from(root);
    let mut out = Vec::new();
    let mut stack = vec![root_path.clone()];
    while let Some(dir) = stack.pop() {
        let entries = std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        for entry in entries {
            let entry = entry.map_err(|e| format!("{}: {e}", dir.display()))?;
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            let kind = entry
                .file_type()
                .map_err(|e| format!("{}: {e}", path.display()))?;
            if kind.is_dir() {
                if !skip.contains(&name) {
                    stack.push(path);
                }
            } else if kind.is_file() {
                let rel = path
                    .strip_prefix(&root_path)
                    .map_err(|e| format!("{}: {e}", path.display()))?;
                out.push(rel.to_string_lossy().into_owned());
                if out.len() >= MAX {
                    return Err(format!("{root}: more than {MAX} files, open a smaller folder"));
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

/// Run an external formatter: `input` goes to its stdin, the formatted text comes back from stdout.
#[tauri::command]
fn run_formatter(program: String, args: Vec<String>, input: String) -> Result<String, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let mut child = Command::new(&program)
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("{program}: {e}"))?;
    let mut stdin = child.stdin.take().expect("stdin was piped");
    // Write on a thread so a large input cannot deadlock against the output pipe.
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let out = child
        .wait_with_output()
        .map_err(|e| format!("{program}: {e}"))?;
    let written = writer.join().expect("stdin writer thread panicked");
    if !out.status.success() {
        return Err(format!(
            "{program} failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    written.map_err(|e| format!("{program}: writing stdin: {e}"))?;
    String::from_utf8(out.stdout).map_err(|e| format!("{program}: output is not utf-8: {e}"))
}

// ---- Language servers (LSP over stdio) -----------------------------------------
struct LspServers(std::sync::Mutex<std::collections::HashMap<String, std::process::ChildStdin>>);

#[derive(Clone, serde::Serialize)]
struct LspMessage {
    id: String,
    message: String,
}

/// Start a language server; every message it sends is emitted as an "lsp-message" event.
#[tauri::command]
fn lsp_start(
    app: tauri::AppHandle,
    servers: tauri::State<LspServers>,
    id: String,
    program: String,
    args: Vec<String>,
    cwd: String,
) -> Result<(), String> {
    use std::io::{BufRead, Read};
    use std::process::{Command, Stdio};
    use tauri::Emitter;

    let mut child = Command::new(&program)
        .args(&args)
        .current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|e| format!("{program}: {e}"))?;
    let stdin = child.stdin.take().expect("stdin was piped");
    let stdout = child.stdout.take().expect("stdout was piped");
    servers.0.lock().unwrap().insert(id.clone(), stdin);
    std::thread::spawn(move || {
        let mut reader = std::io::BufReader::new(stdout);
        loop {
            let mut len: Option<usize> = None;
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => return,
                    Ok(_) => {}
                }
                let line = line.trim_end();
                if line.is_empty() {
                    break;
                }
                if let Some(v) = line.strip_prefix("Content-Length:") {
                    len = v.trim().parse().ok();
                }
            }
            let Some(len) = len else { return };
            let mut buf = vec![0u8; len];
            if reader.read_exact(&mut buf).is_err() {
                return;
            }
            let message = String::from_utf8_lossy(&buf).into_owned();
            let _ = app.emit("lsp-message", LspMessage { id: id.clone(), message });
        }
    });
    Ok(())
}

#[tauri::command]
fn lsp_send(servers: tauri::State<LspServers>, id: String, message: String) -> Result<(), String> {
    use std::io::Write;
    let mut map = servers.0.lock().unwrap();
    let stdin = map.get_mut(&id).ok_or(format!("language server {id} is not running"))?;
    write!(stdin, "Content-Length: {}\r\n\r\n{}", message.len(), message)
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("{id}: {e}"))
}

// ---- Terminals (PTY) ---------------------------------------------------------------
struct PtySession {
    master: Box<dyn portable_pty::MasterPty + Send>,
    writer: Box<dyn std::io::Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

struct Ptys(std::sync::Mutex<std::collections::HashMap<String, PtySession>>);

#[derive(Clone, serde::Serialize)]
struct PtyData {
    id: String,
    /// base64 of the raw bytes, so multi-byte characters split across reads survive.
    data: String,
}

#[derive(Clone, serde::Serialize)]
struct PtyExit {
    id: String,
}

#[tauri::command]
fn pty_open(
    app: tauri::AppHandle,
    ptys: tauri::State<Ptys>,
    socket: tauri::State<HandoffSocket>,
    id: String,
    cwd: String,
    rows: u16,
    cols: u16,
) -> Result<(), String> {
    use base64::Engine;
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    use std::io::Read;
    use tauri::Emitter;

    let pair = native_pty_system()
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;
    let shell = std::env::var("SHELL").map_err(|_| "SHELL is not set".to_string())?;
    let mut cmd = CommandBuilder::new(shell);
    cmd.env("TERM", "xterm-256color");
    cmd.env(handoff::ENV, &socket.0);
    if !cwd.is_empty() {
        cmd.cwd(cwd);
    }
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    ptys.0
        .lock()
        .unwrap()
        .insert(id.clone(), PtySession { master: pair.master, writer, child });
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let data = base64::engine::general_purpose::STANDARD.encode(&buf[..n]);
                    let _ = app.emit("pty-data", PtyData { id: id.clone(), data });
                }
            }
        }
        let _ = app.emit("pty-exit", PtyExit { id });
    });
    Ok(())
}

/// The clipboard's plain text. A file copied in a file manager also offers a file list, and the webview's own Ctrl+V
/// then gives the page no text at all, so the terminal asks GTK directly. Not async: GTK must be used on the main thread.
#[tauri::command]
fn clipboard_text() -> Result<String, String> {
    gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD)
        .wait_for_text()
        .map(String::from)
        .ok_or_else(|| "the clipboard holds no text".to_string())
}

#[tauri::command]
fn pty_write(ptys: tauri::State<Ptys>, id: String, data: String) -> Result<(), String> {
    use std::io::Write;
    let mut map = ptys.0.lock().unwrap();
    let s = map.get_mut(&id).ok_or(format!("terminal {id} is not running"))?;
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_resize(ptys: tauri::State<Ptys>, id: String, rows: u16, cols: u16) -> Result<(), String> {
    let map = ptys.0.lock().unwrap();
    let s = map.get(&id).ok_or(format!("terminal {id} is not running"))?;
    s.master
        .resize(portable_pty::PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_kill(ptys: tauri::State<Ptys>, id: String) -> Result<(), String> {
    let mut s = ptys
        .0
        .lock()
        .unwrap()
        .remove(&id)
        .ok_or(format!("terminal {id} is not running"))?;
    // The shell may already have exited (that is why we are cleaning up); killing it again is harmless.
    let _ = s.child.kill();
    Ok(())
}

/// NVIDIA on NixOS: without these WebKit loads no GPU driver and draws every frame on the CPU. Set here, before GTK
/// starts, so that the web process inherits them however the editor was launched. Other systems have no
/// /run/opengl-driver and find their driver by themselves.
fn use_nixos_gpu_driver() {
    let driver = std::path::Path::new("/run/opengl-driver");
    if !driver.exists() {
        return;
    }
    std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    std::env::set_var("__EGL_VENDOR_LIBRARY_DIRS", driver.join("share/glvnd/egl_vendor.d"));
    std::env::set_var("GBM_BACKENDS_PATH", driver.join("lib/gbm"));
    let mut libs = std::env::var_os("LD_LIBRARY_PATH").map(|v| std::env::split_paths(&v).collect::<Vec<_>>()).unwrap_or_default();
    libs.push(driver.join("lib"));
    std::env::set_var("LD_LIBRARY_PATH", std::env::join_paths(libs).expect("a path from LD_LIBRARY_PATH holds no ':'"));
}

fn main() {
    use_nixos_gpu_driver();
    let args: Vec<String> = std::env::args().skip(1).collect();
    match handoff::forward_files(std::env::var_os(handoff::ENV).as_deref(), &args) {
        Ok(true) => return,
        Ok(false) => {}
        Err(e) => eprintln!("void-editor: {e}; opening a new window instead"),
    }
    let socket_path = handoff::socket_path();
    let exit_path = socket_path.clone();
    tauri::Builder::default()
        .manage(LspServers(Default::default()))
        .manage(Ptys(Default::default()))
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            use tauri::{Emitter, Manager};
            let handle = app.handle().clone();
            handoff::listen(&socket_path, move |paths| {
                if let Err(e) = handle.emit("open-files", paths) {
                    eprintln!("void-editor: could not pass files to the window: {e}");
                }
                if let Some(w) = handle.get_webview_window("main") {
                    if let Err(e) = w.set_focus() {
                        eprintln!("void-editor: could not focus the window: {e}");
                    }
                }
            })?;
            app.manage(HandoffSocket(socket_path.clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![read_text, write_text, run_formatter, list_files, scan_files, read_texts, launch_paths, reveal_in_file_manager, read_text_if_exists, read_data_url, file_mtimes, lsp_start, lsp_send, pty_open, pty_write, pty_resize, pty_kill, clipboard_text])
        .build(tauri::generate_context!())
        .expect("error while building void-editor")
        .run(move |_, event| {
            if let tauri::RunEvent::Exit = event {
                handoff::cleanup(&exit_path);
            }
        });
}
