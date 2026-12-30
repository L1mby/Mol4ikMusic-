//! `mol4ik` — a small command line client that exercises the same Rust core
//! the Android app uses. Handy for debugging authorization and playback URLs.

use mol4ik_core::{AudioQuality, DevicePoll, Track, YandexMusicClient};
use std::path::PathBuf;
use std::time::{Duration, Instant};

fn main() {
    let runtime = tokio::runtime::Runtime::new().expect("tokio runtime");
    if let Err(err) = runtime.block_on(run()) {
        eprintln!("error: {err}");
        std::process::exit(1);
    }
}

async fn run() -> mol4ik_core::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let command = args.first().map(String::as_str).unwrap_or("help");
    match command {
        "help" | "--help" | "-h" | "" => {
            print_help();
            Ok(())
        }
        "login" => login().await,
        "token" => {
            let token = args
                .get(1)
                .ok_or_else(|| api("usage: mol4ik token <token>"))?;
            save_token(token)?;
            println!("Token saved to {}", token_path().display());
            Ok(())
        }
        "status" => {
            let client = client_with_token()?;
            let status = client.account_status().await?;
            println!(
                "{} (@{}) uid={} plus={}",
                status.name, status.login, status.uid, status.has_plus
            );
            Ok(())
        }
        "library" => {
            let client = client_with_token()?;
            let library = client.library().await?;
            println!(
                "{} liked tracks, {} user",
                library.total_liked, library.user.login
            );
            for (index, track) in library
                .tracks
                .iter()
                .take(parse_limit(&args, 30))
                .enumerate()
            {
                print_track(index + 1, track);
            }
            Ok(())
        }
        "search" => {
            let query = args
                .get(1)
                .ok_or_else(|| api("usage: mol4ik search <query>"))?;
            let client = client_with_token()?;
            let tracks = client.search(query).await?;
            for (index, track) in tracks.iter().take(parse_limit(&args, 20)).enumerate() {
                print_track(index + 1, track);
            }
            Ok(())
        }
        "waves" => {
            let client = client_with_token()?;
            let waves = client.waves().await?;
            for wave in waves {
                println!("{:28} {}{}", wave.id, wave.name, group_suffix(&wave.group));
            }
            Ok(())
        }
        "wave" => {
            let station = args
                .get(1)
                .ok_or_else(|| api("usage: mol4ik wave <stationId> [--limit N]"))?;
            let client = client_with_token()?;
            let batch = client.wave_tracks(station).await?;
            for (index, track) in batch.tracks.iter().take(parse_limit(&args, 20)).enumerate() {
                print_track(index + 1, track);
            }
            Ok(())
        }

        "stream" => {
            let track_id = args
                .get(1)
                .ok_or_else(|| api("usage: mol4ik stream <trackId> [quality]"))?;
            let quality = args
                .get(2)
                .map(|q| AudioQuality::parse(q))
                .unwrap_or_default();
            let client = client_with_token()?;
            let info = client.stream_url(track_id, quality).await?;
            println!("codec={} bitrate={}kbps", info.codec, info.bitrate_kbps);
            println!("{}", info.url);
            Ok(())
        }
        "download" => {
            let track_id = args
                .get(1)
                .ok_or_else(|| api("usage: mol4ik download <trackId> <dest> [quality]"))?;
            let dest = args
                .get(2)
                .ok_or_else(|| api("usage: mol4ik download <trackId> <dest> [quality]"))?;
            let quality = args
                .get(3)
                .map(|q| AudioQuality::parse(q))
                .unwrap_or_default();
            let client = client_with_token()?;
            let mut last_report = 0u64;
            let outcome = client
                .download_track(
                    track_id,
                    quality,
                    &PathBuf::from(dest),
                    move |done, total| {
                        if done == 0
                            || done.saturating_sub(last_report) >= 1_048_576
                            || Some(done) == total
                        {
                            last_report = done;
                            match total {
                                Some(total) if total > 0 => {
                                    eprint!(
                                        "\r{done}/{total} ({:.0}%)",
                                        done as f64 * 100.0 / total as f64
                                    )
                                }
                                _ => eprint!("\r{done}"),
                            }
                        }
                    },
                )
                .await?;
            eprintln!();
            println!(
                "saved {} ({} bytes, {} {}kbps)",
                outcome.path, outcome.bytes, outcome.codec, outcome.bitrate_kbps
            );
            Ok(())
        }
        "logout" => {
            let path = token_path();
            if path.exists() {
                std::fs::remove_file(&path)?;
            }
            println!("Logged out");
            Ok(())
        }
        other => Err(api(format!("unknown command: {other}"))),
    }
}

