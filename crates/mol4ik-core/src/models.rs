use serde::{Deserialize, Deserializer, Serialize};

fn de_id<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    match value {
        serde_json::Value::String(s) => Ok(s),
        serde_json::Value::Number(n) => Ok(n.to_string()),
        other => Err(serde::de::Error::custom(format!("invalid id: {other}"))),
    }
}

fn de_opt_id<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Option::<serde_json::Value>::deserialize(deserializer)?;
    match value {
        None | Some(serde_json::Value::Null) => Ok(None),
        Some(serde_json::Value::String(s)) => Ok(Some(s)),
        Some(serde_json::Value::Number(n)) => Ok(Some(n.to_string())),
        Some(other) => Err(serde::de::Error::custom(format!("invalid id: {other}"))),
    }
}

/// Audio quality requested from Yandex Music.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum AudioQuality {
    /// 64–128 kbps MP3.
    Nq,
    /// 192–320 kbps MP3.
    #[default]
    Hq,
    /// FLAC (or FLAC in an M4A container when that is all Yandex offers).
    Lossless,
}

impl AudioQuality {
    pub fn api_quality(self) -> &'static str {
        match self {
            AudioQuality::Nq => "nq",
            AudioQuality::Hq => "hq",
            AudioQuality::Lossless => "lossless",
        }
    }

    pub fn stream_codecs(self) -> &'static str {
        match self {
            AudioQuality::Nq | AudioQuality::Hq => "mp3",
            AudioQuality::Lossless => "flac,flac-mp4,mp3",
        }
    }

    pub fn download_codecs(self) -> &'static str {
        match self {
            AudioQuality::Nq | AudioQuality::Hq => "mp3",
            AudioQuality::Lossless => "flac,flac-mp4",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value.to_ascii_lowercase().as_str() {
            "nq" | "low" | "64" | "128" | "192" => AudioQuality::Nq,
            "lossless" | "flac" | "1000" => AudioQuality::Lossless,
            _ => AudioQuality::Hq,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Artist {
    #[serde(default, deserialize_with = "de_opt_id")]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Album {
    #[serde(default, deserialize_with = "de_opt_id")]
    pub id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default, rename = "coverUri")]
    pub cover_uri: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Track {
    #[serde(deserialize_with = "de_id")]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub artists: Vec<Artist>,
    #[serde(default)]
    pub albums: Vec<Album>,
    #[serde(default, rename = "durationMs")]
    pub duration_ms: u64,
    #[serde(default, rename = "coverUri")]
    pub cover_uri: Option<String>,
    #[serde(default, rename = "contentWarning")]
    pub content_warning: Option<String>,
    #[serde(default)]
    pub explicit: Option<bool>,
}

impl Track {
    /// Human readable title including the "(version)" suffix when present.
    pub fn display_title(&self) -> String {
        match self.version.as_deref() {
            Some(v) if !v.is_empty() => format!("{} ({})", self.title, v),
            _ => self.title.clone(),
        }
    }

    pub fn artists_line(&self) -> String {
        self.artists
            .iter()
            .map(|a| a.name.as_str())
            .filter(|n| !n.is_empty())
            .collect::<Vec<_>>()
            .join(", ")
    }

    pub fn cover_url(&self, size: &str) -> Option<String> {
        let raw = self
            .cover_uri
            .as_deref()
            .or_else(|| self.albums.first().and_then(|a| a.cover_uri.as_deref()))?;
        cover_url(raw, size)
    }

    pub fn is_explicit(&self) -> bool {
        self.explicit.unwrap_or(false) || self.content_warning.as_deref() == Some("explicit")
    }
}

/// Turns Yandex' `avatars.yandex.net/.../%%` cover template into a real URL.
pub fn cover_url(raw: &str, size: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    let filled = raw.replace("%%", size);
    if filled.starts_with("https://") {
        Some(filled)
    } else if filled.starts_with("http://") {
        Some(filled.replacen("http://", "https://", 1))
    } else {
        Some(format!("https://{filled}"))
    }
}

/// Response of `https://oauth.yandex.ru/device/code`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceCode {
    pub device_code: String,
    pub user_code: String,
    #[serde(alias = "verification_uri")]
    pub verification_url: String,
    #[serde(default = "default_interval")]
    pub interval: u64,
    #[serde(default)]
    pub expires_in: u64,
}

fn default_interval() -> u64 {
    5
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountStatus {
    pub uid: String,
    pub login: String,
    pub name: String,
    pub has_plus: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub user: AccountStatus,
    pub total_liked: u64,
    pub tracks: Vec<Track>,
}

/// A directly playable audio URL plus metadata about the selected variant.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamInfo {
    pub track_id: String,
    pub url: String,
    #[serde(default)]
    pub codec: String,
    #[serde(default)]
    pub bitrate_kbps: u32,
    /// True when the URL is served by Yandex' CDN after resolving the API redirect.
    #[serde(default)]
    pub resolved: bool,
}

/// Result of a finished offline download.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadOutcome {
    pub track_id: String,
    pub path: String,
    pub codec: String,
    pub bitrate_kbps: u32,
    pub bytes: u64,
}

/// Response of the device-token poll endpoint.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum DevicePoll {
    Success {
        access_token: String,
    },
    Pending,
    SlowDown,
    Error {
        error: String,
        #[serde(default)]
        error_description: String,
    },
}

/// One radio station ("wave") from the Yandex rotor API.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Wave {
    /// Station id as used in rotor URLs, for example `user:onyourwave`.
    pub id: String,
    /// Human readable name, for example "Моя волна".
    pub name: String,
    /// Dashboard group the station belongs to (personal, genres, moods…).
    #[serde(default)]
    pub group: String,
    /// Optional short description shown under the name.
    #[serde(default)]
    pub description: String,
}

/// A batch of recommended tracks plus the id needed for feedback calls.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaveBatch {
    /// Rotor batch id; pass it back when sending like/dislike/skip feedback.
    #[serde(default)]
    pub batch_id: String,
    /// The recommended tracks in play order.
    pub tracks: Vec<Track>,
}

/// Feedback the user can send about the currently playing wave track.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WaveFeedback {
    Like,
    Dislike,
    Skip,
    TrackFinished,
    RadioStarted,
}

impl WaveFeedback {
    /// Parses the value sent from the UI.
    pub fn parse(raw: &str) -> Self {
        match raw {
            "dislike" => Self::Dislike,
            "skip" => Self::Skip,
            "track_finished" => Self::TrackFinished,
            "radio_started" => Self::RadioStarted,
            _ => Self::Like,
        }
    }

    /// The `type` parameter expected by the rotor feedback endpoint.
    pub fn as_api_str(self) -> &'static str {
        match self {
            Self::Like => "like",
            Self::Dislike => "dislike",
            Self::Skip => "skip",
            Self::TrackFinished => "trackFinished",
            Self::RadioStarted => "radioStarted",
        }
    }
}
