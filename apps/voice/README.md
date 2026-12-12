# Sagent voice client

The Rust client uses the system's default capture and playback devices. Silero ONNX filters captured speech, whisper.cpp transcribes it locally, and a persistent Pocket TTS worker synthesizes the agent's replies. The workspace API receives text and playback acknowledgements.

## Setup

1. Install Rust, CMake, Clang and Python. On Ubuntu, install `libasound2-dev` and `pkg-config`.
2. Build the client, create a Python environment, and install the model worker dependencies.

   ```sh
   cargo install --locked --path apps/voice
   python3 -m venv apps/voice/.venv
   apps/voice/.venv/bin/python -m pip install -r apps/voice/requirements.txt
   ```

3. Download a compatible multilingual `ggml` Whisper checkpoint and keep it outside this directory. The multilingual tiny checkpoint is a starting point for CPU latency. [whisper.cpp models](https://huggingface.co/ggerganov/whisper.cpp)
4. Set `SAGENT_WHISPER_MODEL` to the checkpoint path, `SAGENT_VOICE_PYTHON` to the virtual environment's Python, and `SAGENT_VOICE_WORKER` to the absolute path of `worker.py`. Set `SAGENT_URL` to the workspace origin and supply `SAGENT_TOKEN` in the environment for a live workspace.
5. Copy the convo launch command from the voice button in Sagent and run it in a terminal.

Pocket TTS loads published voice weights on first use and then reuses the loaded model and voice state. The default language and voice are English and Alba. Pick supported names in the agent form. The client exposes `--stt-language` and `--tts-language` if you have validated a different checkpoint or language. [Pocket TTS voices and licenses](https://github.com/kyutai-labs/pocket-tts)

| Key | Action |
| --- | --- |
| Space | Start a local recording, or finish and send its transcription |
| S | Stop local playback |
| X | Stop playback and cancel the foreground response for this voice turn |
| Q | Disconnect the local client |

After reconnecting, the client leaves earlier audio unheard and continues with subsequent voice turns. Voice playback acknowledges the audio frames handed to the device.
