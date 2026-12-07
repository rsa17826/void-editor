#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn write_text(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("{path}: {e}"))
}

#[derive(serde::Serialize)]
struct LaunchPath {
    path: String,
    is_dir: bool,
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

/// A PNG file as a data: URL.
#[tauri::command]
fn read_data_url(path: String) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let bytes = std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
}

/// Every file under `root` (relative paths); folders named in `skip` are not entered.
#[tauri::command]
fn list_files(root: String, skip: Vec<String>) -> Result<Vec<String>, String> {
    const MAX: usize = 50_000;
    let root_path = std::path::PathBuf::from(&root);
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![read_text, write_text, run_formatter, list_files, launch_paths, read_text_if_exists, read_data_url])
        .run(tauri::generate_context!())
        .expect("error while running void-editor");
}
