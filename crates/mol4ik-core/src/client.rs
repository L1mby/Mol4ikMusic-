//! Client for the Yandex Music API and the Yandex OAuth device flow.

use crate::error::{Error, Result};
use crate::models::{
    AccountStatus, AudioQuality, DeviceCode, DevicePoll, DownloadOutcome, Library, StreamInfo,
    Track, Wave, WaveBatch, WaveFeedback,
};
use crate::sign::{self, is_allowed_cdn_url, is_audio_api_url};
use futures_util::StreamExt;
use reqwest::header::{AUTHORIZATION, LOCATION, RANGE};
use reqwest::{Client, Method, RequestBuilder};
use serde_json::Value;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;
use url::Url;

pub const API_BASE: &str = "https://api.music.yandex.net";
const OAUTH_DEVICE_CODE: &str = "https://oauth.yandex.ru/device/code";
const OAUTH_TOKEN: &str = "https://oauth.yandex.ru/token";
const CLIENT_ID: &str = "23cabbbdc6cd418abb4b39c32c41195d";
const CLIENT_SECRET: &str = "53bc75238f0c4d08a118e51fe9203300";
const ANDROID_CLIENT_HEADER: &str = "YandexMusicAndroid/24023621";
const DESKTOP_CLIENT_HEADER: &str = "YandexMusicDesktopAppWindows/2.2.0";
const USER_AGENT: &str = "Mol4ikMusic/0.1 (Android)";

/// Stateless auth client. A token is attached to API calls via `set_token`.
#[derive(Debug, Clone)]
pub struct YandexMusicClient {
    http: Client,
    token: Option<String>,
}

impl Default for YandexMusicClient {
    fn default() -> Self {
        Self::new().expect("failed to build HTTP client")
    }
}

