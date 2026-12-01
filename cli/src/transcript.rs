//! CLI transport for a saved media transcript. Validation and citations belong to WASM.
use crate::{failure, request::Options, runtime::Runtime, workspace::Workspace};
use anyhow::Result;
use serde_json::{Value, json};
use std::path::Path;

pub const INPUT_LIMIT: usize = 8 << 20;

pub fn execute(
    o: &Options,
    mut response: Value,
    mut engine: Runtime,
    work: &Workspace,
) -> Result<(Value, i32)> {
    if let Err(error) = work.load("transcript.json", Path::new(&o.request.input), INPUT_LIMIT) {
        failure(&mut response, "io_error", error);
        return Ok((response, 1));
    }
    work.write("transcript-options.json", serde_json::to_vec(&json!({
        "format": o.request.format, "query": o.request.query, "searchMode": o.request.search_mode
    }))?)?;
    let args = [
        "converter-text",
        "--operation",
        "transcript-evidence",
        "--input",
        "/work/transcript.json",
        "--options",
        "/work/transcript-options.json",
        "--result",
        "/scratch/result.json",
    ]
    .map(String::from);
    let mut wire = engine.run(&args)?;
    let mut payload = wire["payload"].take();
    if wire["ok"] != true || !payload["transcript"].is_object() || !payload["content"].is_object() {
        let code = wire["errorCode"].as_str().unwrap_or("engine_error");
        failure(
            &mut response,
            code,
            wire["errorMessage"]
                .as_str()
                .unwrap_or("missing transcript evidence"),
        );
        return Ok((
            response,
            if matches!(code, "invalid_transcript" | "invalid_request") {
                2
            } else {
                1
            },
        ));
    }
    response["source"] = json!({"kind":"media-transcript","path":payload["transcript"]["sourcePath"],
        "transcriptPath":response["source"]["path"],"transcriptBytes":response["source"]["bytes"]});
    response["transcript"] = payload["transcript"].take();
    response["content"] = payload["content"].take();
    if let Some(search) = payload.get_mut("search") {
        response["search"] = search.take();
    }
    let content = &response["content"];
    if content["truncated"] == true || content["complete"] != true {
        let code = if content["truncated"] == true {
            "transcript_truncated"
        } else {
            "transcript_partial"
        };
        failure(
            &mut response,
            code,
            "Only the available portion of the saved transcript is included.",
        );
        return Ok((response, 3));
    }
    response["ok"] = json!(true);
    Ok((response, 0))
}
