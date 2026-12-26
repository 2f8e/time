//! `self-update`: the parts that need the computer. What is asked, and which version is taken, is src/cli/update.js.
//! The system's own curl does the talking, so the program holds no network code and no certificates (DECISIONS 61).
//! A failure is `<code>|<text>`, as everywhere (src/cli/native.js).
use sha2::{Digest, Sha256};
use std::env::{self, consts};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::process::{self, Command, Stdio};
use std::{ffi::OsString, fs};

/// What the program for this system is called in a release (tools/native/build-all.sh).
pub fn file() -> String {
    let arch = match consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    format!("planfile-{}-{arch}{}", consts::OS, consts::EXE_SUFFIX)
}

fn curl(url: &str, seconds: &str) -> Result<Vec<u8>, String> {
    // on Windows by its full path: a bare name would first be looked for beside this program, often a download folder
    let program = match env::var_os("SystemRoot") {
        Some(root) if cfg!(windows) => Path::new(&root).join("System32").join("curl.exe").into_os_string(),
        _ => OsString::from("curl"),
    };
    let got = Command::new(program)
        .args(["-fsSL", "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "20", "--max-time", seconds, "--", url])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| match e.kind() {
            ErrorKind::NotFound => "E_NO_CURL|this needs the program curl, which was not found".to_string(),
            _ => format!("E_NO_CURL|curl did not start: {e}"),
        })?;
    if got.status.success() {
        return Ok(got.stdout);
    }
    let said = String::from_utf8_lossy(&got.stderr);
    // its first line of this kind is the reason; some versions add remarks
    let why = said.lines().find(|l| l.starts_with("curl: (")).or(said.trim().lines().last());
    Err(format!("E_SERVER_DOWN|{}", why.unwrap_or("curl failed")))
}

pub fn fetch(url: &str) -> Result<String, String> {
    String::from_utf8(curl(url, "30")?).map_err(|_| "E_SERVER_DOWN|the answer is not text".to_string())
}

fn beside(program: &Path, end: &str) -> PathBuf {
    let mut name = program.as_os_str().to_owned();
    name.push(end);
    PathBuf::from(name)
}

/// Windows lets a running program be renamed but not deleted, so the one that was replaced goes at the next start.
#[cfg(windows)]
pub fn tidy() {
    if let Ok(program) = env::current_exe() {
        let _ = fs::remove_file(beside(&program, ".replaced"));
    }
}

#[cfg(windows)]
fn swap(new: &Path, program: &Path) -> io::Result<()> {
    let old = beside(program, ".replaced");
    let _ = fs::remove_file(&old);
    fs::rename(program, &old)?;
    fs::rename(new, program).inspect_err(|_| {
        let _ = fs::rename(&old, program);
    })
}

#[cfg(not(windows))]
fn swap(new: &Path, program: &Path) -> io::Result<()> {
    fs::rename(new, program)
}

fn put(new: &Path, program: &Path, bytes: &[u8], version: &str) -> Result<(), String> {
    let disk = |e: io::Error| {
        let code = if e.kind() == ErrorKind::PermissionDenied { "EACCES" } else { "E_IO" };
        format!("{code}|cannot replace {}: {e}", program.display())
    };
    let mut file = fs::File::create(new).map_err(disk)?;
    file.write_all(bytes).map_err(disk)?;
    file.sync_all().map_err(disk)?;
    drop(file);
    fs::set_permissions(new, fs::metadata(program).map_err(disk)?.permissions()).map_err(disk)?;
    // the last proof before the old one goes: it runs on this computer, and is what it was said to be
    let said = Command::new(new).arg("version").stdin(Stdio::null()).output();
    match said {
        Ok(o) if o.status.success() && String::from_utf8_lossy(&o.stdout).trim() == format!("planfile {version}") => {}
        _ => return Err("E_BAD_DOWNLOAD|the new program does not run here; the old one stays".to_string()),
    }
    swap(new, program).map_err(disk)
}

/// Fetches the program, compares it with the SHA-256 the release states, tries it, and puts it in this one's place.
/// Whatever goes wrong, this program stays as it is and nothing is left beside it.
pub fn install(url: &str, sha256: &str, version: &str) -> Result<String, String> {
    let bytes = curl(url, "900")?;
    let sum: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if sum != sha256 {
        return Err("E_BAD_DOWNLOAD|what came is not what the release says (its SHA-256 differs); the old program stays".to_string());
    }
    let found = env::current_exe();
    // a link stays a link: the program it names is the one replaced
    #[cfg(not(windows))]
    let found = found.and_then(fs::canonicalize);
    let program = found.map_err(|e| format!("E_IO|cannot find this program: {e}"))?;
    let new = beside(&program, &format!(".{}.new{}", process::id(), consts::EXE_SUFFIX));
    let done = put(&new, &program, &bytes, version);
    if done.is_err() {
        let _ = fs::remove_file(&new);
    }
    done.map(|()| program.display().to_string())
}