impl YandexMusicClient {
    pub fn new() -> Result<Self> {
        let http = Client::builder()
            // Audio links answer with a redirect to the CDN. We resolve it
            // ourselves so the destination host can be validated.
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(30))
            .build()?;
        Ok(Self { http, token: None })
    }

    pub fn with_token(token: impl Into<String>) -> Result<Self> {
        let mut client = Self::new()?;
        client.set_token(token);
        Ok(client)
    }

    pub fn set_token(&mut self, token: impl Into<String>) {
        let raw = token.into();
        let raw = raw.trim();
        let raw = raw
            .strip_prefix("OAuth ")
            .or_else(|| raw.strip_prefix("Bearer "))
            .unwrap_or(raw)
            .trim();
        self.token = if raw.is_empty() {
            None
        } else {
            Some(raw.to_string())
        };
    }

    pub fn token(&self) -> Option<&str> {
        self.token.as_deref()
    }

    // --------------------------------------------------------------
    // Yandex OAuth device flow
    // --------------------------------------------------------------

    /// Starts the device login flow. Show `user_code` and open
    /// `verification_url`, then poll with [`Self::poll_device_token`].
    pub async fn device_code(&self) -> Result<DeviceCode> {
        let device_id = format!("mol4ik_{}_{}", now_ts(), std::process::id());
        let resp = self
            .http
            .post(OAUTH_DEVICE_CODE)
            .form(&[
                ("client_id", CLIENT_ID),
                ("client_secret", CLIENT_SECRET),
                ("device_id", device_id.as_str()),
                ("device_name", "Mol4ikMusic"),
            ])
            .send()
            .await?;
        let status = resp.status();
        let text = resp.text().await?;
        if !status.is_success() {
            return Err(Error::Auth(format!(
                "device code HTTP {status}: {}",
                snippet(&text)
            )));
        }
        Ok(serde_json::from_str(&text)?)
    }

    /// Polls the OAuth token endpoint once. Callers should wait `interval`
    /// seconds between polls and stop after `expires_in` seconds.
    pub async fn poll_device_token(&self, device_code: &str) -> Result<DevicePoll> {
        let resp = self
            .http
            .post(OAUTH_TOKEN)
            .form(&[
                ("grant_type", "device_code"),
                ("code", device_code),
                ("client_id", CLIENT_ID),
                ("client_secret", CLIENT_SECRET),
            ])
            .send()
            .await?;
        let status = resp.status();
        let text = resp.text().await?;
        let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        if let Some(token) = value.get("access_token").and_then(Value::as_str) {
            return Ok(DevicePoll::Success {
                access_token: token.to_string(),
            });
        }
        match value.get("error").and_then(Value::as_str) {
            Some("authorization_pending") => Ok(DevicePoll::Pending),
            Some("slow_down") => Ok(DevicePoll::SlowDown),
            Some(code) => Ok(DevicePoll::Error {
                error: code.to_string(),
                error_description: value
                    .get("error_description")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
            }),
            None if status.is_success() => Ok(DevicePoll::Pending),
            None => Err(Error::Auth(format!(
                "token HTTP {status}: {}",
                snippet(&text)
            ))),
        }
    }

    // --------------------------------------------------------------
    // Account / library / search
    // --------------------------------------------------------------

    pub async fn account_status(&self) -> Result<AccountStatus> {
        let value = self.get_json("/account/status").await?;
        let account = value
            .pointer("/result/account")
            .ok_or_else(|| Error::Api("account status has no result.account".into()))?;
        let uid = json_id(account.get("uid"))
            .ok_or_else(|| Error::Api("account status has no uid".into()))?;
        let login = account
            .get("login")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let name = account
            .get("fullName")
            .or_else(|| account.get("displayName"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(login.as_str())
            .to_string();
        let has_plus = value
            .pointer("/result/plus/hasPlus")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        Ok(AccountStatus {
            uid,
            login,
            name,
            has_plus,
        })
    }

    /// Fetches the liked tracks of the logged-in account, in chunks of 200.
    pub async fn library(&self) -> Result<Library> {
        let user = self.account_status().await?;
        let value = self
            .get_json(&format!("/users/{}/likes/tracks", user.uid))
            .await?;
        let ids: Vec<String> = value
            .pointer("/result/library/tracks")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(|t| json_id(t.get("id"))).collect())
            .unwrap_or_default();
        let total_liked = ids.len() as u64;
        if ids.is_empty() {
            return Ok(Library {
                user,
                total_liked,
                tracks: Vec::new(),
            });
        }

        let mut tracks = Vec::with_capacity(ids.len());
        for chunk in ids.chunks(200) {
            let joined = chunk.join(",");
            let value = self
                .send(
                    self.api(Method::POST, "/tracks")
                        .form(&[("track-ids", joined.as_str())]),
                )
                .await?;
            if let Some(items) = value.get("result").and_then(Value::as_array) {
                for item in items {
                    if let Ok(track) = serde_json::from_value::<Track>(item.clone()) {
                        tracks.push(track);
                    }
                }
            }
        }

        Ok(Library {
            user,
            total_liked,
            tracks,
        })
    }

    pub async fn search(&self, query: &str) -> Result<Vec<Track>> {
        let value = self
            .send(self.api(Method::GET, "/search").query(&[
                ("text", query),
                ("type", "all"),
                ("page", "0"),
                ("nocorrect", "false"),
            ]))
            .await?;
        let items = value
            .pointer("/result/tracks/results")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        Ok(items
            .into_iter()
            .filter_map(|item| serde_json::from_value::<Track>(item).ok())
            .collect())
    }

    /// Fetches one or more tracks by id.
    pub async fn tracks(&self, ids: &[String]) -> Result<Vec<Track>> {
        let mut out = Vec::new();
        for chunk in ids.chunks(200) {
            let joined = chunk.join(",");
            let value = self
                .send(
                    self.api(Method::POST, "/tracks")
                        .form(&[("track-ids", joined.as_str())]),
                )
                .await?;
            if let Some(items) = value.get("result").and_then(Value::as_array) {
                for item in items {
                    out.push(serde_json::from_value::<Track>(item.clone())?);
                }
            }
        }
        Ok(out)
    }

    // --------------------------------------------------------------
    // Streaming
    // --------------------------------------------------------------

    /// Resolves a playable URL. Tries the signed desktop `/get-file-info`
    /// endpoint first (direct stream, real 320/FLAC) and falls back to the
    /// legacy `/tracks/{id}/download-info` XML flow.
    pub async fn stream_url(&self, track_id: &str, quality: AudioQuality) -> Result<StreamInfo> {
        let mut file_info_error = None;
        if self.token.is_some() {
            match self.stream_url_file_info(track_id, quality).await {
                Ok(info) => return Ok(info),
                Err(err) => file_info_error = Some(err),
            }
        }
        match self.stream_url_legacy(track_id, quality).await {
            Ok(info) => Ok(info),
            Err(legacy_error) => match file_info_error {
                Some(file_info_error) => Err(Error::Api(format!(
                    "get-file-info failed ({file_info_error}); download-info failed ({legacy_error})"
                ))),
                None => Err(legacy_error),
            },
        }
    }

    async fn stream_url_file_info(
        &self,
        track_id: &str,
        quality: AudioQuality,
    ) -> Result<StreamInfo> {
        let token = self
            .token
            .as_deref()
            .ok_or_else(|| Error::Auth("token required for streaming".into()))?;
        let ts = now_ts();
        let quality_str = quality.api_quality();
        let codecs = quality.stream_codecs();
        let transports = "raw";
        let sign = sign::stream_signature(ts, track_id, quality_str, codecs, transports);

        let resp = self
            .http
            .get(format!("{API_BASE}/get-file-info"))
            .query(&[
                ("ts", ts.to_string()),
                ("trackId", track_id.to_string()),
                ("quality", quality_str.to_string()),
                ("codecs", codecs.to_string()),
                ("transports", transports.to_string()),
                ("sign", sign),
            ])
            .header(AUTHORIZATION, auth_value(token))
            .header("X-Yandex-Music-Client", DESKTOP_CLIENT_HEADER)
            .header("X-Yandex-Music-Frontend", "new")
            .header("X-Yandex-Music-Without-Invocation-Info", "1")
            .header("Accept", "application/json")
            .send()
            .await?;
        let value = read_json_response(resp).await?;
        let info = value
            .get("downloadInfo")
            .ok_or_else(|| Error::Api("get-file-info returned no downloadInfo".into()))?;
        let url = info
            .get("url")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| Error::Api("get-file-info returned no url".into()))?;
        let transport = info
            .get("transport")
            .and_then(Value::as_str)
            .unwrap_or("raw");
        let has_key = info
            .get("key")
            .and_then(Value::as_str)
            .map(|k| !k.is_empty())
            .unwrap_or(false);
        if transport == "encraw" || has_key {
            return Err(Error::Unsupported(
                "encrypted audio stream cannot be played directly".into(),
            ));
        }

        let resolved_url = self.resolve_audio_url(url).await?;
        Ok(StreamInfo {
            track_id: track_id.to_string(),
            url: resolved_url,
            codec: info
                .get("codec")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            bitrate_kbps: info.get("bitrate").and_then(Value::as_u64).unwrap_or(0) as u32,
            resolved: true,
        })
    }

    async fn stream_url_legacy(&self, track_id: &str, quality: AudioQuality) -> Result<StreamInfo> {
        let token = self
            .token
            .as_deref()
            .ok_or_else(|| Error::Auth("token required for streaming".into()))?;
        let value = self
            .get_json(&format!("/tracks/{track_id}/download-info"))
            .await?;
        let options = value
            .get("result")
            .and_then(Value::as_array)
            .ok_or_else(|| Error::Api("download-info has no variants".into()))?;
        if options.is_empty() {
            return Err(Error::Api("download-info returned no variants".into()));
        }

        // Prefer full tracks over 30 second previews.
        let full: Vec<&Value> = options
            .iter()
            .filter(|o| !o.get("preview").and_then(Value::as_bool).unwrap_or(false))
            .collect();
        let pool: Vec<&Value> = if full.is_empty() {
            options.iter().collect()
        } else {
            full
        };

        let by_codec = |codec: &str| -> Vec<&Value> {
            pool.iter()
                .copied()
                .filter(|o| o.get("codec").and_then(Value::as_str) == Some(codec))
                .collect()
        };
        let flac = by_codec("flac");
        let mp3 = by_codec("mp3");

        let target_bitrate: i64 = match quality {
            AudioQuality::Lossless => 9999,
            AudioQuality::Hq => 320,
            AudioQuality::Nq => 128,
        };
        let mut candidates: Vec<&Value> = match quality {
            AudioQuality::Lossless if !flac.is_empty() => flac,
            _ if !mp3.is_empty() => mp3,
            _ if !flac.is_empty() => flac,
            _ => pool,
        };
        candidates.sort_by_key(|option| {
            let bitrate = option
                .get("bitrateInKbps")
                .and_then(Value::as_u64)
                .unwrap_or(0) as i64;
            ((bitrate - target_bitrate).abs(), -bitrate)
        });
        let selected = candidates
            .first()
            .copied()
            .ok_or_else(|| Error::Api("download-info has no usable variant".into()))?;
        let codec = selected
            .get("codec")
            .and_then(Value::as_str)
            .unwrap_or("mp3");
        let bitrate_kbps = selected
            .get("bitrateInKbps")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32;
        let download_info_url = selected
            .get("downloadInfoUrl")
            .and_then(Value::as_str)
            .ok_or_else(|| Error::Api("download-info variant has no URL".into()))?;

        let xml = self
            .http
            .get(download_info_url)
            .header(AUTHORIZATION, auth_value(token))
            .header("X-Yandex-Music-Client", ANDROID_CLIENT_HEADER)
            .send()
            .await?
            .text()
            .await?;
        let host = xml_field(&xml, "host")
            .ok_or_else(|| Error::Api("download-info XML has no host".into()))?;
        let path = xml_field(&xml, "path")
            .ok_or_else(|| Error::Api("download-info XML has no path".into()))?;
        let ts = xml_field(&xml, "ts")
            .ok_or_else(|| Error::Api("download-info XML has no ts".into()))?;
        let s = xml_field(&xml, "s")
            .ok_or_else(|| Error::Api("download-info XML has no signature".into()))?;
        let hash = sign::legacy_signature(&path, &s);
        let endpoint = if codec == "flac" {
            "get-flac"
        } else {
            "get-mp3"
        };
        let direct = format!("https://{host}/{endpoint}/{hash}/{ts}{path}");
        let url = self.resolve_audio_url(&direct).await?;
        Ok(StreamInfo {
            track_id: track_id.to_string(),
            url,
            codec: codec.to_string(),
            bitrate_kbps,
            resolved: true,
        })
    }

    /// Follows the one allowed redirect from the API to the Yandex CDN.
    async fn resolve_audio_url(&self, raw: &str) -> Result<String> {
        let url = Url::parse(raw)?;
        if is_allowed_cdn_url(&url) {
            return Ok(url.to_string());
        }
        if !is_audio_api_url(&url) {
            return Err(Error::Api(format!(
                "unexpected audio URL host: {}",
                url.host_str().unwrap_or("?")
            )));
        }
        let resp = self
            .http
            .get(url.as_str())
            .header(RANGE, "bytes=0-0")
            .header("User-Agent", "YandexMusicAndroid/24023621")
            .send()
            .await?;
        let status = resp.status();
        if status.is_redirection() {
            let location = resp
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| Error::Api("audio redirect has no Location".into()))?;
            let target = url.join(location)?;
            if !is_allowed_cdn_url(&target) {
                return Err(Error::Api(format!(
                    "redirect left the Yandex CDN: {}",
                    target.host_str().unwrap_or("?")
                )));
            }
            Ok(target.to_string())
        } else if status.is_success() {
            Ok(raw.to_string())
        } else {
            Err(Error::Api(format!("audio redirect HTTP {status}")))
        }
    }

    // --------------------------------------------------------------
    // Rotor waves (radio stations)
    // --------------------------------------------------------------

    /// Lists every wave available to the account: the personal station, then
    /// genre, mood and activity stations grouped the same way the official
    /// client shows them.
    pub async fn waves(&self) -> Result<Vec<Wave>> {
        let dashboard = self.get_json("/rotor/stations/dashboard").await?;
        let mut waves = collect_waves(&dashboard);
        if waves.is_empty() {
            // Older accounts answer the dashboard call with an empty list; the
            // legacy endpoint still returns every station in one flat array.
            let flat = self.get_json("/rotor/stations/list").await?;
            waves = collect_waves(&flat);
        }
        Ok(waves)
    }

    /// Fetches the next batch of recommendations for one station.
    pub async fn wave_tracks(&self, station: &str) -> Result<WaveBatch> {
        let path = format!("/rotor/station/{}/tracks", station_segment(station)?);
        let value = self
            .send(self.api(Method::GET, &path).query(&[("settings2", "true")]))
            .await?;
        let batch_id = value
            .pointer("/result/batchId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let mut tracks = Vec::new();
        if let Some(sequence) = value.pointer("/result/sequence").and_then(Value::as_array) {
            for item in sequence {
                let Some(track) = item.get("track").or_else(|| item.get("trackFull")) else {
                    continue;
                };
                // A single malformed entry must not drop the whole batch.
                if let Ok(track) = serde_json::from_value::<Track>(track.clone()) {
                    tracks.push(track);
                }
            }
        }
        Ok(WaveBatch { batch_id, tracks })
    }

    /// Reports like/dislike/skip so the rotor adjusts the following batches.
    pub async fn wave_feedback(
        &self,
        station: &str,
        feedback: WaveFeedback,
        track_id: &str,
        batch_id: &str,
    ) -> Result<()> {
        let path = format!("/rotor/station/{}/feedback", station_segment(station)?);
        let mut form: Vec<(&str, String)> = vec![
            ("type", feedback.as_api_str().to_string()),
            ("trackId", track_id.to_string()),
        ];
        if !batch_id.is_empty() {
            form.push(("batchId", batch_id.to_string()));
        }
        self.send(self.api(Method::POST, &path).form(&form)).await?;
        Ok(())
    }

    // --------------------------------------------------------------
    // Offline download
    // --------------------------------------------------------------

    /// Downloads a track to `dest`, reporting `(downloaded, total)` bytes.
    pub async fn download_track<F>(
        &self,
        track_id: &str,
        quality: AudioQuality,
        dest: &Path,
        progress: F,
    ) -> Result<DownloadOutcome>
    where
        F: FnMut(u64, Option<u64>) + Send,
    {
        let info = self.stream_url(track_id, quality).await?;
        self.download_resolved(&info, dest, progress).await
    }

    /// Downloads an already resolved stream. Useful when the caller needs the
    /// codec first (for example to pick the file extension).
    pub async fn download_resolved<F>(
        &self,
        info: &StreamInfo,
        dest: &Path,
        mut progress: F,
    ) -> Result<DownloadOutcome>
    where
        F: FnMut(u64, Option<u64>) + Send,
    {
        let resp = self
            .http
            .get(&info.url)
            .header("User-Agent", "YandexMusicAndroid/24023621")
            .send()
            .await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(Error::Api(format!("audio download HTTP {status}")));
        }
        let total = resp.content_length();
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let mut file = tokio::fs::File::create(dest).await?;
        let mut downloaded = 0u64;
        let mut stream = resp.bytes_stream();
        progress(0, total);
        while let Some(chunk) = stream.next().await {
            let chunk = chunk?;
            file.write_all(&chunk).await?;
            downloaded += chunk.len() as u64;
            progress(downloaded, total);
        }
        file.flush().await?;
        Ok(DownloadOutcome {
            track_id: info.track_id.clone(),
            path: dest.to_string_lossy().to_string(),
            codec: info.codec.clone(),
            bitrate_kbps: info.bitrate_kbps,
            bytes: downloaded,
        })
    }

    // --------------------------------------------------------------
    // Internal helpers
    // --------------------------------------------------------------

    fn api(&self, method: Method, path: &str) -> RequestBuilder {
        let mut builder = self
            .http
            .request(method, format!("{API_BASE}{path}"))
            .header("X-Yandex-Music-Client", ANDROID_CLIENT_HEADER)
            .header("Accept", "application/json");
        if let Some(token) = self.token.as_deref() {
            builder = builder.header(AUTHORIZATION, auth_value(token));
        }
        builder
    }

    async fn get_json(&self, path: &str) -> Result<Value> {
        self.send(self.api(Method::GET, path)).await
    }

    async fn send(&self, builder: RequestBuilder) -> Result<Value> {
        let resp = builder.send().await?;
        read_json_response(resp).await
    }
}

