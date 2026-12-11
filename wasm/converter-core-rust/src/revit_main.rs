use serde::Serialize;
use std::collections::HashSet;
use std::env;
use std::fs::{self, File};
use std::path::Path;
use std::process;
use std::time::Instant;
use zeroize::Zeroizing;

const MAX_REVIT_BYTES: u64 = 64 << 20;
const MAX_REVIT_GLB_BIN_BYTES: usize = 64 << 20;
const MAX_REVIT_GLB_NODES: usize = 25_000;
const MAX_REVIT_LINKED_PROJECTS: usize = 16;
const MAX_REVIT_LINK_DEPTH: usize = 2;
const REVIT_BACKEND: &str = "revit-preview";
const FIDELITY: &str = "lightweight";

#[derive(Default)]
struct Request {
    operation: String,
    input: String,
    output: String,
    source: String,
    target: String,
    options: String,
    result: String,
    options_json: serde_json::Value,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Metrics {
    elapsed_ms: u128,
    input_size: u64,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct ResultContract {
    ok: bool,
    source_format: String,
    target_format: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    backend: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    fidelity: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    content_type: String,
    warnings: Vec<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    error_code: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    error_message: String,
    metrics: Metrics,
}

#[derive(Debug)]
struct ConvertError {
    code: &'static str,
    message: String,
}

fn parse_error(message: String) -> ConvertError {
    ConvertError { code: "parse_error", message }
}

fn conversion_error(message: String) -> ConvertError {
    ConvertError { code: "conversion_error", message }
}

fn io_error(message: String) -> ConvertError {
    ConvertError { code: "io_error", message }
}

fn normalize_format(value: &str) -> String {
    value.trim().trim_start_matches('.').to_ascii_lowercase()
}

fn content_type(format: &str) -> &'static str {
    match format {
        "glb" => "model/gltf-binary",
        _ => "application/octet-stream",
    }
}

fn parse_request(request: &mut Request) -> Result<(), String> {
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

fn validate_input(request: &Request, input_size: u64) -> Result<(), ConvertError> {
    let metadata = fs::metadata(&request.input).map_err(|error| io_error(format!("stat input: {error}")))?;
    if !metadata.is_file() {
        return Err(io_error(format!("input is a directory: {}", request.input)));
    }
    debug_assert_eq!(metadata.len(), input_size);
    Ok(())
}

fn success(request: &Request, input_size: u64, backend: &str, warning: &str) -> ResultContract {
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

fn failure(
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

fn write_result(path: &str, mut result: ResultContract, elapsed_ms: u128) -> Result<(), String> {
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

#[derive(Clone, Debug)]
struct LinkedProjectSpec {
    path: String,
    name: Option<String>,
    matrix: Option<[f32; 16]>,
}

fn main() {
    let started = Instant::now();
    let mut request = Request::default();
    let parsed = parse_request(&mut request);
    let input_size = fs::metadata(&request.input).map_or(0, |meta| meta.len());
    let conversion = parsed.map_err(io_error).and_then(|()| {
        if request.source != "rvt" || request.target != "glb" {
            return Err(ConvertError {
                code: "unsupported_format",
                message: "The Revit module produces GLB previews from RVT projects.".into(),
            });
        }
        if input_size > MAX_REVIT_BYTES {
            return Err(parse_error(
                "Revit input exceeds the 64 MiB preview limit.".into(),
            ));
        }
        validate_input(&request, input_size)?;
        convert_revit(&request)
    });
    let result = match conversion {
        Ok(warnings) => ResultContract {
            warnings,
            ..success(&request, input_size, REVIT_BACKEND, "")
        },
        Err(error) => failure(
            &request,
            error.code,
            error.message,
            input_size,
            Some(REVIT_BACKEND),
        ),
    };
    let ok = result.ok;
    if let Err(error) = write_result(&request.result, result, started.elapsed().as_millis()) {
        eprintln!("{error}");
        process::exit(1);
    }
    process::exit(if ok { 0 } else { 1 });
}

fn open_revit_project(path: &str) -> Result<(rvt::RevitFile, u32), ConvertError> {
    use rvt::reader::OpenLimits;

    let size = fs::metadata(path).map_or(0, |meta| meta.len());
    if size > MAX_REVIT_BYTES {
        return Err(parse_error(format!(
            "Revit project '{}' exceeds the 64 MiB preview limit.",
            basename_of(path)
        )));
    }
    let mut limits = OpenLimits::default();
    limits.max_file_bytes = MAX_REVIT_BYTES;
    limits.max_stream_bytes = MAX_REVIT_BYTES;
    limits.inflate_limits.max_output_bytes = 128 << 20;
    let mut file = rvt::RevitFile::open_with_limits(path, limits)
        .map_err(|error| parse_error(format!("Read Revit project: {error}")))?;
    let version = file
        .basic_file_info()
        .map_err(|error| parse_error(format!("Read Revit version: {error}")))?
        .version;
    if !(2023..=2025).contains(&version) {
        return Err(ConvertError {
            code: "unsupported_format",
            message: format!(
                "Revit {version} is outside the supported RVT preview range (2023–2025)."
            ),
        });
    }
    Ok((file, version))
}

fn basename_of(raw: &str) -> String {
    raw.rsplit(['/', '\\'])
        .next()
        .unwrap_or(raw)
        .trim()
        .to_string()
}

fn extract_linked_rvt_references(file: &mut rvt::RevitFile) -> Vec<String> {
    use rvt::transmission_data::{TransmissionExtract, probe_transmission_data};

    let Ok(probe) = probe_transmission_data(file) else {
        return Vec::new();
    };
    let mut refs = Vec::new();
    let mut seen = HashSet::new();
    for item in probe.extracts {
        if let TransmissionExtract::Path { value } = item {
            if value.to_ascii_lowercase().ends_with(".rvt") {
                let key = basename_of(&value).to_ascii_lowercase();
                if !key.is_empty() && seen.insert(key) {
                    refs.push(value);
                }
            }
        }
    }
    refs
}

fn parse_explicit_linked_projects(options: &serde_json::Value) -> Vec<LinkedProjectSpec> {
    let Some(items) = options.get("linkedProjects").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in items.iter().take(MAX_REVIT_LINKED_PROJECTS) {
        if let Some(path) = item.as_str() {
            let trimmed = path.trim();
            if !trimmed.is_empty() {
                out.push(LinkedProjectSpec {
                    path: trimmed.to_string(),
                    name: None,
                    matrix: None,
                });
            }
            continue;
        }
        let Some(obj) = item.as_object() else {
            continue;
        };
        let Some(path) = obj
            .get("path")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let name = obj
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let matrix = parse_link_matrix(obj);
        out.push(LinkedProjectSpec {
            path: path.to_string(),
            name,
            matrix,
        });
    }
    out
}

fn parse_link_matrix(obj: &serde_json::Map<String, serde_json::Value>) -> Option<[f32; 16]> {
    if let Some(arr) = obj
        .get("matrix")
        .or_else(|| obj.get("transform"))
        .and_then(|v| v.as_array())
        && arr.len() == 16
    {
        let mut m = [0.0f32; 16];
        let mut valid = true;
        for (i, v) in arr.iter().enumerate() {
            if let Some(n) = v.as_f64()
                && n.is_finite()
            {
                m[i] = n as f32;
            } else {
                valid = false;
                break;
            }
        }
        if valid {
            return Some(m);
        }
    }
    let translation = obj.get("translation").and_then(|v| v.as_array()).and_then(|arr| {
        if arr.len() == 3 {
            let x = arr[0].as_f64()? as f32;
            let y = arr[1].as_f64()? as f32;
            let z = arr[2].as_f64()? as f32;
            if x.is_finite() && y.is_finite() && z.is_finite() {
                return Some([x, y, z]);
            }
        }
        None
    });
    let rotation_y = obj
        .get("rotationY")
        .or_else(|| obj.get("rotationZ"))
        .and_then(|v| v.as_f64())
        .filter(|n| n.is_finite())
        .map(|n| n as f32);
    if translation.is_none() && rotation_y.is_none() {
        return None;
    }
    let [tx, ty, tz] = translation.unwrap_or([0.0, 0.0, 0.0]);
    let angle = rotation_y.unwrap_or(0.0);
    let (s, c) = angle.sin_cos();
    // Column-major 4x4 transform in glTF Y-up space.
    Some([
        c, 0.0, -s, 0.0,
        0.0, 1.0, 0.0, 0.0,
        s, 0.0, c, 0.0,
        tx, ty, tz, 1.0,
    ])
}

fn merge_linked_gltf(
    host_doc: &mut rvt::ifc::gltf::GltfDocument,
    host_bin: &mut Vec<u8>,
    link_doc: rvt::ifc::gltf::GltfDocument,
    link_bin: &[u8],
    link_label: &str,
    transform: Option<[f32; 16]>,
) -> Result<(), ConvertError> {
    if link_doc.meshes.is_empty() {
        return Ok(());
    }
    let padded_host_len = (host_bin.len() + 3) & !3;
    if padded_host_len.saturating_add(link_bin.len()) > MAX_REVIT_GLB_BIN_BYTES
        || host_doc.nodes.len().saturating_add(link_doc.nodes.len()).saturating_add(1)
            > MAX_REVIT_GLB_NODES
    {
        return Err(conversion_error(format!(
            "Linked Revit project '{link_label}' would exceed the preview geometry budget."
        )));
    }

    host_bin.resize(padded_host_len, 0);
    let bin_offset = host_bin.len();
    host_bin.extend_from_slice(link_bin);
    if host_doc.buffers.is_empty() {
        host_doc.buffers.push(rvt::ifc::gltf::Buffer {
            byte_length: host_bin.len(),
            uri: None,
        });
    } else {
        host_doc.buffers[0].byte_length = host_bin.len();
    }

    let bv_base = host_doc.buffer_views.len();
    let acc_base = host_doc.accessors.len();
    let mat_base = host_doc.materials.len();
    let mesh_base = host_doc.meshes.len();
    let node_base = host_doc.nodes.len();

    for mut bv in link_doc.buffer_views {
        bv.buffer = 0;
        bv.byte_offset = bv.byte_offset.saturating_add(bin_offset);
        host_doc.buffer_views.push(bv);
    }
    for mut acc in link_doc.accessors {
        acc.buffer_view = acc.buffer_view.saturating_add(bv_base);
        host_doc.accessors.push(acc);
    }
    for mat in link_doc.materials {
        host_doc.materials.push(mat);
    }
    for mut mesh in link_doc.meshes {
        for prim in &mut mesh.primitives {
            for idx in prim.attributes.values_mut() {
                *idx = idx.saturating_add(acc_base);
            }
            if let Some(indices) = &mut prim.indices {
                *indices = indices.saturating_add(acc_base);
            }
            if let Some(material) = &mut prim.material {
                *material = material.saturating_add(mat_base);
            }
        }
        host_doc.meshes.push(mesh);
    }
    for mut node in link_doc.nodes {
        if let Some(mesh) = &mut node.mesh {
            *mesh = mesh.saturating_add(mesh_base);
        }
        for child in &mut node.children {
            *child = child.saturating_add(node_base);
        }
        host_doc.nodes.push(node);
    }

    let link_roots: Vec<usize> = link_doc
        .scenes
        .first()
        .map(|scene| {
            scene
                .nodes
                .iter()
                .map(|idx| idx.saturating_add(node_base))
                .collect()
        })
        .unwrap_or_default();
    if !link_roots.is_empty() {
        let wrapper_idx = host_doc.nodes.len();
        host_doc.nodes.push(rvt::ifc::gltf::Node {
            name: Some(format!("RevitLink:{link_label}")),
            mesh: None,
            matrix: transform,
            children: link_roots,
            extras: None,
        });
        if host_doc.scenes.is_empty() {
            host_doc.scenes.push(rvt::ifc::gltf::Scene {
                nodes: vec![wrapper_idx],
            });
            host_doc.scene = Some(0);
        } else {
            host_doc.scenes[0].nodes.push(wrapper_idx);
        }
    }
    Ok(())
}

fn collect_sibling_linked_projects(
    host_path: &str,
    transmission_refs: &[String],
    visited: &HashSet<String>,
) -> (Vec<LinkedProjectSpec>, Vec<String>) {
    let parent = Path::new(host_path).parent();
    let mut resolved = Vec::new();
    let mut unresolved = Vec::new();
    for raw_ref in transmission_refs {
        let base = basename_of(raw_ref);
        let key = base.to_ascii_lowercase();
        if key.is_empty() || visited.contains(&key) {
            continue;
        }
        if let Some(dir) = parent {
            let candidate = dir.join(&base);
            if candidate.is_file() {
                resolved.push(LinkedProjectSpec {
                    path: candidate.to_string_lossy().into_owned(),
                    name: Some(base),
                    matrix: None,
                });
                continue;
            }
        }
        unresolved.push(base);
    }
    (resolved, unresolved)
}

fn convert_revit(request: &Request) -> Result<Vec<String>, ConvertError> {
    use rvt::ifc::{ExportOptions, gltf, run_export_with_limits};
    use rvt::walker::WalkerLimits;

    let (mut file, version) = open_revit_project(&request.input)?;
    let host_transmission_refs = extract_linked_rvt_references(&mut file);
    let run = run_export_with_limits(
        &mut file,
        &ExportOptions::default(),
        WalkerLimits::default(),
    )
    .map_err(|error| parse_error(format!("Read Revit geometry: {error}")))?;
    let (mut doc, mut bin) = gltf::build_gltf(&run.model);
    if doc.meshes.is_empty() {
        return Err(parse_error(
            "No supported 3D geometry was found in this Revit project.".into(),
        ));
    }
    if bin.len() > MAX_REVIT_GLB_BIN_BYTES || doc.nodes.len() > MAX_REVIT_GLB_NODES {
        return Err(conversion_error(
            "Revit geometry exceeds the preview limit.".into(),
        ));
    }

    let mut warnings = vec![format!(
        "Revit {version} preview uses recoverable 3D geometry. Some components may be simplified or missing."
    )];
    if run.diagnostics.is_partial() || run.diagnostics.work_budget_stops().is_some() {
        warnings
            .push("The Revit decoder reached a reading limit. Some model data was skipped.".into());
    }

    let mut visited = HashSet::new();
    visited.insert(basename_of(&request.input).to_ascii_lowercase());
    let explicit_links = parse_explicit_linked_projects(&request.options_json);
    let mut explicit_names = HashSet::new();
    for spec in &explicit_links {
        let label = spec
            .name
            .clone()
            .unwrap_or_else(|| basename_of(&spec.path));
        explicit_names.insert(label.to_ascii_lowercase());
        explicit_names.insert(basename_of(&spec.path).to_ascii_lowercase());
    }
    let (sibling_links, mut unresolved_refs) =
        collect_sibling_linked_projects(&request.input, &host_transmission_refs, &visited);
    unresolved_refs.retain(|name| !explicit_names.contains(&name.to_ascii_lowercase()));

    let mut queue: Vec<(LinkedProjectSpec, usize)> = explicit_links
        .into_iter()
        .chain(sibling_links)
        .map(|spec| (spec, 1))
        .collect();
    let mut merged_names = Vec::new();
    let mut idx = 0usize;
    while idx < queue.len() && merged_names.len() < MAX_REVIT_LINKED_PROJECTS {
        let (spec, depth) = queue[idx].clone();
        idx += 1;
        let label = spec
            .name
            .clone()
            .unwrap_or_else(|| basename_of(&spec.path));
        let dedup_key = format!("{}::{}", spec.path.to_ascii_lowercase(), label.to_ascii_lowercase());
        let base_key = basename_of(&spec.path).to_ascii_lowercase();
        if !visited.insert(dedup_key) {
            continue;
        }
        visited.insert(base_key);

        let (mut link_file, _link_version) = match open_revit_project(&spec.path) {
            Ok(opened) => opened,
            Err(error) => {
                warnings.push(format!("Skipped linked Revit project '{label}': {}", error.message));
                continue;
            }
        };
        let nested_refs = if depth < MAX_REVIT_LINK_DEPTH {
            extract_linked_rvt_references(&mut link_file)
        } else {
            Vec::new()
        };
        let link_run = match run_export_with_limits(
            &mut link_file,
            &ExportOptions::default(),
            WalkerLimits::default(),
        ) {
            Ok(exported) => exported,
            Err(error) => {
                warnings.push(format!(
                    "Skipped linked Revit project '{label}': Read Revit geometry: {error}"
                ));
                continue;
            }
        };
        let (link_doc, link_bin) = gltf::build_gltf(&link_run.model);
        if link_doc.meshes.is_empty() {
            warnings.push(format!(
                "Linked Revit project '{label}' contained no recoverable 3D geometry."
            ));
            continue;
        }
        if let Err(error) = merge_linked_gltf(&mut doc, &mut bin, link_doc, &link_bin, &label, spec.matrix) {
            warnings.push(error.message);
            break;
        }
        merged_names.push(label);

        if depth < MAX_REVIT_LINK_DEPTH && !nested_refs.is_empty() {
            let (nested_resolved, nested_unresolved) =
                collect_sibling_linked_projects(&spec.path, &nested_refs, &visited);
            for item in nested_resolved {
                queue.push((item, depth + 1));
            }
            for missing in nested_unresolved {
                if !explicit_names.contains(&missing.to_ascii_lowercase())
                    && !unresolved_refs.iter().any(|u| u.eq_ignore_ascii_case(&missing))
                {
                    unresolved_refs.push(missing);
                }
            }
        }
    }

    if !merged_names.is_empty() {
        warnings.push(format!(
            "Included {} linked Revit project(s): {}.",
            merged_names.len(),
            merged_names.join(", ")
        ));
    }
    if !unresolved_refs.is_empty() {
        warnings.push(format!(
            "Unresolved linked Revit project(s) referenced in TransmissionData: {}.",
            unresolved_refs.join(", ")
        ));
    }

    let mut output = std::io::BufWriter::new(
        File::create(&request.output)
            .map_err(|error| conversion_error(format!("Create Revit preview: {error}")))?,
    );
    gltf::write_glb_to(&doc, &bin, &mut output)
        .and_then(|()| std::io::Write::flush(&mut output))
        .map_err(|error| conversion_error(format!("Write Revit preview: {error}")))?;

    Ok(warnings)
}

#[cfg(test)]
mod revit_linked_tests {
    use super::*;
    use rvt::ifc::{ExportOptions, gltf, run_export_with_limits};
    use rvt::walker::WalkerLimits;

    fn sample_rvt_path() -> String {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../examples/converter/fixtures/graphics/sample.rvt")
            .to_string_lossy()
            .into_owned()
    }

    #[test]
    fn merges_real_linked_rvt_project_into_valid_glb() {
        let sample = sample_rvt_path();
        assert!(Path::new(&sample).is_file(), "sample.rvt fixture missing at {sample}");

        let (mut host_file, version) = open_revit_project(&sample).expect("open host rvt");
        assert!((2023..=2025).contains(&version));
        let host_run = run_export_with_limits(
            &mut host_file,
            &ExportOptions::default(),
            WalkerLimits::default(),
        )
        .expect("export host rvt");
        let (mut host_doc, mut host_bin) = gltf::build_gltf(&host_run.model);
        let initial_meshes = host_doc.meshes.len();
        let initial_nodes = host_doc.nodes.len();
        let initial_bin_len = host_bin.len();
        assert!(initial_meshes > 0);

        let (mut link_file, _) = open_revit_project(&sample).expect("open linked rvt");
        let link_run = run_export_with_limits(
            &mut link_file,
            &ExportOptions::default(),
            WalkerLimits::default(),
        )
        .expect("export linked rvt");
        let (link_doc, link_bin) = gltf::build_gltf(&link_run.model);
        let offset_matrix = [
            1.0, 0.0, 0.0, 0.0,
            0.0, 1.0, 0.0, 0.0,
            0.0, 0.0, 1.0, 0.0,
            15.0, 0.0, 0.0, 1.0,
        ];
        merge_linked_gltf(
            &mut host_doc,
            &mut host_bin,
            link_doc,
            &link_bin,
            "annex.rvt",
            Some(offset_matrix),
        )
        .expect("merge linked gltf");

        assert_eq!(host_doc.meshes.len(), initial_meshes * 2);
        assert_eq!(host_doc.nodes.len(), initial_nodes * 2 + 1);
        assert!(host_bin.len() >= initial_bin_len * 2);
        let wrapper = host_doc.nodes.last().expect("wrapper node");
        assert_eq!(wrapper.name.as_deref(), Some("RevitLink:annex.rvt"));
        assert_eq!(wrapper.matrix, Some(offset_matrix));
        assert!(!wrapper.children.is_empty());

        let mut glb = Vec::new();
        gltf::write_glb_to(&host_doc, &host_bin, &mut glb).expect("write merged GLB");
        assert_eq!(&glb[0..4], b"glTF");
        assert_eq!(u32::from_le_bytes(glb[4..8].try_into().unwrap()), 2);
        assert_eq!(u32::from_le_bytes(glb[8..12].try_into().unwrap()) as usize, glb.len());
    }

    #[test]
    fn parses_linked_project_options_and_transforms() {
        let opts = serde_json::json!({
            "linkedProjects": [
                "/work/links/0.rvt",
                {
                    "path": "/work/links/1.rvt",
                    "name": "structural.rvt",
                    "translation": [10.0, 0.0, -5.0],
                    "rotationY": 0.0
                }
            ]
        });
        let specs = parse_explicit_linked_projects(&opts);
        assert_eq!(specs.len(), 2);
        assert_eq!(specs[0].path, "/work/links/0.rvt");
        assert!(specs[0].matrix.is_none());
        assert_eq!(specs[1].name.as_deref(), Some("structural.rvt"));
        let m = specs[1].matrix.expect("translation matrix");
        assert_eq!(&m[12..15], &[10.0, 0.0, -5.0]);
    }

    #[test]
    fn end_to_end_convert_revit_with_linked_project_option() {
        let sample = sample_rvt_path();
        let out_path = env::temp_dir().join(format!(
            "filens-revit-linked-test-{}.glb",
            process::id()
        ));
        let request = Request {
            operation: "convert".into(),
            input: sample.clone(),
            output: out_path.to_string_lossy().into_owned(),
            source: "rvt".into(),
            target: "glb".into(),
            options_json: serde_json::json!({
                "linkedProjects": [{
                    "path": sample,
                    "name": "campus-annex.rvt",
                    "translation": [20.0, 0.0, 0.0]
                }]
            }),
            ..Request::default()
        };
        let warnings = convert_revit(&request).expect("convert_revit with link");
        assert!(
            warnings.iter().any(|w| w.contains("Included 1 linked Revit project(s): campus-annex.rvt")),
            "expected linked project warning, got: {warnings:?}"
        );
        let bytes = fs::read(&out_path).expect("read output glb");
        let _ = fs::remove_file(&out_path);
        assert_eq!(&bytes[0..4], b"glTF");
        let json_len = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
        let json_str = std::str::from_utf8(&bytes[20..20 + json_len]).expect("glb json utf8");
        assert!(json_str.contains("RevitLink:campus-annex.rvt"));
    }
}
