mod audio;
mod local;
mod network;

use anyhow::{Context, Result};
use clap::Parser;
use crossterm::{
    event::{self, Event, KeyCode, KeyEventKind, KeyModifiers},
    terminal,
};
use local::{LocalConfig, LocalEvent, LocalJob};
use network::{NetEvent, NetJob, Network};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    mpsc, Arc,
};
use std::thread;
use std::time::{Duration, Instant};
use uuid::Uuid;

#[derive(Parser)]
#[command(about = "Local push-to-talk client for a Sagent conversation")]
struct Cli {
    #[arg(long, env = "SAGENT_URL", default_value = "http://localhost:3000")]
    url: String,
    #[arg(long, env = "SAGENT_TOKEN", hide_env_values = true)]
    token: Option<String>,
    #[arg(long)]
    convo: String,
    #[arg(long, env = "SAGENT_WHISPER_MODEL")]
    model: PathBuf,
    #[arg(long, env = "SAGENT_VOICE_PYTHON", default_value = "python3")]
    python: String,
    #[arg(
        long,
        env = "SAGENT_VOICE_WORKER",
        default_value = "apps/voice/worker.py"
    )]
    worker: PathBuf,
    #[arg(long, default_value = "auto")]
    stt_language: String,
    #[arg(long, default_value = "english")]
    tts_language: String,
}

struct Terminal;
impl Terminal {
    fn open() -> Result<Self> {
        terminal::enable_raw_mode()?;
        Ok(Self)
    }
}
impl Drop for Terminal {
    fn drop(&mut self) {
        let _ = terminal::disable_raw_mode();
    }
}

struct PendingSpeech {
    run: String,
    agent: String,
    buffered: String,
    next: usize,
    stopped: bool,
    fenced: bool,
}

impl PendingSpeech {
    fn clauses(&mut self, finished: bool) -> Vec<(String, usize)> {
        if self.stopped {
            return Vec::new();
        }
        let mut clauses = Vec::new();
        while self.next < self.buffered.len() {
            let suffix = &self.buffered[self.next..];
            let end = suffix
                .char_indices()
                .find_map(|(index, ch)| {
                    let boundary = index + ch.len_utf8();
                    let next = suffix[boundary..].chars().next();
                    if ch == '\n'
                        || (matches!(ch, '.' | '?' | '!') && next.is_some_and(char::is_whitespace))
                        || (index >= 210 && ch.is_whitespace())
                    {
                        Some(boundary)
                    } else {
                        None
                    }
                })
                .or(if finished { Some(suffix.len()) } else { None });
            let Some(end) = end else { break };
            let text = &suffix[..end];
            self.next += end;
            if text.trim_start().starts_with("```") {
                self.fenced = !self.fenced;
                continue;
            }
            if self.fenced || text.contains('|') {
                continue;
            }
            let plain = text.replace(['*', '#', '`', '_'], "").trim().to_owned();
            if !plain.is_empty() {
                clauses.push((plain, self.buffered[..self.next].encode_utf16().count()));
            }
        }
        clauses
    }
}

fn announce(message: &str) {
    print!("\r{message}\r\n");
}

