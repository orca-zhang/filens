mod dgn;
mod standalone_contract;

use standalone_contract::*;
use std::fs;
use std::process;
use std::time::Instant;

fn main() {
    let started = Instant::now();
    let mut request = Request::default();
    let parsed = parse_request(&mut request);
    let input_size = fs::metadata(&request.input).map_or(0, |meta| meta.len());
    let conversion = parsed.map_err(io_error).and_then(|()| {
        if request.source != "dgn" || request.target != "cad-json" {
            return Err(ConvertError {
                code: "unsupported_format",
                message: "The DGN module produces CAD drawing models only.".into(),
            });
        }
        validate_input(&request, input_size)?;
        dgn::convert(&request.input, &request.output)?;
        validate_output(&request.output, &request.target)
    });
    let result = match conversion {
        Ok(()) => success(
            &request,
            input_size,
            "dgn-preview",
            "DGN is rendered as a partial 2D drawing.",
        ),
        Err(error) => failure(
            &request,
            error.code,
            error.message,
            input_size,
            Some("dgn-preview"),
        ),
    };
    let ok = result.ok;
    if let Err(error) = write_result(&request.result, result, started.elapsed().as_millis()) {
        eprintln!("{error}");
        process::exit(1);
    }
    process::exit(if ok { 0 } else { 1 });
}
