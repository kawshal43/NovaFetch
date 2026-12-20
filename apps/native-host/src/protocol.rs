use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{self, Read, Write};

pub const PROTOCOL_VERSION: u32 = 1;
pub const MAX_NATIVE_MESSAGE_BYTES: usize = 1024 * 1024; // 1 MiB Chrome Native Messaging ceiling

pub const ALLOWED_COMMANDS: &[&str] = &[
    "ping",
    "get_status",
    "analyze_url",
    "enqueue_download",
    "enqueue_batch",
    "open_download_dialog",
    "open_batch_dialog",
    "get_job_status",
    "open_app",
    "get_capabilities",
];

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRequest {
    pub protocol_version: u32,
    pub request_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idempotency_key: Option<String>,
    pub command: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_extension_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeError {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeResponse {
    pub protocol_version: u32,
    pub request_id: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<NativeError>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PipeEnvelope {
    pub auth_token: String,
    pub origin_extension_id: String,
    pub request: NativeRequest,
}

impl NativeResponse {
    #[allow(dead_code)]
    pub fn ok(request_id: String, data: Value) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            request_id,
            ok: true,
            data: Some(data),
            error: None,
        }
    }

    pub fn err(request_id: String, code: &str, message: impl Into<String>) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            request_id,
            ok: false,
            data: None,
            error: Some(NativeError {
                code: code.to_string(),
                message: message.into(),
            }),
        }
    }
}

#[derive(Debug)]
pub enum FrameError {
    Eof,
    Io(io::Error),
    EmptyMessage,
    TooLarge(usize),
    InvalidJson(String),
}

/// Reads a single 4-byte little-endian length-prefixed Native Messaging frame.
pub fn read_native_frame<R: Read>(reader: &mut R) -> Result<Value, FrameError> {
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Err(FrameError::Eof),
        Err(e) => return Err(FrameError::Io(e)),
    }

    let msg_len = u32::from_le_bytes(len_buf) as usize;
    if msg_len == 0 {
        return Err(FrameError::EmptyMessage);
    }
    if msg_len > MAX_NATIVE_MESSAGE_BYTES {
        return Err(FrameError::TooLarge(msg_len));
    }

    let mut payload = vec![0u8; msg_len];
    reader.read_exact(&mut payload).map_err(FrameError::Io)?;
    serde_json::from_slice(&payload).map_err(|e| FrameError::InvalidJson(e.to_string()))
}

/// Writes a single 4-byte little-endian length-prefixed Native Messaging frame.
pub fn write_native_frame<W: Write>(writer: &mut W, response: &NativeResponse) -> io::Result<()> {
    let mut bytes = serde_json::to_vec(response)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
    if bytes.len() > MAX_NATIVE_MESSAGE_BYTES {
        // Send a structured error frame instead of dropping the response silently
        let fallback = NativeResponse::err(
            response.request_id.clone(),
            "RESPONSE_TOO_LARGE",
            format!("Response size {} exceeds 1 MiB Chrome Native Messaging ceiling", bytes.len()),
        );
        bytes = serde_json::to_vec(&fallback)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
    }
    let len_prefix = (bytes.len() as u32).to_le_bytes();
    writer.write_all(&len_prefix)?;
    writer.write_all(&bytes)?;
    writer.flush()
}

/// Validates a parsed JSON value into a strict protocol v1 NativeRequest.
pub fn validate_request(raw: Value) -> Result<NativeRequest, NativeResponse> {
    let fallback_id = raw
        .get("requestId")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();

    let req: NativeRequest = serde_json::from_value(raw).map_err(|e| {
        NativeResponse::err(
            fallback_id.clone(),
            "INVALID_MESSAGE",
            format!("Malformed Native Messaging request: {}", e),
        )
    })?;

    if req.protocol_version != PROTOCOL_VERSION {
        return Err(NativeResponse::err(
            req.request_id,
            "UNSUPPORTED_PROTOCOL",
            format!(
                "Unsupported protocolVersion {}; expected {}",
                req.protocol_version, PROTOCOL_VERSION
            ),
        ));
    }

    if req.request_id.trim().is_empty() || req.request_id.len() > 128 {
        return Err(NativeResponse::err(
            "invalid".to_string(),
            "INVALID_REQUEST_ID",
            "requestId must be 1..128 characters",
        ));
    }

    if !ALLOWED_COMMANDS.contains(&req.command.as_str()) {
        return Err(NativeResponse::err(
            req.request_id,
            "UNKNOWN_COMMAND",
            format!("Command '{}' is not permitted", req.command),
        ));
    }

    Ok(req)
}

