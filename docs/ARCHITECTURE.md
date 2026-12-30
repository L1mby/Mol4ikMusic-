# Архитектура

## Общая схема

```
┌────────────────────────────── Android ──────────────────────────────┐
│                                                                     │
│  MainActivity (Kotlin)                                              │
│    └── WebView  ──loads── ui/index.html                             │
│           │                                                         │
│           │  window.Mol4ik.call(op, argsJson, id)                    │
│           ▼                                                         │
│  WebBridge (Kotlin, @JavascriptInterface)                           │
│    └── Executors.newSingleThreadExecutor()                          │
│           ▼                                                         │
│  NativeBridge.nativeRequest(op, argsJson)   ← JNI                    │
│           ▼                                                         │
│  mol4ik-jni (Rust, cdylib libmol4ik_jni.so)                         │
│    └── tokio runtime (2 worker threads)                             │
│           ▼                                                         │
│  mol4ik-core (Rust, rlib)                                           │
│    ├── client.rs  YandexMusicClient                                 │
│    ├── sign.rs    HMAC / MD5 подписи, проверка URL                  │
│    └── models.rs  сериализация ответов                              │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

Один синхронный вход (`nativeRequest`) вместо десятка JNI-методов:
меньше склейки, проще добавлять операции.

## Протокол моста

Запрос (JS → Kotlin):

```js
window.Mol4ik.call("stream_url", '{"token":"…","track_id":"123","quality":"lossless"}', 7);
```

Ответ (Kotlin → JS), всегда в одном из двух видов:

```json
{ "ok": true,  "data": { "track_id": "123", "url": "https://…", "codec": "flac" } }
{ "ok": false, "error": "HTTP 401: unauthorized" }
```

Kotlin доставляет ответ как `window.onMol4ikResult(id, payloadJson)`.
JS хранит `id → promise` в `bridgePending` и отклоняет по таймауту 45 c,
поэтому зависший сетевой вызов не блокирует интерфейс навсегда.

### Операции

| `op` | Аргументы | Результат |
|------|-----------|-----------|
| `device_code` | — | `DeviceCode` (код, URL, интервал) |
| `device_poll` | `device_code` | `DevicePoll` |
| `status` | `token` | `AccountStatus` |
| `library` | `token` | `Library` |
| `search` | `token`, `query` | `Track[]` |
| `stream_url` | `token`, `track_id`, `quality` | `StreamInfo` |
| `download` | `token`, `track_id`, `quality`, `path` | `DownloadOutcome` |

## Поток воспроизведения

1. UI просит `stream_url`.
2. Ядро пробует подписанный `get-file-info`:
   `HMAC-SHA256(ts + trackId + quality + codecs + transports)` ключом
   `kzqU4XhfCaY6B6JTHODeq5`, base64 без последнего `=`.
3. Если Яндекс отказал — legacy `tracks/{id}/download-info`:
   `MD5(secret + path + s)` ключом `XGRlBW9FXlekgbPrRHuSiA`,
   затем XML разбирается на `host`, `path`, `ts`, `s`.
4. Прямая ссылка проверяется: разрешены только `api.music.yandex.net`
   и CDN-хосты Яндекса по HTTPS; редирект разрешается вручную
   (`redirect::Policy::none` + явный `Location`), чтобы подменённый хост не прошёл.
5. Готовый URL отдаётся в `<audio>`; Media Session заполняется обложкой и метаданными.

## Почему Rust-ядро

- Один и тот же код работает в APK и в CLI — отладка авторизации не требует телефона.
- `reqwest` + `rustls` дают предсказуемый TLS без зависимости от системных сертификатов.
- Строгие типы в `models.rs` ловят изменения формата Яндекса на тестах,
  а не в рантайме WebView.

## Безопасность

- Токен не проходит через сторонние серверы: все запросы уходят с устройства.
- `network_security_config`: cleartext запрещён, пользовательские CA не доверяются
  (иначе токен в `localStorage` можно было бы снять через прокси).
- Ссылки на аудио валидируются по хосту и схеме перед загрузкой.
- В репозитории нет ключей подписи: `android/` не содержит `*.jks`.

## Интерфейс

- `ui/index.html` — разметка и SVG-спрайт иконок;
- `ui/style.css` — темы через CSS-переменные на `body[data-theme]`,
  стекло через `backdrop-filter`, вся анимация — CSS-кейфреймы;
- `ui/app.js` — состояние, рендер списков, плеер, авторизация, демо-режим;
- `ui/mascot.js` — персонаж: реплики, состояния, пузыри, компаньонка.

Демо-режим включается сам, когда `window.Mol4ik` отсутствует (обычный браузер):
подставляются локальные треки и сгенерированные `demo-*.wav`, чтобы можно было
проверить верстку и анимации командой `./scripts/preview-ui.sh`.

## Тесты

- `cargo test --workspace` — подписи, валидация URL, парсинг треков, маппинг качества.
- `node --check ui/app.js ui/mascot.js` — синтаксис интерфейса (в CI).
- Векторы подписи зафиксированы в тестах и сверены с реализацией на Node.js.
