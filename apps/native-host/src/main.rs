mod protocol;

use protocol::{
    extract_valid_extension_id, is_origin_allowed, read_native_frame, validate_request,
    write_native_frame, FrameError, NativeRequest, NativeResponse, PipeEnvelope,
};
use serde::Deserialize;
use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::fs::OpenOptions;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(unix)]
use std::os::unix::net::UnixStream;

#[cfg(windows)]
const DETACHED_PROCESS: u32 = 0x0000_0008;
#[cfg(windows)]
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
#[cfg(windows)]
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
#[cfg(windows)]
const ERROR_PIPE_BUSY: i32 = 231;

const HOST_VERSION: &str = concat!("novafetch-native-host ", env!("CARGO_PKG_VERSION"));

#[derive(Debug, Deserialize)]
struct HostManifest {
    #[serde(default)]
    allowed_origins: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeIpcDescriptor {
    pipe_name: String,
    token: String,
    #[serde(default)]
    desktop_exe_path: Option<String>,
    #[serde(default)]
    desktop_args: Option<Vec<String>>,
}

fn log_stderr(msg: &str) {
    let _ = writeln!(io::stderr(), "[NovaFetch NativeHost] {}", msg);
}

fn resolve_runtime_ipc_path() -> PathBuf {
    if let Ok(custom) = env::var("NOVAFETCH_IPC_DESCRIPTOR") {
        return PathBuf::from(custom);
    }
    #[cfg(windows)]
    {
        let local_app_data = env::var("LOCALAPPDATA")
            .or_else(|_| env::var("USERPROFILE").map(|u| format!("{}\\AppData\\Local", u)))
            .unwrap_or_else(|_| ".".to_string());
        PathBuf::from(local_app_data)
            .join("NovaFetch")
            .join("runtime")
            .join("ipc.json")
    }
    #[cfg(target_os = "macos")]
    {
        let home = env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("NovaFetch")
            .join("runtime")
            .join("ipc.json")
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let base = env::var("XDG_DATA_HOME").unwrap_or_else(|_| {
            let home = env::var("HOME").unwrap_or_else(|_| ".".to_string());
            format!("{}/.local/share", home)
        });
        PathBuf::from(base)
            .join("NovaFetch")
            .join("runtime")
            .join("ipc.json")
    }
}

fn collect_manifest_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    const MANIFEST_FILE: &str = "com.novafetch.native_host.json";

