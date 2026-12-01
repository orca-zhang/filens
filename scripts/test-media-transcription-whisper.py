"""Offline Whisper provider for one bounded mono Float32 PCM request."""

import json
import sys

import numpy as np
samples = np.frombuffer(sys.stdin.buffer.read(30 * 16000 * 4 + 4), dtype="<f4")
if not 0 < len(samples) <= 30 * 16000:
    raise ValueError("Expected at most 30 seconds of 16 kHz PCM")

if len(sys.argv) == 3:
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    detector = ort.InferenceSession(sys.argv[2], sess_options=options, providers=["CPUExecutionProvider"])
    frame = np.zeros((1, 576), dtype=np.float32)
    state = np.zeros((2, 1, 128), dtype=np.float32)
    rate = np.array(16000, dtype=np.int64)
    consecutive = 0
    for start in range(0, len(samples), 512):
        chunk = samples[start : start + 512]
        frame[0, 64:] = 0
        frame[0, 64 : 64 + len(chunk)] = chunk
        probability, state = detector.run(None, {"input": frame, "state": state, "sr": rate})
        frame[0, :64] = frame[0, -64:]
        consecutive = consecutive + 1 if probability.item() >= 0.5 else 0
        if consecutive == 8:
            break
    else:
        print(json.dumps({"status": "complete", "speech": "no-speech", "segments": []}))
        sys.exit(0)

import torch
from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

torch.set_num_threads(2)
processor = AutoProcessor.from_pretrained(sys.argv[1], local_files_only=True)
model = AutoModelForSpeechSeq2Seq.from_pretrained(sys.argv[1], local_files_only=True)
features = processor(
    samples, sampling_rate=16000, return_attention_mask=True, return_tensors="pt"
)
with torch.inference_mode():
    tokens = model.generate(**features, return_timestamps=True)
offsets = processor.tokenizer.decode(tokens[0], skip_special_tokens=True, output_offsets=True)["offsets"]
duration_ms = len(samples) * 1000 / 16000
segments = []
for entry in offsets:
    start, end = entry["timestamp"]
    text = entry["text"].strip()
    if start is None or not text:
        continue
    start_ms = max(0, start * 1000)
    end_ms = min(duration_ms, end * 1000 if end is not None else duration_ms)
    if end_ms > start_ms:
        segments.append({"startMs": start_ms, "endMs": end_ms, "text": text})
print(json.dumps({"status": "complete", "language": "en", "segments": segments}))
