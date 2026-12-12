import base64
import contextlib
import json
import sys

import numpy as np
import torch

output = sys.stdout
tts = None
vad = None
voices = {}


def send(kind, request_id, **fields):
    print(json.dumps({"type": kind, "id": request_id, **fields}), file=output, flush=True)


def speech_ranges(request):
    global vad
    from silero_vad import get_speech_timestamps, load_silero_vad

    if vad is None:
        vad = load_silero_vad(onnx=True)
    bytes_ = base64.b64decode(request["samples"], validate=True)
    samples = np.frombuffer(bytes_, dtype="<f4").copy()
    clips = get_speech_timestamps(torch.from_numpy(samples), vad, sampling_rate=16000)
    send("vad", request["id"], intervals=clips)


def synthesize(request):
    global tts
    from pocket_tts import TTSModel

    language = request.get("language") or "english"
    if tts is None:
        tts = TTSModel.load_model(language=language)
    voice = request["voice"]
    if not voice.isascii() or not voice.replace("-", "").replace("_", "").isalnum():
        raise ValueError("Use a named Pocket TTS voice")
    if voice not in voices:
        voices[voice] = tts.get_state_for_audio_prompt(voice)
    for chunk in tts.generate_audio_stream(voices[voice], request["text"]):
        samples = chunk.detach().cpu().numpy().astype("<f4", copy=False)
        send("audio", request["id"], rate=tts.sample_rate, samples=base64.b64encode(samples.tobytes()).decode())
    send("done", request["id"])


for line in sys.stdin:
    key = None
    try:
        request = json.loads(line)
        key = request["id"]
        with contextlib.redirect_stdout(sys.stderr):
            if request["type"] == "vad":
                speech_ranges(request)
            elif request["type"] == "tts":
                synthesize(request)
            else:
                raise ValueError("Unknown voice request")
    except Exception as error:
        print(f"Voice worker failed ({type(error).__name__})", file=sys.stderr, flush=True)
        send("error", key, message="Local voice model could not process the request.")
