//! Shared minimal WASI CLI request/result contract for standalone converter WASM
//! binaries (e.g. `converter-revit`, `converter-dgn`) so they do not pull in the
//! monolithic `main.rs` office/document converters.
#![allow(dead_code)]

use serde::{Deserialize, Serialize};
use std::env;
use std::fs::{self, File};
use std::path::Path;
use zeroize::Zeroizing;

pub const FIDELITY: &str = "lightweight";

#[derive(Default)]
pub struct Request {
    pub operation: String,
    pub input: String,
    pub output: String,
    pub source: String,
    pub target: String,
    pub options: String,
    pub result: String,
    pub options_json: serde_json::Value,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub elapsed_ms: u128,
    pub input_size: u64,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultContract {
    pub ok: bool,
    pub source_format: String,
    pub target_format: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub backend: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub fidelity: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub content_type: String,
    pub warnings: Vec<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub error_code: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub error_message: String,
    pub metrics: Metrics,
}

#[derive(Debug)]
pub struct ConvertError {
    pub code: &'static str,
    pub message: String,
}

pub fn parse_error(message: String) -> ConvertError {
    ConvertError { code: "parse_error", message }
}

pub fn conversion_error(message: String) -> ConvertError {
    ConvertError { code: "conversion_error", message }
}

pub fn io_error(message: String) -> ConvertError {
    ConvertError { code: "io_error", message }
}

pub fn normalize_format(value: &str) -> String {
    value.trim().trim_start_matches('.').to_ascii_lowercase()
}

pub fn content_type(format: &str) -> &'static str {
    match format {
        "glb" => "model/gltf-binary",
        "cad-json" => "application/vnd.filens.cad+json",
        "dxf" => "image/vnd.dxf",
        "png" => "image/png",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

pub fn parse_request(request: &mut Request) -> Result<(), String> {
    let mut args = env::args().skip(1);
    while let Some(flag) = args.next() {
        let value = args
            .next()
            .ok_or_else(|| format!("missing value for {flag}"))?;
        match flag.as_str() {
            "--operation" => request.operation = value,
            "--input" => request.input = value,
            "--output" => request.output = value,
            "--source" => request.source = normalize_format(&value),
            "--target" => request.target = normalize_format(&value),
            "--options" => request.options = value,
            "--result" => request.result = value,
            _ => return Err(format!("flag provided but not defined: {flag}")),
        }
    }
    for (value, message) in [
        (&request.input, "missing --input"),
        (&request.output, "missing --output"),
        (&request.source, "missing --source"),
        (&request.target, "missing --target"),
        (&request.result, "missing --result"),
    ] {
        if value.is_empty() {
            return Err(message.into());
        }
    }
    if !request.options.is_empty() {
        match fs::read_to_string(&request.options).map(Zeroizing::new) {
            Ok(text) if !text.trim().is_empty() => {
                let mut options = serde_json::from_str::<serde_json::Value>(&text)
                    .map_err(|error| format!("parse options: {error}"))?;
                if let Some(map) = options.as_object_mut() {
                    map.remove("password");
                }
                request.options_json = options;
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("read options: {error}")),
        }
    }
    Ok(())
}

pub fn validate_input(request: &Request, input_size: u64) -> Result<(), ConvertError> {
    let metadata = fs::metadata(&request.input).map_err(|error| io_error(format!("stat input: {error}")))?;
    if !metadata.is_file() {
        return Err(io_error(format!("input is a directory: {}", request.input)));
    }
    debug_assert_eq!(metadata.len(), input_size);
    Ok(())
}

fn png_bounds(bytes: &[u8]) -> Option<usize> {
    if bytes.len() < 8 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    let mut pos = 8usize;
    while pos + 12 <= bytes.len() {
        let len = u32::from_be_bytes(bytes[pos..pos + 4].try_into().ok()?) as usize;
        let kind = &bytes[pos + 4..pos + 8];
        let next = pos.checked_add(12)?.checked_add(len)?;
        if next > bytes.len() {
            return None;
        }
        pos = next;
        if kind == b"IEND" {
            return Some(pos);
        }
    }
    None
}

pub fn validate_output(path: &str, target: &str) -> Result<(), ConvertError> {
    if target == "cad-json" {
        #[derive(Deserialize)]
        struct CadSourceContract {
            format: String,
        }
        #[derive(Deserialize)]
        struct CadModelContract {
            schema_version: u32,
            source: CadSourceContract,
            #[serde(rename = "models")]
            _models: Vec<serde::de::IgnoredAny>,
            #[serde(rename = "layers")]
            _layers: Vec<serde::de::IgnoredAny>,
        }
        let file = File::open(path).map_err(|e| conversion_error(format!("read CAD model: {e}")))?;
        let model: CadModelContract = serde_json::from_reader(std::io::BufReader::new(file))
            .map_err(|e| conversion_error(format!("Invalid CAD model: {e}")))?;
        if model.schema_version != 1
            || !matches!(model.source.format.as_str(), "dwg" | "dgn_v7" | "dgn_v8")
        {
            return Err(conversion_error("Invalid CAD drawing model".into()));
        }
        return Ok(());
    }
    if target == "dxf" {
        let bytes = fs::read(path).map_err(|e| conversion_error(format!("read DXF: {e}")))?;
        if ![
            b"  0\nSECTION".as_slice(),
            b"0\nSECTION",
            b"  0\r\nSECTION",
            b"0\r\nSECTION",
        ]
        .iter()
        .any(|prefix| bytes.starts_with(prefix))
        {
            return Err(conversion_error("Invalid ASCII DXF output".into()));
        }
        if !bytes.ends_with(b"EOF\n") && !bytes.ends_with(b"EOF\r\n") {
            return Err(conversion_error("Incomplete DXF output".into()));
        }
        return Ok(());
    }
    if target == "png" {
        let bytes = fs::read(path)
            .map_err(|error| conversion_error(format!("read {path} as PNG: {error}")))?;
        if png_bounds(&bytes) != Some(bytes.len()) {
            return Err(conversion_error(format!("{path} is not a complete PNG")));
        }
        return Ok(());
    }
    let metadata = fs::metadata(path).map_err(|error| conversion_error(format!("stat output: {error}")))?;
    if !metadata.is_file() || metadata.len() == 0 {
        return Err(conversion_error("conversion produced an empty output".into()));
    }
    Ok(())
}

pub fn success(request: &Request, input_size: u64, backend: &str, warning: &str) -> ResultContract {
    ResultContract {
        ok: true,
        source_format: request.source.clone(),
        target_format: request.target.clone(),
        backend: backend.into(),
        fidelity: FIDELITY.into(),
        content_type: content_type(&request.target).into(),
        warnings: if warning.is_empty() { Vec::new() } else { vec![warning.into()] },
        metrics: Metrics { elapsed_ms: 0, input_size },
        ..Default::default()
    }
}

pub fn failure(
    request: &Request,
    code: &'static str,
    message: String,
    input_size: u64,
    backend: Option<&str>,
) -> ResultContract {
    ResultContract {
        source_format: request.source.clone(),
        target_format: request.target.clone(),
        backend: backend.unwrap_or_default().into(),
        fidelity: if backend.is_some() { FIDELITY.into() } else { String::new() },
        content_type: if backend.is_some() { content_type(&request.target).into() } else { String::new() },
        warnings: Vec::new(),
        error_code: code.into(),
        error_message: message,
        metrics: Metrics { elapsed_ms: 0, input_size },
        ..Default::default()
    }
}

pub fn write_result(path: &str, mut result: ResultContract, elapsed_ms: u128) -> Result<(), String> {
    if path.is_empty() {
        return Err(result.error_message);
    }
    result.metrics.elapsed_ms = elapsed_ms;
    if let Some(parent) = Path::new(path).parent() {
        fs::create_dir_all(parent).map_err(|error| format!("create result directory: {error}"))?;
    }
    let mut json = serde_json::to_vec_pretty(&result).map_err(|error| format!("encode result: {error}"))?;
    json.push(b'\n');
    fs::write(path, json).map_err(|error| format!("write result: {error}"))
}