fn main() -> Result<()> {
    let args = Cli::parse();
    let network = Network::new(args.url, args.token, args.convo)?;
    network
        .snapshot()
        .context("Open the convo and authenticate before using the microphone")?;
    let audio = audio::Audio::open()?;
    let terminal = Terminal::open()?;
    let epoch = Arc::new(AtomicU64::new(0));
    let (net_jobs, net_commands) = mpsc::channel();
    let (net_events, net_received) = mpsc::channel();
    let sender = net_events.clone();
    let actions = network.clone();
    thread::spawn(move || actions.actions(net_commands, sender));
    thread::spawn(move || network.events(net_events));
    let config = LocalConfig {
        python: args.python,
        worker: args.worker,
        model: args.model,
        stt_language: args.stt_language,
        tts_language: args.tts_language,
    };
    let (local_jobs, local_commands) = mpsc::channel();
    let (local_events, local_received) = mpsc::channel();
    let playback = audio.playback.clone();
    let active_epoch = epoch.clone();
    let sender = local_events.clone();
    thread::spawn(move || {
        if let Err(error) = local::run(config, playback, active_epoch, local_commands, sender) {
            let _ = local_events.send(LocalEvent::Error(error.to_string()));
        }
    });
    let device = format!("voice-{}", Uuid::new_v4());
    let mut voices = HashMap::new();
    let mut turns: Option<String> = None;
    let mut speech: HashMap<String, PendingSpeech> = HashMap::new();
    let mut queued = VecDeque::new();
    let mut speaking = false;
    let mut recording = false;
    let mut transcribing = false;
    let mut online = false;
    let mut refresh = true;
    let mut pending_snapshot = false;
    let mut last_snapshot = Instant::now();
    let mut muted = false;
    net_jobs.send(NetJob::Voices)?;
    announce("Space record/send · S stop speech · X stop response · Q quit");
    loop {
        while let Ok(update) = net_received.try_recv() {
            match update {
                NetEvent::Connected => {
                    online = true;
                    refresh = true;
                }
                NetEvent::Disconnected => {
                    if online {
                        announce("Voice disconnected. Reconnecting…");
                        epoch.fetch_add(1, Ordering::AcqRel);
                        audio.playback.clear();
                        queued.clear();
                        muted = true;
                    }
                    online = false;
                }
                NetEvent::Updated => {
                    refresh = true;
                    let _ = net_jobs.send(NetJob::Voices);
                }
                NetEvent::Failed(message) => {
                    pending_snapshot = false;
                    announce(message);
                }
                NetEvent::Voices(items) => {
                    voices.extend(items.into_iter().map(|voice| (voice.id, voice.voice)))
                }
                NetEvent::Snapshot(state) => {
                    pending_snapshot = false;
                    for run in state
                        .runs
                        .into_iter()
                        .filter(|run| turns.is_some() && run.turn_id == turns)
                    {
                        let Some(key) = run.message_id else { continue };
                        let message = state.messages.iter().find(|msg| msg.id == key);
                        let text = message
                            .map(|msg| {
                                let kind = if msg.parts.iter().any(|part| part.kind == "speech") {
                                    "speech"
                                } else {
                                    "text"
                                };
                                msg.parts
                                    .iter()
                                    .filter(|part| part.kind == kind)
                                    .filter_map(|part| part.text.as_deref())
                                    .collect::<Vec<_>>()
                                    .join("\n")
                            })
                            .unwrap_or_default();
                        let cursor = speech.entry(key).or_insert(PendingSpeech {
                            run: run.id,
                            agent: run.agent_id,
                            buffered: String::new(),
                            next: 0,
                            fenced: false,
                            stopped: muted,
                        });
                        if text.len() > cursor.buffered.len() {
                            cursor.buffered = text;
                        }
                        if ["cancelled", "interrupted", "failed"].contains(&run.status.as_str()) {
                            cursor.stopped = true;
                        }
                        if run.status != "running"
                            && run.status != "queued"
                            && run.status != "completed"
                            && run.status != "waiting"
                        {
                            continue;
                        }
                        for (phrase, through) in cursor.clauses(run.status != "running") {
                            if !muted {
                                queued.push_back((
                                    cursor.run.clone(),
                                    cursor.agent.clone(),
                                    through,
                                    phrase,
                                ));
                            }
                        }
                    }
                }
                NetEvent::Delta {
                    run,
                    message,
                    text,
                    offset,
                } => {
                    if muted || !online {
                        continue;
                    }
                    if let Some(cursor) = speech.get_mut(&message) {
                        if cursor.run != run || cursor.stopped {
                            continue;
                        }
                        if cursor.buffered.encode_utf16().count() == offset {
                            cursor.buffered.push_str(&text);
                            for (phrase, through) in cursor.clauses(false) {
                                queued.push_back((
                                    cursor.run.clone(),
                                    cursor.agent.clone(),
                                    through,
                                    phrase,
                                ));
                            }
                        } else {
                            refresh = true;
                        }
                    } else if turns.is_some() {
                        refresh = true;
                    }
                }
            }
        }
        while let Ok(update) = local_received.try_recv() {
            match update {
                LocalEvent::Transcript(text) => {
                    transcribing = false;
                    if text.is_empty() {
                        announce("No speech detected.");
                        continue;
                    }
                    let turn = Uuid::new_v4().to_string();
                    speech.clear();
                    muted = false;
                    turns = Some(turn.clone());
                    net_jobs.send(NetJob::Send { turn, text })?;
                    announce("Transcription sent.");
                }
                LocalEvent::SpeechReady => speaking = false,
                LocalEvent::Error(error) => {
                    transcribing = false;
                    announce(&error);
                }
            }
        }
        if online
            && refresh
            && !pending_snapshot
            && last_snapshot.elapsed() > Duration::from_millis(150)
        {
            net_jobs.send(NetJob::Snapshot)?;
            last_snapshot = Instant::now();
            pending_snapshot = true;
            refresh = false;
        }
        if !speaking && !transcribing && !recording && audio.playback.ready() {
            if let Some((run, agent, through, text)) = queued.pop_front() {
                if let Some((message, item)) = speech.iter().find(|(_, item)| item.run == run) {
                    if !item.stopped {
                        let voice = voices
                            .get(&agent)
                            .cloned()
                            .unwrap_or_else(|| "alba".to_owned());
                        local_jobs.send(LocalJob::Speak {
                            epoch: epoch.load(Ordering::Acquire),
                            message: message.clone(),
                            through,
                            voice,
                            text,
                        })?;
                        speaking = true;
                    }
                }
            }
        }
        for marker in audio.playback.played() {
            net_jobs.send(NetJob::Played {
                device: device.clone(),
                message: marker.message,
                through: marker.through,
            })?;
        }
        if !event::poll(Duration::from_millis(23))? {
            continue;
        }
        let Event::Key(key) = event::read()? else {
            continue;
        };
        if key.kind != KeyEventKind::Press {
            continue;
        }
        match key.code {
            KeyCode::Char('q') => break,
            KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => break,
            KeyCode::Char('s' | 'x') => {
                muted = true;
                epoch.fetch_add(1, Ordering::AcqRel);
                queued.clear();
                audio.playback.clear();
                if key.code == KeyCode::Char('x') {
                    if let Some(turn) = &turns {
                        net_jobs.send(NetJob::Cancel(turn.clone()))?;
                    }
                    announce("Response stopped.");
                } else {
                    announce("Playback stopped.");
                }
            }
            KeyCode::Char(' ') if recording => {
                recording = false;
                transcribing = true;
                local_jobs.send(LocalJob::Transcribe(audio.stop()))?;
                announce("Transcribing locally…");
            }
            KeyCode::Char(' ') if online && !transcribing => {
                muted = true;
                epoch.fetch_add(1, Ordering::AcqRel);
                queued.clear();
                audio.playback.clear();
                audio.start();
                recording = true;
                announce("Recording locally. Press Space to send.");
            }
            _ => (),
        }
    }
    drop(terminal);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn streams_complete_clauses_and_skips_a_code_block() {
        let mut state = PendingSpeech {
            run: String::new(),
            agent: String::new(),
            buffered: "Hello. ```rust\nprivate_code();\n```\nNext".into(),
            next: 0,
            stopped: false,
            fenced: false,
        };
        let clauses = state
            .clauses(false)
            .into_iter()
            .map(|(text, _)| text)
            .collect::<Vec<_>>();
        assert_eq!(clauses, ["Hello."]);
        assert_eq!(state.clauses(true)[0].0, "Next");
    }
}
