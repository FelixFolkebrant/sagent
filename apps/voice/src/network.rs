use anyhow::{bail, Context, Result};
use reqwest::blocking::{Client, RequestBuilder};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::sync::mpsc::{Receiver, Sender};
use std::thread;
use std::time::Duration;

#[derive(Clone)]
pub struct Network {
    url: String,
    token: Option<String>,
    convo: String,
    client: Client,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub agent_id: String,
    pub turn_id: Option<String>,
    pub message_id: Option<String>,
    pub status: String,
}

#[derive(Deserialize)]
pub struct Part {
    #[serde(rename = "type")]
    pub kind: String,
    pub text: Option<String>,
}

#[derive(Deserialize)]
pub struct Message {
    pub id: String,
    pub parts: Vec<Part>,
}

#[derive(Deserialize)]
pub struct Snapshot {
    pub messages: Vec<Message>,
    pub runs: Vec<Run>,
}

#[derive(Deserialize)]
pub struct Voice {
    pub id: String,
    pub voice: String,
}

#[derive(Deserialize)]
struct Voices {
    agents: Vec<Voice>,
}

pub enum NetJob {
    Snapshot,
    Voices,
    Send {
        turn: String,
        text: String,
    },
    Cancel(String),
    Played {
        device: String,
        message: String,
        through: usize,
    },
}

pub enum NetEvent {
    Snapshot(Snapshot),
    Voices(Vec<Voice>),
    Connected,
    Disconnected,
    Updated,
    Delta {
        run: String,
        message: String,
        text: String,
        offset: usize,
    },
    Failed(&'static str),
}

impl Network {
    pub fn new(url: String, token: Option<String>, convo: String) -> Result<Self> {
        let parsed = reqwest::Url::parse(&url)?;
        if parsed.scheme() != "https"
            && !(parsed.scheme() == "http"
                && matches!(
                    parsed.host_str(),
                    Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
                ))
        {
            bail!("Use HTTPS for a remote workspace");
        }
        if !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
        {
            bail!("Use the workspace origin without credentials or URL parameters");
        }
        if !convo
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            bail!("Invalid convo ID");
        }
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self {
            url: url.trim_end_matches('/').to_owned(),
            token,
            convo,
            client,
        })
    }

    fn authenticate(&self, request: RequestBuilder) -> RequestBuilder {
        if let Some(token) = &self.token {
            request.bearer_auth(token)
        } else {
            request
        }
    }

    pub fn snapshot(&self) -> Result<Snapshot> {
        self.authenticate(
            self.client
                .get(format!("{}/api/convos/{}", self.url, self.convo)),
        )
        .timeout(Duration::from_secs(8))
        .send()?
        .error_for_status()?
        .json()
        .context("Reading convo state")
    }

    fn voices(&self) -> Result<Vec<Voice>> {
        let state: Voices = self
            .authenticate(self.client.get(format!("{}/api/workspace", self.url)))
            .timeout(Duration::from_secs(8))
            .send()?
            .error_for_status()?
            .json()?;
        Ok(state.agents)
    }

    fn send(&self, path: String, payload: Value) -> Result<()> {
        self.authenticate(self.client.post(format!("{}/api/{}", self.url, path)))
            .json(&payload)
            .timeout(Duration::from_secs(8))
            .send()?
            .error_for_status()?;
        Ok(())
    }

    pub fn actions(self, jobs: Receiver<NetJob>, events: Sender<NetEvent>) {
        for job in jobs {
            let feedback = match job {
                NetJob::Snapshot => self
                    .snapshot()
                    .map(NetEvent::Snapshot)
                    .unwrap_or(NetEvent::Failed("Could not load convo state.")),
                NetJob::Voices => self
                    .voices()
                    .map(NetEvent::Voices)
                    .unwrap_or(NetEvent::Failed("Could not load agent voices.")),
                NetJob::Send { turn, text } => {
                    let result = self.send(
                        format!("convos/{}/messages", self.convo),
                        json!({ "requestId": turn, "text": text }),
                    );
                    if result.is_err() {
                        NetEvent::Failed("The transcription could not be submitted. Check the browser before retrying.")
                    } else {
                        NetEvent::Updated
                    }
                }
                NetJob::Cancel(turn) => {
                    if self
                        .send(
                            format!("convos/{}/turns/{}/cancel", self.convo, turn),
                            json!({}),
                        )
                        .is_err()
                    {
                        NetEvent::Failed("Could not stop the response.")
                    } else {
                        NetEvent::Updated
                    }
                }
                NetJob::Played {
                    device,
                    message,
                    through,
                } => {
                    let _ = self.send(
                        "playback".to_owned(),
                        json!({ "device": device, "messageId": message, "playedThrough": through }),
                    );
                    continue;
                }
            };
            if events.send(feedback).is_err() {
                break;
            }
        }
    }

    pub fn events(self, events: Sender<NetEvent>) {
        loop {
            let client = Client::builder()
                .connect_timeout(Duration::from_secs(5))
                .timeout(None)
                .tcp_keepalive(Duration::from_secs(30))
                .redirect(reqwest::redirect::Policy::none())
                .build();
            if let Ok(client) = client {
                let response = self
                    .authenticate(
                        client
                            .get(format!("{}/api/events", self.url))
                            .query(&[("convo", &self.convo)]),
                    )
                    .send()
                    .and_then(|response| response.error_for_status());
                if let Ok(stream) = response {
                    for line in BufReader::new(stream).lines() {
                        let Ok(line) = line else { break };
                        let Some(event) = line.strip_prefix("data: ") else {
                            continue;
                        };
                        let Ok(value) = serde_json::from_str::<Value>(event) else {
                            continue;
                        };
                        let Some(event) = decode_event(&value) else {
                            continue;
                        };
                        if events.send(event).is_err() {
                            return;
                        }
                    }
                }
            }
            if events.send(NetEvent::Disconnected).is_err() {
                break;
            }
            thread::sleep(Duration::from_secs(2));
        }
    }
}

fn decode_event(value: &Value) -> Option<NetEvent> {
    match value["type"].as_str()? {
        "connected" => Some(NetEvent::Connected),
        "convo.changed" => Some(NetEvent::Updated),
        "workspace.changed" if value["scope"] == "agents" => Some(NetEvent::Updated),
        "message.delta" => Some(NetEvent::Delta {
            run: value["runId"].as_str()?.to_owned(),
            message: value["messageId"].as_str()?.to_owned(),
            text: value["text"].as_str()?.to_owned(),
            offset: value["offset"].as_u64()? as usize,
        }),
        _ => None,
    }
}