/// Reads a response body as JSON and converts HTTP/API errors into [`Error`].
async fn read_json_response(resp: reqwest::Response) -> Result<Value> {
    let status = resp.status();
    let text = resp.text().await?;
    let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if !status.is_success() {
        let message = value
            .get("error")
            .and_then(Value::as_str)
            .or_else(|| value.get("message").and_then(Value::as_str))
            .map(str::to_string)
            .unwrap_or_else(|| snippet(&text));
        return Err(Error::Api(format!("HTTP {status}: {message}")));
    }
    if let Some(err) = value.get("error").and_then(Value::as_str) {
        if !err.is_empty() {
            return Err(Error::Api(err.to_string()));
        }
    }
    Ok(value)
}

fn auth_value(token: &str) -> String {
    format!("OAuth {token}")
}

fn now_ts() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Validates a station id and keeps the colon that separates its kind from its
/// name (`user:onyourwave`), which the API expects unescaped in the path.
fn station_segment(station: &str) -> Result<String> {
    let trimmed = station.trim();
    let valid = !trimmed.is_empty()
        && trimmed.len() <= 120
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '_' | '-' | '.'));
    if valid {
        Ok(trimmed.to_string())
    } else {
        Err(Error::Api(format!("invalid station id: {station}")))
    }
}

