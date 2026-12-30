use mol4ik_core::models::{cover_url, AudioQuality, DevicePoll, Track};
use mol4ik_core::sign::stream_signature;

#[test]
fn parses_yandex_track_payload() {
    let payload = serde_json::json!({
        "id": 155854302,
        "title": "Blue (Da Ba Dee)",
        "version": "Radio Edit",
        "artists": [{"id": 42, "name": "Eiffel 65"}],
        "albums": [{"id": 7, "title": "Europop", "coverUri": "avatars.yandex.net/get-music-content/1/a/%%"}],
        "durationMs": 223000,
        "coverUri": "avatars.yandex.net/get-music-content/1/b/%%",
        "contentWarning": "explicit"
    });
    let track: Track = serde_json::from_value(payload).expect("track payload");
    assert_eq!(track.id, "155854302");
    assert_eq!(track.display_title(), "Blue (Da Ba Dee) (Radio Edit)");
    assert_eq!(track.artists_line(), "Eiffel 65");
    assert!(track.is_explicit());
    assert_eq!(
        track.cover_url("400x400").unwrap(),
        "https://avatars.yandex.net/get-music-content/1/b/400x400"
    );
    assert_eq!(
        cover_url("avatars.yandex.net/x/%%", "600x600").unwrap(),
        "https://avatars.yandex.net/x/600x600"
    );
}

#[test]
fn parses_device_poll_variants() {
    let success: DevicePoll =
        serde_json::from_value(serde_json::json!({"status":"success","access_token":"t"})).unwrap();
    assert!(matches!(success, DevicePoll::Success { access_token } if access_token == "t"));
    let pending: DevicePoll =
        serde_json::from_value(serde_json::json!({"status":"pending"})).unwrap();
    assert!(matches!(pending, DevicePoll::Pending));
}

#[test]
fn signing_is_deterministic() {
    let first = stream_signature(
        1_700_000_000,
        "12345",
        "lossless",
        "flac,flac-mp4,mp3",
        "raw",
    );
    let second = stream_signature(
        1_700_000_000,
        "12345",
        "lossless",
        "flac,flac-mp4,mp3",
        "raw",
    );
    assert_eq!(first, second);
    assert!(!first.ends_with('='));
}

#[test]
fn quality_mapping() {
    assert_eq!(AudioQuality::Lossless.api_quality(), "lossless");
    assert_eq!(AudioQuality::Hq.stream_codecs(), "mp3");
    assert_eq!(AudioQuality::Lossless.stream_codecs(), "flac,flac-mp4,mp3");
    assert_eq!(AudioQuality::parse("FLAC"), AudioQuality::Lossless);
    assert_eq!(AudioQuality::parse("nq"), AudioQuality::Nq);
    assert_eq!(AudioQuality::parse("hq"), AudioQuality::Hq);
    assert_eq!(AudioQuality::parse("unknown"), AudioQuality::Hq);
}
