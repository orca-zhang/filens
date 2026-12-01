#![allow(dead_code)]
include!("main.rs");

const MAX_REVIT_BYTES: u64 = 64 << 20;
const REVIT_BACKEND: &str = "revit-preview";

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

fn convert_revit(request: &Request) -> Result<Vec<String>, ConvertError> {
    use rvt::ifc::{ExportOptions, gltf, run_export_with_limits};
    use rvt::reader::OpenLimits;
    use rvt::walker::WalkerLimits;

    let mut limits = OpenLimits::default();
    limits.max_file_bytes = MAX_REVIT_BYTES;
    limits.max_stream_bytes = MAX_REVIT_BYTES;
    limits.inflate_limits.max_output_bytes = 128 << 20;
    let mut file = rvt::RevitFile::open_with_limits(&request.input, limits)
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
    let run = run_export_with_limits(
        &mut file,
        &ExportOptions::default(),
        WalkerLimits::default(),
    )
    .map_err(|error| parse_error(format!("Read Revit geometry: {error}")))?;
    let (doc, bin) = gltf::build_gltf(&run.model);
    if doc.meshes.is_empty() {
        return Err(parse_error(
            "No supported 3D geometry was found in this Revit project.".into(),
        ));
    }
    if bin.len() > 64 << 20 || doc.nodes.len() > 25_000 {
        return Err(conversion_error(
            "Revit geometry exceeds the preview limit.".into(),
        ));
    }
    let mut output = std::io::BufWriter::new(
        File::create(&request.output)
            .map_err(|error| conversion_error(format!("Create Revit preview: {error}")))?,
    );
    gltf::write_glb_to(&doc, &bin, &mut output)
        .and_then(|()| std::io::Write::flush(&mut output))
        .map_err(|error| conversion_error(format!("Write Revit preview: {error}")))?;

    let mut warnings = vec![format!(
        "Revit {version} preview uses recoverable 3D geometry. Some components may be simplified or missing."
    )];
    if run.diagnostics.is_partial() || run.diagnostics.work_budget_stops().is_some() {
        warnings
            .push("The Revit decoder reached a reading limit. Some model data was skipped.".into());
    }
    Ok(warnings)
}