/// Validates a Chrome extension origin string such as "chrome-extension://<32 lowercase a-p chars>/".
pub fn extract_valid_extension_id(origin: &str) -> Option<String> {
    let trimmed = origin.trim();
    let stripped = trimmed
        .strip_prefix("chrome-extension://")?
        .strip_suffix('/')?;
    if stripped.len() != 32 || !stripped.chars().all(|c| ('a'..='p').contains(&c)) {
        return None;
    }
    Some(stripped.to_string())
}

pub fn is_origin_allowed(origin: &str, allowed_origins: &[String]) -> bool {
    if extract_valid_extension_id(origin).is_none() {
        return false;
    }
    allowed_origins.iter().any(|o| o.eq_ignore_ascii_case(origin.trim()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn frame_bytes(json: &str) -> Vec<u8> {
        let mut out = (json.len() as u32).to_le_bytes().to_vec();
        out.extend_from_slice(json.as_bytes());
        out
    }

    #[test]
    fn roundtrips_valid_native_frame() {
        let raw = r#"{"protocolVersion":1,"requestId":"req-1","command":"ping"}"#;
        let mut cursor = Cursor::new(frame_bytes(raw));
        let val = read_native_frame(&mut cursor).expect("should read frame");
        let req = validate_request(val).expect("should validate request");
        assert_eq!(req.command, "ping");
        assert_eq!(req.request_id, "req-1");

        let mut out = Vec::new();
        write_native_frame(&mut out, &NativeResponse::ok(req.request_id, serde_json::json!({"pong": true})))
            .expect("should write frame");
        let len = u32::from_le_bytes([out[0], out[1], out[2], out[3]]) as usize;
        assert_eq!(len, out.len() - 4);
    }

    #[test]
    fn rejects_oversized_and_empty_frames() {
        let mut empty = Cursor::new(0u32.to_le_bytes().to_vec());
        assert!(matches!(read_native_frame(&mut empty), Err(FrameError::EmptyMessage)));

        let mut huge = Cursor::new(((MAX_NATIVE_MESSAGE_BYTES as u32) + 1).to_le_bytes().to_vec());
        assert!(matches!(read_native_frame(&mut huge), Err(FrameError::TooLarge(_))));
    }

    #[test]
    fn rejects_malformed_json_and_unknown_commands() {
        let mut bad_json = Cursor::new(frame_bytes("{not-valid"));
        assert!(matches!(read_native_frame(&mut bad_json), Err(FrameError::InvalidJson(_))));

        let cmd_val: Value = serde_json::from_str(
            r#"{"protocolVersion":1,"requestId":"r2","command":"exec_shell","payload":{"cmd":"calc.exe"}}"#,
        )
        .unwrap();
        let err = validate_request(cmd_val).expect_err("must reject unknown command");
        assert_eq!(err.error.unwrap().code, "UNKNOWN_COMMAND");
    }

    #[test]
    fn validates_chrome_extension_origin_allowlist() {
        let valid_origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/";
        let other_origin = "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/";
        let bad_origin = "https://evil.example.com/";
        let allowlist = vec![valid_origin.to_string()];

        assert!(is_origin_allowed(valid_origin, &allowlist));
        assert!(!is_origin_allowed(other_origin, &allowlist));
        assert!(!is_origin_allowed(bad_origin, &allowlist));
    }
}
