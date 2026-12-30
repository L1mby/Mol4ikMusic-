# Mol4ikMusic

<p align="center">
  <img src="ui/mascot.jpg" width="180" alt="Мол4ик — талисман приложения">
</p>

<p align="center">
  Музыкальный плеер для Android, переписанный на <strong>Rust</strong>.<br>
  Яндекс Музыка, стеклянный интерфейс и аниме-девушка Мол4ик, которая живёт внутри приложения.
</p>

---

## Что это

Mol4ikMusic — переосмысление [YM Liberty для Android](https://github.com/gagayhhad-tech/ym-liberty-android).
Идея простая: тяжёлую логику (авторизация, API, стриминг, загрузки) убрать в Rust-ядро,
а интерфейс оставить веб-слоем в WebView — но полностью переделать его в стиле «стекло + аниме».

| Слой | Технология | Что делает |
|------|-----------|------------|
| `crates/mol4ik-core` | Rust | Яндекс OAuth, API, поиск, подпись стрима, скачивание |
| `crates/mol4ik-jni` | Rust + JNI | Мост `Java_com_mol4ik_music_NativeBridge_nativeRequest` |
| `crates/mol4ik-cli` | Rust | Консольный клиент `mol4ik` для отладки без телефона |
| `android/` | Kotlin | Один `Activity`, WebView, JS-интерфейс `window.Mol4ik` |
| `ui/` | HTML/CSS/JS | Интерфейс, анимации, персонаж |

---

## Персонаж

Мол4ик — не картинка в углу, а **персонаж с состоянием**. Она живёт в приложении:

- **говорит** репликами в стеклянном пузыре у своей головы (дома) или у своей иконки (в других экранах);
- **танцует**, когда играет музыка, и **засыпает** (`z Z`), если ничего не происходит больше минуты;
- **реагирует на действия**: новый трек, пауза, скачивание, смена качества, смена темы, поиск, вход и выход;
- **отвечает на нажатие** сердечками и шутками;
- **следует** за вами по разделам как маленькая круглая компаньонка.

На главной она — **настоящая 3D-модель** (`ui/models/nyaruko.glb`, скелет,
две анимации покоя и покачивания), а не картинка: WebGL-канвас занимает
место прежнего портрета. Если WebGL недоступен, показывается статичный
постер той же модели, а в консоль уходит предупреждение.

Полная спецификация поведения — в [docs/CHARACTER.md](docs/CHARACTER.md).

### Модель талисмана

3D-модель — «Nyaruko» by **cherrypie** (Blend Swap #55112), лицензия
**CC BY-SA 3.0**, пометка автора «fan art — non-commercial»:
атрибуция обязательна, производные работы распространяются на тех же
условиях, коммерческое использование запрещено.

- `ui/models/nyaruko.glb` — облегчённая сборка для приложения;
- `scripts/export-mascot.py` — воспроизводимый экспорт из исходного `.blend`
  (Blender 4.0, headless): чистка служебных объектов, палитра, decimate,
  два клипа;
- `ui/models/NYARUKO-LICENSE.txt` — условия и список изменений.

Если планируете коммерческое использование приложения, эту модель
использовать нельзя — её нужно заменить.

---

## Возможности

- **Вход через Яндекс** — device-flow: показываем код, открываем страницу, ждём подтверждения.
  Токен остаётся на устройстве (WebView `localStorage`), наружу не уходит.
- **«Мне нравится»** — библиотека лайков целиком, порциями по 200 треков.
- **Поиск** по трекам, артистам и альбомам.
- **Стриминг** — сначала подписанный `get-file-info` (MP3 320 / FLAC), при отказе — legacy `download-info`.
  Все ссылки проверяются: разрешён только редирект с `api.music.yandex.net` на CDN Яндекса.
- **Качество на выбор** — NQ, HQ, Lossless (FLAC, включая FLAC в M4A).
- **Скачивание в офлайн** — с прогрессом, управляемым размером файла.
- **Плеер** — очередь, перемотка, next/prev, мини-плеер, полноэкранный плеер, Media Session.
- **Темы** — «Инк» (палитра персонажа), «Сакура», «Неон», «Закат», «Ночь».
- **Эффекты** — лепестки сакуры на canvas, аврора, стекло с `backdrop-filter`, пульс, волны, визуализатор.

---

## Сборка

### Ядро и CLI (без Android)

```sh
cargo test --workspace          # тесты ядра
cargo run -p mol4ik-cli -- help # консольный клиент
```

CLI умеет реально работать с аккаунтом:

```sh
cargo run -p mol4ik-cli -- login
cargo run -p mol4ik-cli -- library --limit 20
cargo run -p mol4ik-cli -- stream 155854302 lossless
cargo run -p mol4ik-cli -- download 155854302 ./track.flac lossless
```

Токен читается из `MOL4IK_TOKEN` или `~/.config/mol4ik/token` (права `0600`).

### APK

Нужны Android NDK, `cargo-ndk`, Android SDK и Gradle:

```sh
cargo install cargo-ndk
export ANDROID_NDK_HOME=$HOME/Android/Sdk/ndk/26.1.10909125
./scripts/build-android.sh
```

Скрипт собирает `libmol4ik_jni.so` под `arm64-v8a`, `armeabi-v7a` и `x86_64`,
затем запускает Gradle и печатает путь к APK.
Без Gradle проще открыть `android/` в Android Studio — `ui/` подключён как assets напрямую.

### Готовый APK из GitHub Actions

Собирать локально не обязательно: workflow `.github/workflows/android-debug.yml`
ставит NDK, `cargo-ndk` и Gradle на раннере и выкладывает debug-APK артефактом.

1. Запушить репозиторий на GitHub (ветка `main`) или нажать **Run workflow** вручную.
2. Открыть **Actions → Android debug APK → последний запуск**.
3. Скачать артефакт `mol4ik-music-debug-apk` — внутри `mol4ik-music-debug.apk`.

APK подписан debug-ключом, ставится на телефон для проверки, но не для публикации.
Перед загрузкой артефакт проверяется: в нём обязаны быть `assets/index.html`
и `lib/arm64-v8a/libmol4ik_jni.so`.

### Предпросмотр интерфейса в браузере

```sh
./scripts/preview-ui.sh   # http://127.0.0.1:8099
```

Без моста `window.Mol4ik` интерфейс работает в демо-режиме: шесть локальных треков,
сгенерированные обложки и короткие wav-мелодии, чтобы можно было проверить анимации.

## Интерфейс

| <img src="docs/screenshots/home.webp" width="200" alt="Главный экран"> | <img src="docs/screenshots/home-sakura.webp" width="200" alt="Тема Сакура"> | <img src="docs/screenshots/library.webp" width="200" alt="Моя музыка"> |
|:--:|:--:|:--:|
| Главный экран | Тема «Сакура» | Моя музыка |

| <img src="docs/screenshots/player.webp" width="200" alt="Плеер с очередью"> | <img src="docs/screenshots/search.webp" width="200" alt="Поиск"> |
|:--:|:--:|
| Плеер и очередь | Поиск |

Скриншоты сняты в превью-режиме (412×900), поэтому обложки и звук — демонстрационные.

---

## Структура

```
crates/mol4ik-core/src/
  client.rs     Яндекс OAuth, account, library, search, stream, download
  models.rs     Track, Album, Artist, StreamInfo, DeviceCode, AudioQuality
  sign.rs       HMAC-подпись get-file-info, MD5 для download-info, проверка URL
  error.rs      единый тип ошибок
crates/mol4ik-jni/src/lib.rs   JNI-мост и диспетчер операций
crates/mol4ik-cli/src/main.rs  консольный клиент
ui/             index.html, style.css, app.js, mascot.js, 3D-маскот (mascot3d.js, mascot-glb.js)
ui/models/      nyaruko.glb и лицензия модели
ui/vendor/      three.js, GLTFLoader
android/        Kotlin-шелл, Gradle, ресурсы, иконка
scripts/        сборка APK, предпросмотр, генерация демо-ассетов, экспорт маскота
docs/           ARCHITECTURE.md, CHARACTER.md, screenshots/
```

---

## Приватность

- Токен хранится только на устройстве, в `localStorage` WebView.
- Запросы идут напрямую с телефона на `api.music.yandex.net` и `oauth.yandex.ru`;
  сторонних серверов в цепочке нет.
- `network_security_config` запрещает cleartext и не доверяет пользовательским CA,
  чтобы перехват токена через прокси был невозможен.
- В репозитории нет ключей подписи и токенов.

---

## Лицензия

Код — GNU GPL v3.0, см. [LICENSE](LICENSE).
3D-модель талисмана — CC BY-SA 3.0 (fan art, non-commercial), см.
[ui/models/NYARUKO-LICENSE.txt](ui/models/NYARUKO-LICENSE.txt).
Проект не связан с Яндексом; права на музыку и товарные знаки принадлежат правообладателям.