    #[cfg(windows)]
    {
        if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(local_app_data)
                    .join("NovaFetch")
                    .join("native-messaging")
                    .join(MANIFEST_FILE),
            );
        }
        if let Ok(app_data) = env::var("APPDATA") {
            candidates.push(
                PathBuf::from(app_data)
                    .join("NovaFetch")
                    .join("native-messaging")
                    .join(MANIFEST_FILE),
            );
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = env::var("HOME") {
            let app_support = PathBuf::from(home).join("Library").join("Application Support");
            candidates.push(app_support.join("NovaFetch").join("native-messaging").join(MANIFEST_FILE));
            for rel in [
                ["Google", "Chrome"],
                ["Microsoft Edge", ""],
                ["BraveSoftware", "Brave-Browser"],
                ["Vivaldi", ""],
                ["Chromium", ""],
                ["com.operasoftware.Opera", ""],
            ] {
                let mut dir = app_support.join(rel[0]);
                if !rel[1].is_empty() {
                    dir = dir.join(rel[1]);
                }
                candidates.push(dir.join("NativeMessagingHosts").join(MANIFEST_FILE));
            }
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(home) = env::var("HOME") {
            let home_path = PathBuf::from(&home);
            let data_base = env::var("XDG_DATA_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|_| home_path.join(".local").join("share"));
            candidates.push(data_base.join("NovaFetch").join("native-messaging").join(MANIFEST_FILE));
            candidates.push(
                home_path
                    .join(".config")
                    .join("google-chrome")
                    .join("NativeMessagingHosts")
                    .join(MANIFEST_FILE),
            );
        }
    }

    if let Ok(exe_path) = env::current_exe() {
        if let Some(dir) = exe_path.parent() {
            candidates.push(dir.join(MANIFEST_FILE));
        }
    }

    candidates
}

fn load_allowed_origins() -> Vec<String> {
    if let Ok(env_origins) = env::var("NOVAFETCH_ALLOWED_ORIGINS") {
        let parsed: Vec<String> = env_origins
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if !parsed.is_empty() {
            return parsed;
        }
    }

    let mut origins: Vec<String> = Vec::new();
    for manifest_path in collect_manifest_candidates() {
        if let Ok(content) = fs::read_to_string(&manifest_path) {
            if let Ok(manifest) = serde_json::from_str::<HostManifest>(&content) {
                for origin in manifest.allowed_origins {
                    if !origins.iter().any(|existing| existing.eq_ignore_ascii_case(&origin)) {
                        origins.push(origin);
                    }
                }
            }
        }
    }
    origins
}

fn is_safe_desktop_executable(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let file_name = match path.file_name().and_then(|n| n.to_str()) {
        Some(n) => n.to_ascii_lowercase(),
        None => return false,
    };
    #[cfg(windows)]
    {
        file_name == "novafetch.exe" || file_name == "electron.exe"
    }
    #[cfg(not(windows))]
    {
        file_name == "novafetch" || file_name == "electron"
    }
}

fn is_safe_pipe_name(pipe_name: &str) -> bool {
    #[cfg(windows)]
    {
        pipe_name.starts_with(r"\\.\pipe\novafetch-ipc-")
    }
    #[cfg(unix)]
    {
        let p = Path::new(pipe_name);
        let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        p.is_absolute() && fname.starts_with("novafetch-ipc-") && fname.ends_with(".sock")
    }
}

fn try_launch_desktop(desc: &RuntimeIpcDescriptor) -> bool {
    let exe_str = match &desc.desktop_exe_path {
        Some(p) if !p.trim().is_empty() => p.trim(),
        _ => return false,
    };
    let exe_path = Path::new(exe_str);
    if !is_safe_desktop_executable(exe_path) {
        log_stderr("Refusing to launch untrusted desktop executable path");
        return false;
    }

    let spawn_with_flags = |flags: Option<u32>| -> io::Result<std::process::Child> {
        let mut cmd = Command::new(exe_path);
        cmd.env_remove("ELECTRON_RUN_AS_NODE");
        // Never inherit Chrome's Native Messaging stdin/stdout/stderr pipes!
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        if let Some(args) = &desc.desktop_args {
            cmd.args(args);
        }
        #[cfg(windows)]
        if let Some(f) = flags {
            cmd.creation_flags(f);
        }
        #[cfg(not(windows))]
        let _ = flags;
        cmd.spawn()
    };

    #[cfg(windows)]
    let res = spawn_with_flags(Some(
        DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB,
    ))
    .or_else(|_| spawn_with_flags(Some(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP)));

    #[cfg(not(windows))]
    let res = spawn_with_flags(None);

    match res {
        Ok(_) => {
            log_stderr("Launched NovaFetch desktop application (detached)");
            true
        }
        Err(e) => {
            log_stderr(&format!("Failed to launch NovaFetch desktop: {}", e));
            false
        }
    }
}

enum PipeSendError {
    Offline(String),
    PostSend(String),
}

#[cfg(windows)]
fn send_to_named_pipe(pipe_name: &str, envelope: &PipeEnvelope) -> Result<NativeResponse, PipeSendError> {
    let open_deadline = Instant::now() + Duration::from_secs(2);
    let mut pipe = loop {
        match OpenOptions::new().read(true).write(true).open(pipe_name) {
            Ok(p) => break p,
            Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY) && Instant::now() < open_deadline => {
                thread::sleep(Duration::from_millis(40));
                continue;
            }
            Err(e) => return Err(PipeSendError::Offline(format!("PIPE_UNAVAILABLE: {}", e))),
        }
    };

    let mut line = serde_json::to_string(envelope)
        .map_err(|e| PipeSendError::Offline(format!("SERIALIZE_ERROR: {}", e)))?;
    line.push('\n');
    pipe.write_all(line.as_bytes())
        .map_err(|e| PipeSendError::PostSend(format!("PIPE_WRITE_ERROR: {}", e)))?;
    pipe.flush()
        .map_err(|e| PipeSendError::PostSend(format!("PIPE_FLUSH_ERROR: {}", e)))?;

    let mut reader = BufReader::new(pipe);
    let mut resp_line = String::new();
    reader
        .read_line(&mut resp_line)
        .map_err(|e| PipeSendError::PostSend(format!("PIPE_READ_ERROR: {}", e)))?;

    if resp_line.trim().is_empty() {
        return Err(PipeSendError::PostSend("EMPTY_PIPE_RESPONSE".to_string()));
    }
    serde_json::from_str::<NativeResponse>(resp_line.trim())
        .map_err(|e| PipeSendError::PostSend(format!("INVALID_PIPE_RESPONSE: {}", e)))
}

