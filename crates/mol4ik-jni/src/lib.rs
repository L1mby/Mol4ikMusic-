//! JNI bridge used by the Android shell.
//!
//! A single synchronous entry point keeps the Kotlin side tiny:
//! `NativeBridge.nativeRequest(op, argsJson)` returns
//! `{"ok":true,"data":...}` or `{"ok":false,"error":"..."}`.
//! Kotlin calls it from an executor thread, so blocking network IO is fine
//! from the UI's point of view.

use jni::objects::{JClass, JString};
use jni::sys::jstring;
use jni::JNIEnv;
use mol4ik_core::{AudioQuality, DevicePoll, WaveFeedback, YandexMusicClient};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::OnceLock;
use tokio::runtime::Runtime;

fn runtime() -> &'static Runtime {
    static RUNTIME: OnceLock<Runtime> = OnceLock::new();
    RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .expect("tokio runtime")
    })
}

#[no_mangle]
pub extern "system" fn Java_com_mol4ik_music_NativeBridge_nativeRequest(
    mut env: JNIEnv,
    _class: JClass,
    op: JString,
    args: JString,
) -> jstring {
    let op: String = match env.get_string(&op) {
        Ok(value) => value.into(),
        Err(err) => return to_jstring(&mut env, failure(format!("bad op string: {err}"))),
    };
    let args: String = match env.get_string(&args) {
        Ok(value) => value.into(),
        Err(err) => return to_jstring(&mut env, failure(format!("bad args string: {err}"))),
    };
    let parsed: Value = serde_json::from_str(&args).unwrap_or(Value::Null);
    let response = runtime().block_on(async move {
        match handle(&op, &parsed).await {
            Ok(data) => json!({ "ok": true, "data": data }),
            Err(err) => json!({ "ok": false, "error": err.to_string() }),
        }
    });
    to_jstring(&mut env, response)
}

#[no_mangle]
pub extern "system" fn Java_com_mol4ik_music_NativeBridge_nativeVersion(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    to_jstring(
        &mut env,
        json!({ "name": "Mol4ikMusic", "version": env!("CARGO_PKG_VERSION") }),
    )
}

fn failure(message: String) -> Value {
    json!({ "ok": false, "error": message })
}

fn to_jstring(env: &mut JNIEnv, value: Value) -> jstring {
    let text = value.to_string();
    match env.new_string(text) {
        Ok(string) => string.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// Dispatches one operation from the WebView UI to the Rust core.
async fn handle(op: &str, args: &Value) -> mol4ik_core::Result<Value> {
    let token = args
        .get("token")
        .and_then(Value::as_str)
        .map(str::to_string);
    let client = match token {
        Some(token) if !token.is_empty() => YandexMusicClient::with_token(token)?,
        _ => YandexMusicClient::new()?,
    };

    match op {
        "device_code" => serde_json::to_value(client.device_code().await?).map_err(Into::into),
        "device_poll" => {
            let device_code = arg_str(args, "device_code")?;
            let poll: DevicePoll = client.poll_device_token(device_code).await?;
            Ok(serde_json::to_value(poll)?)
        }
        "status" => Ok(serde_json::to_value(client.account_status().await?)?),
        "library" => Ok(serde_json::to_value(client.library().await?)?),
        "waves" => Ok(serde_json::to_value(client.waves().await?)?),
        "wave_tracks" => {
            let station = arg_str(args, "station")?;
            Ok(serde_json::to_value(client.wave_tracks(station).await?)?)
        }
        "wave_feedback" => {
            let station = arg_str(args, "station")?;
            let track_id = arg_str(args, "track_id")?;
            let kind = arg_str(args, "kind")?;
            let batch_id = args.get("batch_id").and_then(Value::as_str).unwrap_or("");
            client
                .wave_feedback(station, WaveFeedback::parse(kind), track_id, batch_id)
                .await?;
            Ok(serde_json::json!({ "ok": true }))
        }
        "search" => {
            let query = arg_str(args, "query")?;
            let tracks = client.search(query).await?;
            Ok(serde_json::to_value(tracks)?)
        }
        "stream_url" => {
            let track_id = arg_str(args, "track_id")?;
            let quality = quality_arg(args);
            Ok(serde_json::to_value(
                client.stream_url(track_id, quality).await?,
            )?)
        }
        "download" => {
            let track_id = arg_str(args, "track_id")?;
            let path = arg_str(args, "path")?;
            let quality = quality_arg(args);
            let outcome = client
                .download_track(track_id, quality, &PathBuf::from(path), |_, _| {})
                .await?;
            Ok(serde_json::to_value(outcome)?)
        }
        other => Err(mol4ik_core::Error::Unsupported(format!(
            "unknown operation: {other}"
        ))),
    }
}

fn arg_str<'a>(args: &'a Value, key: &str) -> mol4ik_core::Result<&'a str> {
    args.get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| mol4ik_core::Error::Api(format!("missing argument: {key}")))
}

fn quality_arg(args: &Value) -> AudioQuality {
    args.get("quality")
        .and_then(Value::as_str)
        .map(AudioQuality::parse)
        .unwrap_or_default()
}
