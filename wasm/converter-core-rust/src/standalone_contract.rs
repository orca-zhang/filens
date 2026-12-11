//! Shared minimal WASI CLI request/result contract for standalone converter WASM
//! binaries (e.g. `converter-revit`, `converter-dgn`) so they do not pull in the
//! monolithic `main.rs` office/document converters.
#![allow(dead_code)]

use serde::Serialize;
use std::env;
use std::fs;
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

pub fn validate_nonempty_output(output: &str) -> Result<(), ConvertError> {
    let metadata = fs::metadata(output).map_err(|error| conversion_error(format!("stat output: {error}")))?;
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