/// Flattens either rotor payload shape into a wave list: the dashboard groups
/// stations under `stations`, while the legacy list returns them directly.
fn collect_waves(value: &Value) -> Vec<Wave> {
    let mut waves = Vec::new();
    let Some(items) = value.pointer("/result/stations").and_then(Value::as_array) else {
        return waves;
    };
    for item in items {
        if let Some(nested) = item.get("stations").and_then(Value::as_array) {
            let group = item.get("name").and_then(Value::as_str).unwrap_or_default();
            for station in nested {
                if let Some(wave) = wave_from_json(station, group) {
                    waves.push(wave);
                }
            }
        } else if let Some(wave) = wave_from_json(item, "") {
            waves.push(wave);
        }
    }
    waves
}

fn wave_from_json(station: &Value, group: &str) -> Option<Wave> {
    let id = station
        .get("id")
        .and_then(Value::as_str)
        .or_else(|| station.get("stationId").and_then(Value::as_str))?
        .to_string();
    if station_segment(&id).is_err() {
        return None;
    }
    let name = station
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.trim().is_empty())
        .or_else(|| station.get("title").and_then(Value::as_str))
        .unwrap_or("Волна")
        .trim()
        .to_string();
    let description = station
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    Some(Wave {
        id,
        name,
        group: group.to_string(),
        description,
    })
}

