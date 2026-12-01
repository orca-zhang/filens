//! Transcript validation and evidence generation shared by WASI hosts.
use super::*;

pub(super) const WIRE_LIMIT: u64 = 8 << 20;
const TEXT_LIMIT: usize = 1 << 20;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Status {
    Complete,
    Partial,
    Truncated,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Speech {
    Speech,
    NoSpeech,
    Silence,
    Music,
}

#[derive(Deserialize, Serialize)]
struct Model {
    id: String,
    version: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Segment {
    start_ms: f64,
    end_ms: f64,
    text: String,
    language: Option<String>,
    speaker: Option<String>,
    confidence: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Transcript {
    source_path: String,
    audio_start_ms: f64,
    audio_end_ms: f64,
    audio_truncated: bool,
    status: Status,
    model: Option<Model>,
    language: Option<String>,
    speech: Option<Speech>,
    segments: Vec<Segment>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Options {
    format: String,
    query: String,
    search_mode: String,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            format: "json".into(),
            query: String::new(),
            search_mode: "bm25".into(),
        }
    }
}

pub(super) fn execute(request: &Request, started: Instant) {
    let options = if request.options_json.is_null() {
        Ok(Options::default())
    } else {
        serde_json::from_value(request.options_json.clone())
            .map_err(|error| ("invalid_request", error.to_string()))
    };
    let result = options.and_then(|options| {
        let mut bytes = Zeroizing::new(Vec::new());
        File::open(&request.input)
            .and_then(|input| input.take(WIRE_LIMIT + 1).read_to_end(&mut bytes))
            .map_err(|error| ("io_error", error.to_string()))?;
        if bytes.len() as u64 > WIRE_LIMIT {
            return Err((
                "invalid_transcript",
                "Transcript JSON exceeds 8 MiB.".into(),
            ));
        }
        let transcript = serde_json::from_slice(&bytes)
            .map_err(|error| ("invalid_transcript", error.to_string()))?;
        evaluate(transcript, options)
    });
    let wire = match result {
        Ok(payload) => ResultContract {
            ok: true,
            payload: Some(payload),
            ..Default::default()
        },
        Err((code, message)) => ResultContract {
            error_code: code.into(),
            error_message: message,
            ..Default::default()
        },
    };
    if let Err(error) = write_result(&request.result, wire, started.elapsed().as_millis()) {
        eprintln!("{error}");
        process::exit(1);
    }
}

fn valid_label(label: &str, limit: usize) -> bool {
    !label.trim().is_empty() && label.len() <= limit && !label.contains(char::is_control)
}

fn evaluate(transcript: Transcript, options: Options) -> Result<Value, (&'static str, String)> {
    if ![
        "text", "json", "markdown", "html", "yaml", "xml", "csv", "tsv",
    ]
    .contains(&options.format.as_str())
        || !["bm25", "exact"].contains(&options.search_mode.as_str())
        || (!options.query.is_empty()
            && (options.query.trim().is_empty() || options.query.len() > 4096))
    {
        return Err((
            "invalid_request",
            "Invalid transcript format, query or search mode.".into(),
        ));
    }
    let invalid = |message: &str| ("invalid_transcript", message.to_owned());
    if !valid_label(&transcript.source_path, 4096)
        || !(0.0..=9_007_199_254_740_991.0).contains(&transcript.audio_start_ms)
        || !(0.0..=9_007_199_254_740_991.0).contains(&transcript.audio_end_ms)
        || transcript.audio_end_ms <= transcript.audio_start_ms
        || transcript.audio_end_ms - transcript.audio_start_ms > 120_000.001
        || transcript.segments.len() > 4096
        || (transcript.audio_truncated && transcript.status == Status::Complete)
        || (matches!(
            transcript.speech,
            Some(Speech::NoSpeech | Speech::Silence | Speech::Music)
        ) && !transcript.segments.is_empty())
        || transcript
            .language
            .as_deref()
            .is_some_and(|label| !valid_label(label, 512))
        || transcript
            .model
            .as_ref()
            .is_some_and(|model| !valid_label(&model.id, 512) || !valid_label(&model.version, 512))
    {
        return Err(invalid(
            "Invalid transcript source, interval, completion or metadata.",
        ));
    }

    let mut text = String::new();
    let mut blocks = Vec::with_capacity(transcript.segments.len());
    let mut previous = transcript.audio_start_ms;
    let mut text_bytes = 0;
    for segment in &transcript.segments {
        text_bytes += segment.text.len();
        if !segment.start_ms.is_finite()
            || !segment.end_ms.is_finite()
            || segment.start_ms < previous
            || segment.end_ms <= segment.start_ms
            || segment.end_ms > transcript.audio_end_ms + 0.001
            || segment.text.len() > 16 << 10
            || text_bytes > TEXT_LIMIT
            || segment
                .speaker
                .as_deref()
                .is_some_and(|label| !valid_label(label, 512))
            || segment
                .language
                .as_deref()
                .is_some_and(|label| !valid_label(label, 512))
            || segment
                .confidence
                .is_some_and(|value| !(0.0..=1.0).contains(&value))
        {
            return Err(invalid(
                "Invalid transcript segment, metadata or text limit.",
            ));
        }
        previous = segment.start_ms;
        if !blocks.is_empty() {
            text.push('\n');
        }
        let start_byte = text.len();
        text.push_str(&segment.text);
        let mut block = json!({"source":"transcript","startByte":start_byte,"endByte":text.len(),
            "startMs":segment.start_ms,"endMs":segment.end_ms});
        if let Some(language) = segment
            .language
            .as_deref()
            .or(transcript.language.as_deref())
        {
            block["language"] = json!(language);
        }
        if let Some(speaker) = &segment.speaker {
            block["speaker"] = json!(speaker);
        }
        if let Some(confidence) = segment.confidence {
            block["confidence"] = json!(confidence);
        }
        blocks.push(block);
    }

    let complete = transcript.status == Status::Complete;
    let truncated = transcript.audio_truncated || transcript.status == Status::Truncated;
    let mut payload = if options.query.is_empty() {
        let rendered = render(&options.format, &transcript, &text);
        json!({"content":{"text":text,"rendered":rendered,"textScope":"transcript","complete":complete,
            "truncated":truncated,"layout":{"blocks":blocks},"warnings":[]}})
    } else {
        let source = json!({"path":transcript.source_path,"text":text,"textOnly":true,
            "layout":{"blocks":blocks},"document":{"blocks":blocks},"complete":complete});
        let mut result =
            search::evaluate_value(json!({"query":options.query,"mode":options.search_mode,
            "limit":1,"format":options.format,"files":[source]}))
            .map_err(|message| ("invalid_request", message))?;
        result["search"]["complete"] = json!(complete);
        result["search"]["truncated"] = json!(truncated);
        result["content"]["complete"] = json!(complete);
        result["content"]["truncated"] = json!(truncated);
        result["content"]["textScope"] = json!("transcript");
        result
    };
    payload["transcript"] = json!({"sourcePath":transcript.source_path,"audioStartMs":transcript.audio_start_ms,
        "audioEndMs":transcript.audio_end_ms,"audioTruncated":transcript.audio_truncated,
        "status":transcript.status,"model":transcript.model,"language":transcript.language,"speech":transcript.speech});
    Ok(payload)
}

fn render(format: &str, transcript: &Transcript, text: &str) -> String {
    match format {
        "csv" | "tsv" => {
            let separator = if format == "csv" { "," } else { "\t" };
            let mut output = search::delimited_row(["path", "startMs", "endMs", "text"], separator);
            for segment in &transcript.segments {
                output += &search::delimited_row(
                    [
                        transcript.source_path.as_str(),
                        &segment.start_ms.to_string(),
                        &segment.end_ms.to_string(),
                        &segment.text,
                    ],
                    separator,
                );
            }
            output
        }
        "html" => format!(
            "<!doctype html><html><head><meta charset=\"utf-8\"><title>FiLens transcript</title></head><body><pre>{}</pre></body></html>\n",
            search::escape(text)
        ),
        "markdown" => text
            .lines()
            .map(|line| format!("> {}\n", search::escape(line)))
            .collect(),
        _ => text.into(),
    }
}
