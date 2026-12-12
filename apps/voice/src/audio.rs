use anyhow::{bail, Context, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample, Stream, StreamConfig};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

type Recording = Arc<Mutex<Option<Vec<f32>>>>;
type Frames = Arc<Mutex<VecDeque<Frame>>>;

pub struct PlaybackMarker {
    pub message: String,
    pub through: usize,
}

enum Frame {
    Sample(f32),
    Boundary(PlaybackMarker),
}

#[derive(Clone)]
pub struct Playback {
    queue: Frames,
    completed: Arc<Mutex<Vec<PlaybackMarker>>>,
    pub rate: u32,
}

impl Playback {
    pub fn enqueue(&self, samples: &[f32], rate: u32, live: impl Fn() -> bool) {
        let converted = resample(samples, rate, self.rate);
        let mut queue = self.queue.lock().unwrap();
        if live() {
            queue.extend(converted.into_iter().map(Frame::Sample));
        }
    }

    pub fn finish(&self, marker: PlaybackMarker, live: impl Fn() -> bool) {
        let mut queue = self.queue.lock().unwrap();
        if live() {
            queue.push_back(Frame::Boundary(marker));
        }
    }

    pub fn clear(&self) {
        self.queue.lock().unwrap().clear();
    }

    pub fn ready(&self) -> bool {
        self.queue.lock().unwrap().len() < self.rate as usize / 2
    }

    pub fn played(&self) -> Vec<PlaybackMarker> {
        std::mem::take(&mut *self.completed.lock().unwrap())
    }
}

pub struct Audio {
    _input: Stream,
    _output: Stream,
    recording: Recording,
    rate: u32,
    pub playback: Playback,
}

impl Audio {
    pub fn open() -> Result<Self> {
        let host = cpal::default_host();
        let recording = Arc::new(Mutex::new(None));
        let input_device = host.default_input_device().context("No microphone found")?;
        let source = input_device.default_input_config()?;
        let input_rate = source.sample_rate().0;
        let input_config = source.config();
        let input = match source.sample_format() {
            SampleFormat::F32 => {
                input_stream::<f32>(&input_device, &input_config, recording.clone())?
            }
            SampleFormat::I16 => {
                input_stream::<i16>(&input_device, &input_config, recording.clone())?
            }
            SampleFormat::U16 => {
                input_stream::<u16>(&input_device, &input_config, recording.clone())?
            }
            format => bail!("Unsupported microphone sample format {format}"),
        };
        let output_device = host
            .default_output_device()
            .context("No playback device found")?;
        let destination = output_device.default_output_config()?;
        let output_config = destination.config();
        let playback = Playback {
            queue: Arc::new(Mutex::new(VecDeque::new())),
            completed: Arc::new(Mutex::new(Vec::new())),
            rate: destination.sample_rate().0,
        };
        let output = match destination.sample_format() {
            SampleFormat::F32 => {
                output_stream::<f32>(&output_device, &output_config, playback.clone())?
            }
            SampleFormat::I16 => {
                output_stream::<i16>(&output_device, &output_config, playback.clone())?
            }
            SampleFormat::U16 => {
                output_stream::<u16>(&output_device, &output_config, playback.clone())?
            }
            format => bail!("Unsupported playback sample format {format}"),
        };
        input.play()?;
        output.play()?;
        Ok(Self {
            _input: input,
            _output: output,
            recording,
            rate: input_rate,
            playback,
        })
    }

    pub fn start(&self) {
        *self.recording.lock().unwrap() = Some(Vec::new());
    }

    pub fn stop(&self) -> Vec<f32> {
        let samples = self.recording.lock().unwrap().take().unwrap_or_default();
        resample(&samples, self.rate, 16000)
    }
}

fn input_stream<T: SizedSample + Sample>(
    device: &cpal::Device,
    config: &StreamConfig,
    recording: Recording,
) -> Result<Stream>
where
    f32: FromSample<T>,
{
    let channels = config.channels as usize;
    let limit = (config.sample_rate.0 * 45) as usize;
    Ok(device.build_input_stream(
        config,
        move |values: &[T], _| {
            if let Some(recorded) = recording.lock().unwrap().as_mut() {
                let remaining = limit.saturating_sub(recorded.len());
                recorded.extend(values.chunks_exact(channels).take(remaining).map(|frame| {
                    frame
                        .iter()
                        .map(|sample| sample.to_sample::<f32>())
                        .sum::<f32>()
                        / channels as f32
                }));
            }
        },
        |error| eprintln!("Microphone error: {error}"),
        None,
    )?)
}

fn output_stream<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: &StreamConfig,
    playback: Playback,
) -> Result<Stream> {
    let channels = config.channels as usize;
    Ok(device.build_output_stream(
        config,
        move |values: &mut [T], _| {
            let mut queue = playback.queue.lock().unwrap();
            for frame in values.chunks_exact_mut(channels) {
                let value = loop {
                    match queue.pop_front() {
                        Some(Frame::Sample(sample)) => break sample,
                        Some(Frame::Boundary(marker)) => {
                            playback.completed.lock().unwrap().push(marker)
                        }
                        None => break 0.0,
                    }
                };
                frame.fill(value.to_sample::<T>());
            }
        },
        |error| eprintln!("Playback error: {error}"),
        None,
    )?)
}

fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if input.is_empty() || from == to {
        return input.to_vec();
    }
    let ratio = f64::from(from) / f64::from(to);
    let len = (input.len() as f64 / ratio).floor() as usize;
    (0..len)
        .map(|index| {
            let position = index as f64 * ratio;
            let left = position as usize;
            let right = (left + 1).min(input.len() - 1);
            let fraction = (position - left as f64) as f32;
            input[left] + (input[right] - input[left]) * fraction
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn converts_to_whisper_rate() {
        let result = resample(&vec![0.4; 48_000], 48_000, 16_000);
        assert_eq!(result.len(), 16_000);
        assert!(result.iter().all(|sample| *sample == 0.4));
    }
}
