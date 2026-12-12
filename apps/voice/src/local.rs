use crate::audio::{Playback, PlaybackMarker};
use anyhow::{bail, Context, Result};
use base64::prelude::*;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    mpsc::{Receiver, Sender},
    Arc,
};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

pub enum LocalJob {
    Transcribe(Vec<f32>),
    Speak {
        epoch: u64,
        message: String,
        through: usize,
        voice: String,
        text: String,
    },
}

pub enum LocalEvent {
    Transcript(String),
    SpeechReady,
    Error(String),
}

struct Worker {
    process: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}

impl Worker {
    fn open(python: &str, path: PathBuf) -> Result<Self> {
        let mut process = Command::new(python)
            .arg(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .context("Could not start the Python voice worker")?;
        let input = process.stdin.take().context("Missing worker stdin")?;
        let output = BufReader::new(process.stdout.take().context("Missing worker stdout")?);
        Ok(Self {
            process,
            input,
            output,
        })
    }

    fn send(&mut self, value: Value) -> Result<()> {
        serde_json::to_writer(&mut self.input, &value)?;
        self.input.write_all(b"\n")?;
        self.input.flush()?;
        Ok(())
    }

    fn read(&mut self, id: u64) -> Result<Value> {
        let mut line = String::new();
        if self.output.read_line(&mut line)? == 0 {
            bail!("The local voice worker stopped");
        }
        let value: Value = serde_json::from_str(&line)?;
        if value["id"].as_u64() != Some(id) {
            bail!("Unexpected local voice worker response");
        }
        if value["type"] == "error" {
            bail!(
                "{}",
                value["message"]
                    .as_str()
                    .unwrap_or("Local voice request failed")
            );
        }
        Ok(value)
    }

    fn vad(&mut self, id: u64, samples: &[f32]) -> Result<Option<Vec<f32>>> {
        let bytes: Vec<u8> = samples
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect();
        self.send(json!({"type": "vad", "id": id, "samples": BASE64_STANDARD.encode(bytes)}))?;
        let result = self.read(id)?;
        let clips = result["intervals"]
            .as_array()
            .context("Missing voice activity result")?;
        let first = clips
            .first()
            .and_then(|clip| clip["start"].as_u64())
            .map(|x| x as usize);
        let last = clips
            .last()
            .and_then(|clip| clip["end"].as_u64())
            .map(|x| x as usize);
        Ok(first
            .zip(last)
            .and_then(|(start, end)| samples.get(start..end))
            .map(|clip| clip.to_vec()))
    }

    fn synthesize(
        &mut self,
        playback: &Playback,
        id: u64,
        live: impl Fn() -> bool,
        request: Value,
    ) -> Result<()> {
        self.send(request)?;
        loop {
            let value = self.read(id)?;
            match value["type"].as_str() {
                Some("done") => return Ok(()),
                Some("audio") if live() => {
                    let rate = value["rate"]
                        .as_u64()
                        .context("Missing speech sample rate")?
                        as u32;
                    let encoded = value["samples"]
                        .as_str()
                        .context("Missing speech samples")?;
                    let bytes = BASE64_STANDARD.decode(encoded)?;
                    let samples: Vec<f32> = bytes
                        .chunks_exact(4)
                        .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
                        .collect();
                    if live() {
                        playback.enqueue(&samples, rate, &live);
                    }
                }
                Some("audio") => (),
                _ => bail!("Unknown local synthesis event"),
            }
        }
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

pub struct LocalConfig {
    pub python: String,
    pub worker: PathBuf,
    pub model: PathBuf,
    pub stt_language: String,
    pub tts_language: String,
}

pub fn run(
    config: LocalConfig,
    playback: Playback,
    epoch: Arc<AtomicU64>,
    jobs: Receiver<LocalJob>,
    events: Sender<LocalEvent>,
) -> Result<()> {
    let mut worker = Worker::open(&config.python, config.worker)?;
    whisper_rs::install_logging_hooks();
    let mut parameters = WhisperContextParameters::default();
    parameters.use_gpu(false);
    let whisper = WhisperContext::new_with_params(config.model, parameters)?;
    for (index, job) in jobs.into_iter().enumerate() {
        let id = (index + 1) as u64;
        match job {
            LocalJob::Transcribe(samples) => {
                let result = (|| {
                    let Some(speech) = worker.vad(id, &samples)? else {
                        return Ok(String::new());
                    };
                    transcribe(&whisper, &speech, &config.stt_language)
                })();
                let event = match result {
                    Ok(text) => LocalEvent::Transcript(text),
                    Err(error) => LocalEvent::Error(error.to_string()),
                };
                if events.send(event).is_err() {
                    break;
                }
            }
            LocalJob::Speak {
                epoch: turn,
                message,
                through,
                voice,
                text,
            } => {
                let live = || epoch.load(Ordering::Acquire) == turn;
                if live() {
                    let result = worker.synthesize(&playback, id, live, json!({
                        "type": "tts", "id": id, "voice": voice, "language": config.tts_language, "text": text
                    }));
                    if let Err(error) = result {
                        let _ = events.send(LocalEvent::Error(error.to_string()));
                    } else if live() {
                        playback.finish(PlaybackMarker { message, through }, &live);
                    }
                }
                if events.send(LocalEvent::SpeechReady).is_err() {
                    break;
                }
            }
        }
    }
    Ok(())
}

fn transcribe(whisper: &WhisperContext, speech: &[f32], language: &str) -> Result<String> {
    let mut state = whisper.create_state()?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_language(Some(language));
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    state.full(params, speech)?;
    let mut text = String::new();
    for segment in state.as_iter() {
        text.push_str(&segment.to_string());
    }
    Ok(text.trim().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires a local Whisper checkpoint, Silero worker, and a synthetic 16 kHz PCM fixture"]
    fn transcribes_local_fixture_with_silero() -> Result<()> {
        let path = std::env::var("SAGENT_VOICE_TEST_PCM")?;
        let model = std::env::var("SAGENT_WHISPER_MODEL")?;
        let python = std::env::var("SAGENT_VOICE_PYTHON")?;
        let worker = std::env::var("SAGENT_VOICE_WORKER")?;
        let bytes = std::fs::read(path)?;
        let samples: Vec<f32> = bytes
            .chunks_exact(4)
            .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
            .collect();
        let mut worker = Worker::open(&python, worker.into())?;
        let clip = worker
            .vad(1, &samples)?
            .context("Silero skipped the synthesized speech")?;
        whisper_rs::install_logging_hooks();
        let mut parameters = WhisperContextParameters::default();
        parameters.use_gpu(false);
        let whisper = WhisperContext::new_with_params(model, parameters)?;
        let text = transcribe(&whisper, &clip, "en")?;
        assert!(text.to_lowercase().contains("voice test"));
        Ok(())
    }
}