#[cfg(unix)]
fn send_to_named_pipe(pipe_name: &str, envelope: &PipeEnvelope) -> Result<NativeResponse, PipeSendError> {
    let mut stream = UnixStream::connect(pipe_name)
        .map_err(|e| PipeSendError::Offline(format!("SOCKET_UNAVAILABLE: {}", e)))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let mut line = serde_json::to_string(envelope)
        .map_err(|e| PipeSendError::Offline(format!("SERIALIZE_ERROR: {}", e)))?;
    line.push('\n');
    stream
        .write_all(line.as_bytes())
        .map_err(|e| PipeSendError::PostSend(format!("SOCKET_WRITE_ERROR: {}", e)))?;
    stream
        .flush()
        .map_err(|e| PipeSendError::PostSend(format!("SOCKET_FLUSH_ERROR: {}", e)))?;

    let mut reader = BufReader::new(stream);
    let mut resp_line = String::new();
    reader
        .read_line(&mut resp_line)
        .map_err(|e| PipeSendError::PostSend(format!("SOCKET_READ_ERROR: {}", e)))?;

    if resp_line.trim().is_empty() {
        return Err(PipeSendError::PostSend("EMPTY_SOCKET_RESPONSE".to_string()));
    }
    serde_json::from_str::<NativeResponse>(resp_line.trim())
        .map_err(|e| PipeSendError::PostSend(format!("INVALID_SOCKET_RESPONSE: {}", e)))
}

