//! Opening files from a terminal inside the editor: `e file1 file2` hands the files to the editor that owns that
//! terminal, over a unix socket, instead of starting another window.

use std::ffi::OsStr;
use std::io::{Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};

/// Set in the environment of the editor's terminals: the socket of the editor that owns them.
pub const ENV: &str = "VOID_EDITOR_SOCKET";

/// Most a client may send; a batch of paths is far smaller.
const MAX_MESSAGE: u64 = 1 << 20;

/// This process's socket: one per editor window process.
pub fn socket_path() -> PathBuf {
    let dir = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    dir.join(format!("void-editor-{}.sock", std::process::id()))
}

/// Accept files sent by `forward_files`. `on_files` runs on a background thread, once per batch.
pub fn listen(path: &Path, on_files: impl Fn(Vec<String>) + Send + 'static) -> std::io::Result<()> {
    // Only a socket left by an earlier process with this id can be in the way.
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let listener = UnixListener::bind(path)?;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    std::thread::spawn(move || {
        for conn in listener.incoming() {
            let mut bytes = Vec::new();
            let received = conn.and_then(|c| c.take(MAX_MESSAGE).read_to_end(&mut bytes));
            if let Err(e) = received {
                eprintln!("void-editor: receiving files from a terminal failed: {e}");
                continue;
            }
            let paths: Vec<String> = bytes
                .split(|b| *b == 0)
                .filter(|p| !p.is_empty())
                .map(|p| String::from_utf8_lossy(p).into_owned())
                .collect();
            if !paths.is_empty() {
                on_files(paths);
            }
        }
    });
    Ok(())
}

/// Remove the socket file when the editor exits.
pub fn cleanup(path: &Path) {
    if let Err(e) = std::fs::remove_file(path) {
        eprintln!("void-editor: could not remove {}: {e}", path.display());
    }
}

/// For a process started with `args` from a terminal whose editor listens on `socket` (the `ENV` variable):
/// when there is nothing to open but existing files, send them to that editor.
/// Ok(true): sent, nothing more to do. Ok(false): not such a start, so open a window as usual.
/// Err: the editor that owns the terminal cannot be reached.
pub fn forward_files(socket: Option<&OsStr>, args: &[String]) -> Result<bool, String> {
    let Some(socket) = socket else { return Ok(false) };
    let args: Vec<&String> = args.iter().filter(|a| !a.starts_with('-')).collect();
    if args.is_empty() {
        return Ok(false);
    }
    let mut message = Vec::new();
    for arg in args {
        match std::fs::canonicalize(arg) {
            Ok(path) if path.is_file() => {
                message.extend_from_slice(path.as_os_str().as_bytes());
                message.push(0);
            }
            // A folder is a workspace and gets a window of its own; a missing file is reported by the normal start.
            _ => return Ok(false),
        }
    }
    let mut conn = UnixStream::connect(socket)
        .map_err(|e| format!("the editor owning this terminal is not reachable ({}): {e}", Path::new(socket).display()))?;
    conn.write_all(&message).map_err(|e| format!("sending files to the editor failed: {e}"))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("void-handoff-test-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn files_reach_the_listening_editor() {
        let dir = scratch("send");
        let (a, b) = (dir.join("a.py"), dir.join("sub dir/b c.py"));
        std::fs::create_dir_all(b.parent().unwrap()).unwrap();
        std::fs::write(&a, "").unwrap();
        std::fs::write(&b, "").unwrap();
        let sock = dir.join("s.sock");
        let (tx, rx) = mpsc::channel();
        listen(&sock, move |p| tx.send(p).unwrap()).unwrap();
        // relative paths, a "./" prefix and a flag: all resolved to absolute paths, flag skipped
        let rel = |p: &Path| p.to_string_lossy().into_owned();
        let sent = forward_files(Some(sock.as_os_str()), &args(&["-x", &rel(&a), &format!("{}/./sub dir/b c.py", dir.display())]));
        assert_eq!(sent, Ok(true));
        let got = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(got, vec![a.canonicalize().unwrap().to_string_lossy().into_owned(), b.canonicalize().unwrap().to_string_lossy().into_owned()]);
        assert_eq!(std::fs::metadata(&sock).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn only_existing_files_are_forwarded() {
        let dir = scratch("kinds");
        let file = dir.join("f.txt");
        std::fs::write(&file, "").unwrap();
        // No listener: if anything tried to connect this would be an Err, so Ok(false) proves nothing was sent.
        let sock = dir.join("nobody.sock");
        let s = Some(sock.as_os_str());
        let f = file.to_string_lossy().into_owned();
        let d = dir.to_string_lossy().into_owned();
        assert_eq!(forward_files(s, &args(&[&d])), Ok(false), "a folder opens its own window");
        assert_eq!(forward_files(s, &args(&[&f, &d])), Ok(false), "a folder among the files too");
        assert_eq!(forward_files(s, &args(&[&f, "/does/not/exist"])), Ok(false), "a missing file goes to the normal start");
        assert_eq!(forward_files(s, &args(&[])), Ok(false), "nothing to open");
        assert_eq!(forward_files(s, &args(&["--flag"])), Ok(false), "only flags");
        assert_eq!(forward_files(None, &args(&[&f])), Ok(false), "not started from an editor terminal");
    }

    #[test]
    fn an_editor_that_is_gone_is_an_error() {
        let dir = scratch("gone");
        let file = dir.join("f.txt");
        std::fs::write(&file, "").unwrap();
        let sock = dir.join("gone.sock");
        drop(UnixListener::bind(&sock).unwrap()); // the socket file stays behind, nobody listens
        let err = forward_files(Some(sock.as_os_str()), &args(&[&file.to_string_lossy()])).unwrap_err();
        assert!(err.contains("not reachable"), "{err}");
    }

    #[test]
    fn a_stale_socket_file_is_replaced_and_cleanup_removes_it() {
        let dir = scratch("stale");
        let sock = dir.join("s.sock");
        drop(UnixListener::bind(&sock).unwrap());
        listen(&sock, |_| {}).unwrap();
        assert!(UnixStream::connect(&sock).is_ok());
        cleanup(&sock);
        assert!(!sock.exists());
    }
}
