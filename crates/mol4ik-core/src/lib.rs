//! Mol4ikMusic core: Yandex Music auth, library, search, streaming and
//! offline downloads, written in Rust.

pub mod client;
pub mod error;
pub mod models;
pub mod sign;

pub use client::{YandexMusicClient, API_BASE};
pub use error::{Error, Result};
pub use models::{
    AccountStatus, Album, Artist, AudioQuality, DeviceCode, DevicePoll, DownloadOutcome, Library,
    StreamInfo, Track, Wave, WaveBatch, WaveFeedback,
};
