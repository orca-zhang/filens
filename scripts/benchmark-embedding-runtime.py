"""Local ONNX provider for the embedding search benchmark."""

import json
from pathlib import Path
import resource
import sys

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer


def peak_rss_bytes():
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak if sys.platform == "darwin" else peak * 1024


root = Path(sys.argv[1])
options = ort.SessionOptions()
options.intra_op_num_threads = 2
session = ort.InferenceSession(
    str(root / "onnx/model_quantized.onnx"), options, providers=["CPUExecutionProvider"]
)
tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
print(json.dumps({"ready": True, "onnxRuntime": ort.__version__}), flush=True)
for line in sys.stdin:
    request = json.loads(line)
    prefix = "query: " if request["kind"] == "query" else "passage: "
    encodings = tokenizer.encode_batch([prefix + text for text in request["texts"]])
    if len(encodings[0].ids) > 512:
        raise ValueError("Benchmark passage exceeded the E5 model's 512-token limit")
    inputs = {
        "input_ids": np.array([item.ids for item in encodings], dtype=np.int64),
        "attention_mask": np.array([item.attention_mask for item in encodings], dtype=np.int64),
        "token_type_ids": np.array([item.type_ids for item in encodings], dtype=np.int64),
    }
    hidden = session.run(["last_hidden_state"], inputs)[0]
    mask = inputs["attention_mask"][:, :, None]
    pooled = (hidden * mask).sum(axis=1) / mask.sum(axis=1)
    vectors = pooled / np.linalg.norm(pooled, axis=1, keepdims=True)
    print(json.dumps({"vectors": vectors.tolist(), "peakRssBytes": peak_rss_bytes()}), flush=True)
