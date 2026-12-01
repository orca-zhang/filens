use super::{ConvertError, conversion_error, io_error, parse_error};
use cadkit_core::{Limits, ModelKind, ReadOptions, Warning};
use std::fs::File;
use std::io::{self, BufWriter, Write};

pub(super) fn convert(input: &str, output: &str) -> Result<(), ConvertError> {
    let bytes = std::fs::read(input).map_err(|error| io_error(error.to_string()))?;
    let limits = Limits::strict()
        .with_max_decompressed_bytes(128 << 20)
        .with_max_objects(150_000)
        .with_max_total_vertices(500_000);
    let mut document = cadkit_dgn::read(&bytes, &ReadOptions::default().with_limits(limits))
        .map_err(|error| parse_error(format!("Read DGN: {error}")))?;
    if document.models.len() > 1 {
        // DGN models are independent drawings. Overlaying their coordinate spaces misrepresents them.
        let index = document
            .models
            .iter()
            .position(|model| model.kind == ModelKind::Model && !model.entities.is_empty())
            .or_else(|| {
                document
                    .models
                    .iter()
                    .position(|model| !model.entities.is_empty())
            })
            .unwrap_or(0);
        let model = document.models.swap_remove(index);
        let count = document.models.len();
        document.warnings.push(Warning::new(
            "preview.dgn.models",
            format!(
                "Showing DGN model {:?}. {count} additional models are omitted.",
                model.name
            ),
        ));
        document.models = vec![model];
    }
    document.props.clear();
    let file = File::create(output).map_err(|error| io_error(error.to_string()))?;
    let mut writer = LimitedDrawing {
        file: BufWriter::new(file),
        remaining: 24 << 20,
    };
    serde_json::to_writer(&mut writer, &document)
        .map_err(|error| conversion_error(format!("Write DGN drawing model: {error}")))?;
    writer.flush().map_err(|error| io_error(error.to_string()))
}

struct LimitedDrawing {
    file: BufWriter<File>,
    remaining: usize,
}

impl Write for LimitedDrawing {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > self.remaining {
            return Err(io::Error::other(
                "DGN drawing model exceeds the 24 MiB preview limit",
            ));
        }
        let written = self.file.write(bytes)?;
        self.remaining -= written;
        Ok(written)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }
}