fn snippet(text: &str) -> String {
    let trimmed = text.trim();
    if trimmed.len() > 200 {
        format!("{}…", &trimmed[..200])
    } else {
        trimmed.to_string()
    }
}

fn json_id(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn xml_field(xml: &str, field: &str) -> Option<String> {
    let open = format!("<{field}>");
    let close = format!("</{field}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)? + start;
    Some(xml[start..end].trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_grouped_dashboard_stations() {
        let payload = json!({
            "result": {
                "stations": [
                    {
                        "name": "Персональные",
                        "stations": [
                            { "id": "user:onyourwave", "name": "Моя волна" },
                            { "id": "user:collection", "name": "Мне нравится" }
                        ]
                    },
                    {
                        "name": "Жанры",
                        "stations": [{ "id": "genre:pop", "name": "Поп" }]
                    }
                ]
            }
        });
        let waves = collect_waves(&payload);
        assert_eq!(waves.len(), 3);
        assert_eq!(waves[0].id, "user:onyourwave");
        assert_eq!(waves[0].group, "Персональные");
        assert_eq!(waves[2].group, "Жанры");
    }

    #[test]
    fn parses_flat_legacy_station_list() {
        let payload = json!({
            "result": {
                "stations": [
                    { "id": "mood:happy", "name": "Хорошее настроение" },
                    { "id": "bad id!", "name": "Сломана" },
                    { "id": "activity:work", "description": "Для работы" }
                ]
            }
        });
        let waves = collect_waves(&payload);
        assert_eq!(waves.len(), 2, "station with an invalid id is dropped");
        assert_eq!(waves[1].id, "activity:work");
        assert_eq!(waves[1].name, "Волна", "name falls back when missing");
        assert_eq!(waves[1].description, "Для работы");
    }

    #[test]
    fn station_segment_keeps_the_kind_prefix() {
        assert_eq!(
            station_segment("user:onyourwave").unwrap(),
            "user:onyourwave"
        );
        assert!(station_segment("").is_err());
        assert!(station_segment("user:onyourwave/../../admin").is_err());
        assert!(station_segment("user:onyourwave?x=1").is_err());
    }

    #[test]
    fn feedback_types_match_rotor_names() {
        assert_eq!(WaveFeedback::parse("like").as_api_str(), "like");
        assert_eq!(WaveFeedback::parse("dislike").as_api_str(), "dislike");
        assert_eq!(WaveFeedback::parse("skip").as_api_str(), "skip");
        assert_eq!(
            WaveFeedback::parse("track_finished").as_api_str(),
            "trackFinished"
        );
    }
}
