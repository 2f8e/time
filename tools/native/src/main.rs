//! The Planfile command-line tool as one program. Everything it does is the JavaScript of src/cli, the same that runs
//! in Node; this file starts an engine for it and gives it `HOST`, what it needs from the computer. A failure with a
//! file reaches the script as an exception with the message `<code>|<text>` (src/cli/native.js).
use rquickjs::{CatchResultExt, Context, Ctx, Exception, Function, Object, Result as JsResult, Runtime};
use std::io::{Error, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::{env, fs, io, process, thread};

mod update;

const TOOL: &str = include_str!("../../../dist/planfile-cli.js");
const APP: &str = include_str!("../../../dist/planfile.html");

fn told(ctx: &Ctx, e: Error) -> rquickjs::Error {
    let code = match e.kind() {
        ErrorKind::NotFound => "ENOENT",
        ErrorKind::PermissionDenied => "EACCES",
        ErrorKind::IsADirectory => "EISDIR",
        ErrorKind::NotADirectory => "ENOTDIR",
        ErrorKind::StorageFull => "ENOSPC",
        ErrorKind::InvalidData => "E_NOT_UTF8",
        _ => "E_IO",
    };
    Exception::throw_message(ctx, &format!("{code}|{e}"))
}

/// Refuses bytes that are not UTF-8: writing them back would change them.
fn read(ctx: Ctx, path: String) -> JsResult<String> {
    fs::read_to_string(path).map_err(|e| told(&ctx, e))
}

fn stdin(ctx: Ctx) -> JsResult<String> {
    let mut bytes = Vec::new();
    io::stdin().read_to_end(&mut bytes).map_err(|e| told(&ctx, e))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// C1: a new file beside the target that then takes its place, so a reader sees the old file or the new one and never
/// a part of either. C2: on any failure the new file is removed and the target is as it was.
fn replace(path: &str, text: &str) -> io::Result<()> {
    // a link stays a link: the file it names is the one replaced
    let target = fs::canonicalize(path).unwrap_or_else(|_| PathBuf::from(path));
    let mut name = target.clone().into_os_string();
    name.push(format!(".{}.tmp", process::id()));
    let write = || -> io::Result<()> {
        let mut file = fs::File::create(&name)?;
        #[cfg(unix)]
        if let Ok(had) = fs::metadata(&target)
            && had.is_file()
        {
            file.set_permissions(had.permissions())?;
        }
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&name, &target)
    };
    write().inspect_err(|_| {
        let _ = fs::remove_file(&name);
    })
}

fn write(ctx: Ctx, path: String, text: String) -> JsResult<()> {
    replace(&path, &text).map_err(|e| told(&ctx, e))
}

fn same(a: String, b: String) -> bool {
    let full = |p: &str| fs::canonicalize(p).or_else(|_| std::path::absolute(p)).ok();
    a == b || (full(&a).is_some() && full(&a) == full(&b))
}

/// A failure that already says what it is.
fn passed<T>(ctx: &Ctx, done: Result<T, String>) -> JsResult<T> {
    done.map_err(|e| Exception::throw_message(ctx, &e))
}

fn fetch(ctx: Ctx, url: String) -> JsResult<String> {
    passed(&ctx, update::fetch(&url))
}

fn install(ctx: Ctx, url: String, sha256: String, version: String) -> JsResult<String> {
    passed(&ctx, update::install(&url, &sha256, &version))
}

fn run(ctx: Ctx) -> JsResult<i32> {
    let host = Object::new(ctx.clone())?;
    let args: Vec<String> = env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    host.set("args", args)?;
    host.set("debug", env::var_os("PLANFILE_DEBUG").is_some())?;
    host.set("read", Function::new(ctx.clone(), read)?)?;
    host.set("write", Function::new(ctx.clone(), write)?)?;
    host.set("stdin", Function::new(ctx.clone(), stdin)?)?;
    host.set("same", Function::new(ctx.clone(), same)?)?;
    host.set("exists", Function::new(ctx.clone(), |path: String| Path::new(&path).exists())?)?;
    host.set("app", Function::new(ctx.clone(), || APP)?)?;
    host.set("file", update::file())?;
    host.set("fetch", Function::new(ctx.clone(), fetch)?)?;
    host.set("install", Function::new(ctx.clone(), install)?)?;
    // a reader that closes the pipe early is not a failure of the command
    host.set("out", Function::new(ctx.clone(), |s: String| drop(writeln!(io::stdout(), "{s}")))?)?;
    host.set("err", Function::new(ctx.clone(), |s: String| drop(writeln!(io::stderr(), "{s}")))?)?;
    ctx.globals().set("HOST", host)?;
    ctx.eval(TOOL)
}

fn start() -> i32 {
    let go = || -> Result<i32, String> {
        let runtime = Runtime::new().map_err(|e| e.to_string())?;
        runtime.set_max_stack_size(8 << 20);
        let context = Context::full(&runtime).map_err(|e| e.to_string())?;
        context.with(|ctx| run(ctx.clone()).catch(&ctx).map_err(|e| e.to_string()))
    };
    go().unwrap_or_else(|e| {
        eprintln!("planfile: internal error: {}", e.split_whitespace().collect::<Vec<_>>().join(" "));
        1
    })
}

fn main() {
    #[cfg(windows)]
    update::tidy();
    // a thread of its own, for a stack that is as large on every system
    let done = thread::Builder::new().stack_size(16 << 20).spawn(start).map(|t| t.join());
    process::exit(match done {
        Ok(Ok(code)) => code,
        _ => 1,
    });
}
