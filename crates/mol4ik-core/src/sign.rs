//! Yandex Music request signing and URL validation.
//!
//! The signing secrets below are the public keys that the official desktop
//! client ships with. They are not user credentials.

use base64::Engine as _;
use hmac::{Hmac, Mac};
use sha2::Sha256;

/// Secret used by `/get-file-info`.
pub const FILE_INFO_SECRET: &str = "kzqU4XhfCaY6B6JTHODeq5";
/// Secret used by the legacy `download-info` XML flow.
pub const LEGACY_DOWNLOAD_SECRET: &str = "XGRlBW9FXlekgbPrRHuSiA";

/// Signature for `/get-file-info`:
/// `base64(hmac_sha256(key, ts + trackId + quality + codecs(no commas) + transports))`
/// with the trailing `=` padding removed (matching the official client).
pub fn stream_signature(
    ts: u64,
    track_id: &str,
    quality: &str,
    codecs: &str,
    transports: &str,
) -> String {
    let message = format!(
        "{ts}{track_id}{quality}{}{transports}",
        codecs.replace(',', "")
    );
    let mut mac = Hmac::<Sha256>::new_from_slice(FILE_INFO_SECRET.as_bytes())
        .expect("HMAC accepts keys of any size");
    mac.update(message.as_bytes());
    let mut encoded = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());
    encoded.pop();
    encoded
}

/// Signature for the legacy `download-info` endpoint (plain MD5).
pub fn legacy_signature(path: &str, s: &str) -> String {
    let path = path.strip_prefix('/').unwrap_or(path);
    let input = format!("{LEGACY_DOWNLOAD_SECRET}{path}{s}");
    format!("{:x}", md5::compute(input.as_bytes()))
}

/// Checks that a URL is the Yandex API endpoint that issues audio redirects.
pub fn is_audio_api_url(url: &url::Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("api.music.yandex.net")
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(url.port(), None | Some(443))
        && (url.path().starts_with("/get-mp3/") || url.path().starts_with("/get-flac/"))
}

/// Checks that a redirected media URL points at a Yandex CDN host over HTTPS.
pub fn is_allowed_cdn_url(url: &url::Url) -> bool {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if !matches!(url.port(), None | Some(443)) {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    const SUFFIXES: &[&str] = &[".yandex.net", ".yandex.ru", ".yandex.com", ".yandexcdn.net"];
    SUFFIXES.iter().any(|suffix| host.ends_with(suffix))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stream_signature_matches_official_client() {
        // Vector computed with the same HMAC in Node.js crypto.
        let sig = stream_signature(
            1_700_000_000,
            "12345",
            "lossless",
            "flac,flac-mp4,mp3",
            "raw",
        );
        assert_eq!(sig, "A/kdA/aKJW9GjSlebAKRZmLjpuJQZytQBUejEgsvaAg");
    }

    #[test]
    fn legacy_signature_matches_reference_md5() {
        assert_eq!(
            legacy_signature("/path/audio", "secret"),
            "65dfe31769455989189b49c011ed8d21"
        );
    }

    #[test]
    fn url_validation() {
        let ok = url::Url::parse("https://api.music.yandex.net/get-flac/abc/123/path").unwrap();
        assert!(is_audio_api_url(&ok));
        let bad = url::Url::parse("https://evil.example/get-mp3/abc/123/path").unwrap();
        assert!(!is_audio_api_url(&bad));
        let cdn = url::Url::parse("https://storage.yandex.net/audio/1.mp3").unwrap();
        assert!(is_allowed_cdn_url(&cdn));
        let cdn_bad = url::Url::parse("https://yandex.net.evil.example/1.mp3").unwrap();
        assert!(!is_allowed_cdn_url(&cdn_bad));
    }
}
