//! Shows a file in the desktop's file manager (Linux): the standard FileManager1 D-Bus call selects the file in
//! whichever file manager answers it; without one the folder is opened with xdg-open instead.

use std::path::Path;
use std::process::{Command, Stdio};

/// `file://` URI of an absolute path, percent-encoded as D-Bus file managers expect.
pub fn file_uri(path: &Path) -> String {
    use std::os::unix::ffi::OsStrExt;
    let mut out = String::from("file://");
    for &b in path.as_os_str().as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Arguments of the `dbus-send` call that asks the file manager to show (select) the file.
pub fn dbus_args(uri: &str) -> Vec<String> {
    [
        "--session",
        "--print-reply",
        "--dest=org.freedesktop.FileManager1",
        "--type=method_call",
        "/org/freedesktop/FileManager1",
        "org.freedesktop.FileManager1.ShowItems",
    ]
    .iter()
    .map(|s| s.to_string())
    .chain([format!("array:string:{uri}"), "string:".to_string()])
    .collect()
}

pub fn reveal(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("{} does not exist (any more)", path.display()));
    }
    let path = path.canonicalize().map_err(|e| format!("{}: {e}", path.display()))?;
    let shown = Command::new("dbus-send")
        .args(dbus_args(&file_uri(&path)))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false); // dbus-send missing is the same as no file manager answering
    if shown {
        return Ok(());
    }
    let dir = path.parent().ok_or_else(|| format!("{} has no folder", path.display()))?;
    Command::new("xdg-open")
        .arg(dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("no file manager answered over D-Bus and xdg-open failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uri_encodes_everything_but_unreserved_and_slash() {
        assert_eq!(file_uri(Path::new("/home/a b/ü#1.rs")), "file:///home/a%20b/%C3%BC%231.rs");
        assert_eq!(file_uri(Path::new("/x/y-z_1.~a")), "file:///x/y-z_1.~a");
    }

    #[test]
    fn dbus_call_selects_the_file() {
        let a = dbus_args("file:///a%20b");
        assert!(a.contains(&"--dest=org.freedesktop.FileManager1".to_string()));
        assert_eq!(&a[a.len() - 2..], ["array:string:file:///a%20b", "string:"]);
    }

    #[test]
    fn missing_file_is_an_error() {
        assert!(reveal(Path::new("/definitely/not/here.txt")).unwrap_err().contains("does not exist"));
    }
}