fn forward_request(req: NativeRequest, origin_ext_id: &str) -> NativeResponse {
    let req_id = req.request_id.clone();
    let ipc_path = resolve_runtime_ipc_path();
    let desc_content = match fs::read_to_string(&ipc_path) {
        Ok(c) => c,
        Err(_) => {
            return NativeResponse::err(
                req_id,
                "DESKTOP_NOT_INITIALIZED",
                "NovaFetch desktop application has not initialized its local IPC runtime yet. Please open NovaFetch.",
            );
        }
    };

    let desc: RuntimeIpcDescriptor = match serde_json::from_str(&desc_content) {
        Ok(d) => d,
        Err(e) => {
            return NativeResponse::err(
                req_id,
                "INVALID_IPC_DESCRIPTOR",
                format!("Invalid local IPC descriptor: {}", e),
            );
        }
    };

    if !is_safe_pipe_name(&desc.pipe_name) {
        return NativeResponse::err(
            req_id,
            "UNSAFE_PIPE_NAME",
            "Refusing connection to unrecognized local IPC endpoint",
        );
    }

    let envelope = PipeEnvelope {
        auth_token: desc.token.clone(),
        origin_extension_id: origin_ext_id.to_string(),
        request: req.clone(),
    };

    match send_to_named_pipe(&desc.pipe_name, &envelope) {
        Ok(resp) => return resp,
        Err(PipeSendError::PostSend(err_msg)) => {
            // Request was already transmitted to a live desktop instance — NEVER re-launch & re-send a duplicate!
            return NativeResponse::err(
                req_id,
                "IPC_COMMUNICATION_ERROR",
                format!("NovaFetch desktop IPC error after send ({})", err_msg),
            );
        }
        Err(PipeSendError::Offline(err_msg)) => {
            // Never auto-launch NovaFetch desktop for silent background Smart Prefetch requests
            let is_prefetch = req
                .payload
                .as_ref()
                .and_then(|p| p.get("prefetch"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let should_auto_launch = !is_prefetch
                && matches!(
                    req.command.as_str(),
                    "open_app"
                        | "analyze_url"
                        | "enqueue_download"
                        | "enqueue_batch"
                        | "open_download_dialog"
                        | "open_batch_dialog"
                );
            if !should_auto_launch {
                return NativeResponse::err(
                    req_id,
                    "DESKTOP_OFFLINE",
                    format!("NovaFetch desktop is not currently running ({})", err_msg),
                );
            }
        }
    }

    // Attempt safe desktop auto-launch and wait up to 8 seconds for IPC pipe readiness
    if !try_launch_desktop(&desc) {
        return NativeResponse::err(
            req_id,
            "DESKTOP_LAUNCH_FAILED",
            "NovaFetch desktop is not running and could not be launched automatically.",
        );
    }

    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline {
        thread::sleep(Duration::from_millis(250));
        if let Ok(fresh_text) = fs::read_to_string(&ipc_path) {
            if let Ok(fresh_desc) = serde_json::from_str::<RuntimeIpcDescriptor>(&fresh_text) {
                if is_safe_pipe_name(&fresh_desc.pipe_name) {
                    let retry_env = PipeEnvelope {
                        auth_token: fresh_desc.token,
                        origin_extension_id: origin_ext_id.to_string(),
                        request: req.clone(),
                    };
                    if let Ok(resp) = send_to_named_pipe(&fresh_desc.pipe_name, &retry_env) {
                        return resp;
                    }
                }
            }
        }
    }

    NativeResponse::err(
        req_id,
        "DESKTOP_TIMEOUT",
        "Timed out waiting for NovaFetch desktop application to accept connection.",
    )
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.iter().any(|a| a == "--version" || a == "-V") {
        println!("{}", HOST_VERSION);
        return;
    }

    // Chrome passes the calling extension origin in argv (typically argv[1], or alongside --parent-window=...)
    let caller_origin = args
        .iter()
        .skip(1)
        .find(|a| a.starts_with("chrome-extension://"))
        .or_else(|| args.get(1))
        .cloned()
        .unwrap_or_default();
    let allowed_origins = load_allowed_origins();
    let origin_authorized = !allowed_origins.is_empty() && is_origin_allowed(&caller_origin, &allowed_origins);
    let verified_ext_id = extract_valid_extension_id(&caller_origin).unwrap_or_default();

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = stdin.lock();
    let mut writer = stdout.lock();

    loop {
        match read_native_frame(&mut reader) {
            Ok(raw_json) => {
                let fallback_id = raw_json
                    .get("requestId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .to_string();

                if !origin_authorized {
                    log_stderr(&format!("Rejected unauthorized calling origin: '{}'", caller_origin));
                    let resp = NativeResponse::err(
                        fallback_id,
                        "UNAUTHORIZED_ORIGIN",
                        "Calling browser extension origin is not in the NovaFetch allowlist.",
                    );
                    if write_native_frame(&mut writer, &resp).is_err() {
                        break;
                    }
                    continue;
                }

                let response = match validate_request(raw_json) {
                    Ok(req) => forward_request(req, &verified_ext_id),
                    Err(validation_err) => validation_err,
                };

                if let Err(e) = write_native_frame(&mut writer, &response) {
                    log_stderr(&format!("Failed writing stdout frame: {}", e));
                    break;
                }
            }
            Err(FrameError::Eof) => break,
            Err(FrameError::EmptyMessage) => {
                let _ = write_native_frame(
                    &mut writer,
                    &NativeResponse::err("unknown".to_string(), "EMPTY_MESSAGE", "Empty message frame rejected"),
                );
            }
            Err(FrameError::TooLarge(sz)) => {
                let _ = write_native_frame(
                    &mut writer,
                    &NativeResponse::err(
                        "unknown".to_string(),
                        "MESSAGE_TOO_LARGE",
                        format!("Message size {} exceeds 1 MiB limit", sz),
                    ),
                );
                break;
            }
            Err(FrameError::InvalidJson(msg)) => {
                let _ = write_native_frame(
                    &mut writer,
                    &NativeResponse::err("unknown".to_string(), "INVALID_JSON", msg),
                );
            }
            Err(FrameError::Io(e)) => {
                log_stderr(&format!("stdin I/O error: {}", e));
                break;
            }
        }
    }
}