async fn login() -> mol4ik_core::Result<()> {
    let client = YandexMusicClient::new()?;
    let code = client.device_code().await?;
    println!("Open: {}", code.verification_url);
    println!("Code: {}", code.user_code);
    println!("Waiting for confirmation...");
    let deadline = Instant::now() + Duration::from_secs(code.expires_in.max(60));
    let mut interval = Duration::from_secs(code.interval.max(1));
    loop {
        if Instant::now() > deadline {
            return Err(api("device code expired; run `mol4ik login` again"));
        }
        tokio::time::sleep(interval).await;
        match client.poll_device_token(&code.device_code).await? {
            DevicePoll::Success { access_token } => {
                save_token(&access_token)?;
                println!("Logged in. Token saved to {}", token_path().display());
                return Ok(());
            }
            DevicePoll::Pending => {}
            DevicePoll::SlowDown => interval += Duration::from_secs(2),
            DevicePoll::Error {
                error,
                error_description,
            } => {
                return Err(api(format!(
                    "authorization failed: {error} {}",
                    error_description.trim()
                )))
            }
        }
    }
}

fn client_with_token() -> mol4ik_core::Result<YandexMusicClient> {
    let token = std::env::var("MOL4IK_TOKEN")
        .ok()
        .filter(|t| !t.trim().is_empty())
        .or_else(|| {
            std::fs::read_to_string(token_path())
                .ok()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
        })
        .ok_or_else(|| api("no token: run `mol4ik login` or set MOL4IK_TOKEN"))?;
    YandexMusicClient::with_token(token)
}

fn token_path() -> PathBuf {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("mol4ik").join("token")
}

fn save_token(token: &str) -> mol4ik_core::Result<()> {
    let path = token_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&path, token.trim())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

fn parse_limit(args: &[String], default: usize) -> usize {
    args.iter()
        .position(|a| a == "--limit")
        .and_then(|i| args.get(i + 1))
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn print_track(index: usize, track: &Track) {
    let explicit = if track.is_explicit() { " [E]" } else { "" };
    println!(
        "{index:>3}. {} — {}{} [{}]",
        track.artists_line(),
        track.display_title(),
        explicit,
        track.id
    );
}

fn print_help() {
    println!(
        "mol4ik — Mol4ikMusic CLI

USAGE:
  mol4ik login                     sign in via Yandex device flow
  mol4ik token <token>             save an existing OAuth token
  mol4ik status                    show account status
  mol4ik library [--limit N]       list liked tracks
  mol4ik search <query> [--limit N]
  mol4ik waves                     list available radio waves
  mol4ik wave <stationId> [--limit N]
                                   recommended tracks of one wave
  mol4ik stream <trackId> [nq|hq|lossless]
  mol4ik download <trackId> <dest> [nq|hq|lossless]
  mol4ik logout                    delete the saved token

The token is read from MOL4IK_TOKEN or ~/.config/mol4ik/token."
    );
}

fn api(message: impl Into<String>) -> mol4ik_core::Error {
    mol4ik_core::Error::Api(message.into())
}

fn group_suffix(group: &str) -> String {
    if group.is_empty() {
        String::new()
    } else {
        format!("  [{group}]")
    }
}
