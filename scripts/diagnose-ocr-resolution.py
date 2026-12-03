import base64
import ctypes
import io
import json
import os
import pathlib
import sys
import time

from PIL import Image

bundle = pathlib.Path(sys.argv[1]).resolve()
native = bundle / 'native'
os.environ['ZIMAOS_NCNN_NATIVE_LIBRARY_PATH'] = str(native / 'ncnn.dll')
os.environ['OMP_NUM_THREADS'] = '2'
os.environ['OMP_THREAD_LIMIT'] = '2'
os.environ['GOMAXPROCS'] = '2'
library = ctypes.CDLL(str(native / 'zima_ncnn_runtime_v7.dll'))

def invoke(name, args):
    fn = getattr(library, f'zima_ncnn_{name}_json_v2')
    fn.argtypes = [ctypes.c_char_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t]
    fn.restype = ctypes.c_size_t
    request = json.dumps(args).encode()
    reply = ctypes.create_string_buffer(4 * 1024 * 1024)
    size = fn(request, len(request), reply, len(reply))
    assert 0 < size <= len(reply)
    result = json.loads(reply.raw[:size].rstrip(b'\0'))
    assert not result.get('error'), result
    return result

image = Image.open('converter/rapidocr/testdata/scan-transparent.png').convert('RGBA')
white = Image.new('RGBA', image.size, 'white')
prepared = io.BytesIO()
Image.alpha_composite(white, image).convert('RGB').save(prepared, 'PNG')
encoded = base64.b64encode(prepared.getvalue()).decode()
metadata = bundle / 'models' / 'rapidocr-ncnn'
for threads in (2, 1, 2, 1):
    handle = invoke('create', {})['handle_id']
    common = dict(handle_id=handle, model_class='ocr', bundle_id='rapidocr-ncnn', thread_limit=threads)
    invoke('load', dict(common, bundle_path=str(metadata), backend_candidates=['cpu'], allow_cpu_fallback=True))
    try:
        for limit in (960, 1600, 960, 1600):
            params = dict(padding=50, max_side_len=limit, box_score_thresh=0.3, box_thresh=0.3, unclip_ratio=1.6,
                          run_det=True, run_cls=True, run_rec=True, do_angle=True, most_angle=False)
            result = invoke('infer', dict(common, task='ocr', deadline_unix_milli=int(time.time() * 1000) + 30000,
                                         input=dict(image_base64=encoded, params=params)))
            text = ' '.join(result['output']['text'].split())
            print(f'{threads} threads, {limit} pixels: {text}', flush=True)
    finally:
        invoke('destroy', dict(handle_id=handle))
