/* ============================================================
   Mol4ikMusic — WebView UI controller
   Talks to the Rust core through `window.Mol4ik` (JNI bridge).
   Without the bridge it runs in demo mode with local data.
   ============================================================ */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const NATIVE = !!(window.Mol4ik && typeof window.Mol4ik.call === "function");
  const mascot = window.Mol4ikMascot || null;

  const DEMO_LIBRARY = [
    { id: "demo-1", title: "Полночь между строк", artist: "Кицунэ Нами", cover: "covers/cover-1.svg", durationMs: 222000, lossless: true },
    { id: "demo-2", title: "Сакура в наушниках", artist: "Амелия × Mono", cover: "covers/cover-2.svg", durationMs: 178000, lossless: true },
    { id: "demo-3", title: "Стеклянные сны", artist: "Mikan", cover: "covers/cover-3.svg", durationMs: 195000 },
    { id: "demo-4", title: "Неон и конфеты", artist: "Sora / Denki", cover: "covers/cover-4.svg", durationMs: 185000 },
    { id: "demo-5", title: "Хвост кометы", artist: "Ruri", cover: "covers/cover-1.svg", durationMs: 211000 },
    { id: "demo-6", title: "Горячий шоколад в 4 утра", artist: "mochi", cover: "covers/cover-2.svg", durationMs: 166000 },
  ];
  const DEMO_USER = { uid: "0", login: "mol4ik", name: "Мол4ик", has_plus: true };
  const DEFAULT_COVER = "cover-placeholder.svg";

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ------------------------------------------------------------
  // Bridge
  // ------------------------------------------------------------

  const bridgePending = new Map();
  let bridgeSeq = 0;

  window.onMol4ikResult = function (id, payload) {
    const pending = bridgePending.get(Number(id));
    if (!pending) return;
    bridgePending.delete(Number(id));
    try {
      const parsed = typeof payload === "string" ? JSON.parse(payload) : payload;
      if (parsed.ok) pending.resolve(parsed.data);
      else pending.reject(new Error(parsed.error || "Ошибка запроса"));
    } catch (err) {
      pending.reject(err);
    }
  };

  function call(op, args = {}) {
    if (NATIVE) {
      return new Promise((resolve, reject) => {
        const id = ++bridgeSeq;
        const timer = setTimeout(() => {
          if (bridgePending.delete(id)) reject(new Error("Запрос не отвечает"));
        }, 45000);
        bridgePending.set(id, {
          resolve: (value) => { clearTimeout(timer); resolve(value); },
          reject: (error) => { clearTimeout(timer); reject(error); },
        });
        try {
          window.Mol4ik.call(op, JSON.stringify(args), id);
        } catch (err) {
          clearTimeout(timer);
          bridgePending.delete(id);
          reject(err);
        }
      });
    }
    return demoCall(op, args);
  }

  let demoPollCount = 0;

  async function demoCall(op, args = {}) {
    await sleep(120);
    switch (op) {
      case "device_code":
        demoPollCount = 0;
        return {
          device_code: "demo-device",
          user_code: "MOL4-IK42",
          verification_url: "https://ya.ru/device",
          interval: 2,
          expires_in: 600,
        };
      case "device_poll":
        demoPollCount += 1;
        return demoPollCount < 2 ? { status: "pending" } : { status: "success", access_token: "demo-token" };
      case "status":
        return DEMO_USER;
      case "library":
        return { user: DEMO_USER, total_liked: DEMO_LIBRARY.length, tracks: DEMO_LIBRARY };
      case "search": {
        const query = String(args.query || "").toLowerCase();
        return DEMO_LIBRARY.filter((track) =>
          `${track.title} ${track.artist}`.toLowerCase().includes(query)
        );
      }
      case "stream_url": {
        const number = Number(String(args.track_id || "").split("-")[1] || 1);
        const demo = ((number - 1) % 3) + 1;
        return {
          track_id: args.track_id,
          url: `demo-${demo}.wav`,
          codec: "pcm_s16le",
          bitrate_kbps: 1411,
          resolved: true,
        };
      }
      case "download":
        throw new Error("Демо-режим: загрузка недоступна");
      default:
        throw new Error(`Неизвестная операция: ${op}`);
    }
  }

  // ------------------------------------------------------------
  // State
  // ------------------------------------------------------------

  const state = {
    token: localStorage.getItem("mol4ik_token") || "",
    user: null,
    library: [],
    totalLiked: 0,
    recent: readJSON("mol4ik_recent", []),
    queue: [],
    index: -1,
    current: null,
    playing: false,
    quality: localStorage.getItem("mol4ik_quality") || "hq",
    theme: localStorage.getItem("mol4ik_theme") || "ink",
    searchTracks: [],
    authPoll: null,
    authDeadline: 0,
    searchTimer: null,
  };

  function readJSON(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "null");
      return value ?? fallback;
    } catch (_) {
      return fallback;
    }
  }

  const audio = $("audio");

  // ------------------------------------------------------------
  // Track normalization
  // ------------------------------------------------------------

  function coverOf(raw) {
    if (raw.cover) return raw.cover;
    const template =
      raw.coverUri ||
      (Array.isArray(raw.albums) && raw.albums[0] && raw.albums[0].coverUri) ||
      "";
    if (!template) return DEFAULT_COVER;
    const sized = String(template).replace("%%", "400x400");
    if (sized.startsWith("https://")) return sized;
    if (sized.startsWith("http://")) return sized.replace("http://", "https://");
    return `https://${sized}`;
  }

  function artistsOf(raw) {
    if (typeof raw.artist === "string" && raw.artist) return raw.artist;
    if (typeof raw.artists === "string") return raw.artists;
    if (Array.isArray(raw.artists)) {
      return raw.artists
        .map((artist) => (typeof artist === "string" ? artist : artist && artist.name))
        .filter(Boolean)
        .join(", ");
    }
    return "Неизвестный исполнитель";
  }

  function normalizeTrack(raw) {
    return {
      id: String(raw.id),
      title: raw.title || "Без названия",
      version: raw.version || "",
      artist: artistsOf(raw),
      cover: coverOf(raw),
      durationMs: Number(raw.durationMs || raw.duration || 0),
      explicit: !!(raw.explicit || raw.contentWarning === "explicit"),
      lossless: !!(raw.lossless || raw.is_lossless),
    };
  }

  function displayTitle(track) {
    return track.version ? `${track.title} (${track.version})` : track.title;
  }

  function formatTime(milliseconds) {
    const total = Math.max(0, Math.round(Number(milliseconds || 0) / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = String(total % 60).padStart(2, "0");
    return `${minutes}:${seconds}`;
  }

  // Russian plural form: 1 трек, 2 трека, 5 треков.
  function plural(count, one, few, many) {
    const abs = Math.abs(Number(count) || 0) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last === 1) return one;
    if (last >= 2 && last <= 4) return few;
    return many;
  }

  function trackCount(count) {
    return `${count} ${plural(count, "трек", "трека", "треков")}`;
  }

  // ------------------------------------------------------------
  // UI helpers
  // ------------------------------------------------------------

  let toastTimer = null;

  function toast(message) {
    const element = $("toast");
    element.textContent = message;
    element.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.add("hidden"), 2600);
  }

  function setStatus(message, isError = false) {
    const element = $("auth-status");
    element.textContent = message;
    element.classList.toggle("is-error", isError);
  }

  function switchView(name) {
    document.querySelectorAll(".view").forEach((view) => {
      view.classList.toggle("active", view.id === `view-${name}`);
    });
    document.querySelectorAll(".nav-btn[data-view]").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === name);
    });
    if (name === "library") renderLibrary();
    if (name === "search") setTimeout(() => $("search-input").focus(), 80);
    if (mascot) mascot.setView(name);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function emptyState(container, title, subtitle) {
    const element = document.createElement("div");
    element.className = "empty";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const span = document.createElement("span");
    span.textContent = subtitle;
    element.append(strong, span);
    container.appendChild(element);
  }

  // ------------------------------------------------------------
  // Track rendering
  // ------------------------------------------------------------

  function trackRow(track, index, list) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "track";
    button.dataset.trackId = track.id;
    if (state.current && state.current.id === track.id) button.classList.add("is-current");

    const cover = document.createElement("img");
    cover.className = "track-cover";
    cover.alt = "";
    cover.loading = "lazy";
    cover.src = track.cover || DEFAULT_COVER;
    cover.onerror = () => { cover.src = DEFAULT_COVER; };

    const meta = document.createElement("span");
    meta.className = "track-meta";
    const title = document.createElement("span");
    title.className = "track-title";
    title.textContent = displayTitle(track);
    if (track.explicit) {
      const explicit = document.createElement("span");
      explicit.className = "track-explicit";
      explicit.textContent = "E";
      title.appendChild(explicit);
    }
    const artist = document.createElement("span");
    artist.className = "track-artist";
    artist.textContent = track.artist;
    meta.append(title, artist);

    const side = document.createElement("span");
    side.className = "track-side";
    if (state.current && state.current.id === track.id && state.playing) {
      const eq = document.createElement("span");
      eq.className = "eq-bars";
      eq.innerHTML = "<i></i><i></i><i></i><i></i>";
      side.appendChild(eq);
    }
    if (track.lossless) {
      const badge = document.createElement("span");
      badge.className = "track-badge lossless";
      badge.textContent = "FLAC";
      side.appendChild(badge);
    }
    const duration = document.createElement("span");
    duration.textContent = formatTime(track.durationMs);
    side.appendChild(duration);

    button.append(cover, meta, side);
    button.addEventListener("click", () => playFromList(list, index));
    return button;
  }

  function renderTrackList(container, tracks, emptyText) {
    container.replaceChildren();
    if (!tracks.length) {
      emptyState(container, emptyText.title, emptyText.subtitle);
      return;
    }
    tracks.forEach((track, index) => container.appendChild(trackRow(track, index, tracks)));
  }

  function renderHome() {
    const guest = !state.user;
    const songs = state.library.slice(0, 8);
    $("home-count").textContent = songs.length ? trackCount(state.library.length) : "";
    renderTrackList($("home-tracks"), songs, guest
      ? { title: "Сакура ждёт тебя", subtitle: "Войди через Яндекс, чтобы увидеть любимые треки." }
      : { title: "Пока пусто", subtitle: "Поставь лайки в Яндекс Музыке — они появятся здесь." });
    renderRecent();

    $("greeting-name").textContent = state.user ? state.user.name || state.user.login : "слушатель";
    $("hero-sub").textContent = guest
      ? "Войди в Яндекс Музыку — и сакура зазвучит."
      : "Любимые треки, тёплый неон и немного сакуры.";
    $("stat-liked").textContent = state.user ? String(state.totalLiked) : "0";
    $("stat-quality").textContent = qualityLabel();
    $("avatar-letter").textContent = state.user
      ? (state.user.name || state.user.login || "?").trim().charAt(0).toUpperCase()
      : "?";
    $("btn-auth").classList.toggle("is-logged-in", !!state.user);
  }

  function qualityLabel() {
    if (state.quality === "lossless") return "FLAC";
    if (state.quality === "nq") return "NQ";
    return "HQ";
  }

  function renderRecent() {
    const container = $("recent-tracks");
    container.replaceChildren();
    $("recent-count").textContent = state.recent.length ? trackCount(state.recent.length) : "";
    if (!state.recent.length) {
      emptyState(container, "Тишина", "Включи что-нибудь — трек появится здесь.");
      return;
    }
    state.recent.forEach((track, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "recent-card";
      const image = document.createElement("img");
      image.alt = "";
      image.loading = "lazy";
      image.src = track.cover || DEFAULT_COVER;
      image.onerror = () => { image.src = DEFAULT_COVER; };
      const title = document.createElement("strong");
      title.textContent = displayTitle(track);
      const artist = document.createElement("span");
      artist.textContent = track.artist;
      card.append(image, title, artist);
      card.addEventListener("click", () => playFromList(state.recent, index));
      container.appendChild(card);
    });
  }

  function renderLibrary() {
    $("library-count").textContent = trackCount(state.totalLiked);
    renderTrackList($("library-list"), state.library, state.user
      ? { title: "Список пуст", subtitle: "Лайкни треки в Яндекс Музыке." }
      : { title: "Нужен вход", subtitle: "Войди, чтобы открыть «Мне нравится»." });
  }

  function renderSearch() {
    $("search-count").textContent = state.searchTracks.length
      ? `найдено ${trackCount(state.searchTracks.length)}`
      : "";
    renderTrackList($("search-results"), state.searchTracks, {
      title: "Ищи что-нибудь вкусное",
      subtitle: "Название трека или артист.",
    });
  }

  function renderQueue() {
    const container = $("queue-list");
    container.replaceChildren();
    $("queue-count").textContent = state.queue.length
      ? `${state.index + 1} / ${state.queue.length}`
      : "";
    if (!state.queue.length) {
      emptyState(container, "Очередь пуста", "Выбери трек из списка.");
      return;
    }
    state.queue.forEach((track, index) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "queue-item";
      if (index === state.index) item.classList.add("is-current");
      const number = document.createElement("span");
      number.className = "queue-index";
      number.textContent = String(index + 1);
      const meta = document.createElement("span");
      meta.className = "queue-meta";
      const title = document.createElement("span");
      title.className = "queue-title";
      title.textContent = displayTitle(track);
      const artist = document.createElement("span");
      artist.className = "queue-artist";
      artist.textContent = track.artist;
      meta.append(title, artist);
      item.append(number, meta);
      item.addEventListener("click", () => playIndex(index));
      container.appendChild(item);
    });
  }

  function renderAll() {
    renderHome();
    renderLibrary();
    renderQueue();
  }

  // ------------------------------------------------------------
  // Playback
  // ------------------------------------------------------------

  function playIcon(button, playing) {
    const use = button.querySelector("use");
    if (use) use.setAttribute("href", playing ? "#i-pause" : "#i-play");
    button.setAttribute("aria-label", playing ? "Пауза" : "Играть");
  }

  async function playFromList(list, index) {
    state.queue = list.map(normalizeTrack);
    await playIndex(index);
  }

  async function playIndex(index) {
    const track = state.queue[index];
    if (!track) return;
    state.index = index;
    state.current = track;
    updateNowPlaying();
    try {
      const info = await call("stream_url", {
        token: state.token,
        track_id: track.id,
        quality: state.quality,
      });
      if (!state.current || state.current.id !== track.id) return;
      // Demo melodies are short loops; real streams must not loop.
      audio.loop = String(info.url || "").startsWith("demo-");
      audio.src = info.url;
      await audio.play();
      rememberTrack(track);
      if (mascot) mascot.react("track", { title: displayTitle(track) });
      if (info.url && info.codec && info.codec !== "mp3" && info.codec !== "flac" && info.codec !== "flac-mp4") {
        // demo or exotic codec — keep the UI simple
      }
    } catch (err) {
      toast(`Не удалось включить: ${err.message}`);
    }
  }

  function rememberTrack(track) {
    state.recent = [track, ...state.recent.filter((item) => item.id !== track.id)].slice(0, 10);
    localStorage.setItem("mol4ik_recent", JSON.stringify(state.recent));
    renderRecent();
  }

  function updateNowPlaying() {
    const track = state.current;
    const miniTitle = $("mini-title");
    const miniArtist = $("mini-artist");
    if (track) {
      miniTitle.textContent = displayTitle(track);
      miniArtist.textContent = track.artist;
      $("mini-cover").src = track.cover || DEFAULT_COVER;
      $("player-title").textContent = displayTitle(track);
      $("player-artist").textContent = track.artist;
      $("player-cover").src = track.cover || DEFAULT_COVER;
      $("mini-player").classList.remove("hidden");
      document.title = `${displayTitle(track)} — Mol4ikMusic`;
      setMediaSession(track);
    } else {
      miniTitle.textContent = "Ничего не играет";
      miniArtist.textContent = "Нажми на трек";
      $("mini-player").classList.add("hidden");
      $("player-title").textContent = "Ничего не играет";
      $("player-artist").textContent = "Выбери трек";
      document.title = "Mol4ikMusic";
    }
    document.querySelectorAll(".track").forEach((row) => {
      row.classList.toggle("is-current", !!track && row.dataset.trackId === track.id);
    });
    renderQueue();
    updatePlayButtons();
  }

  function updatePlayButtons() {
    playIcon($("mini-toggle"), state.playing);
    playIcon($("player-toggle"), state.playing);
    const visualizer = $("visualizer");
    visualizer.classList.toggle("is-playing", state.playing);
    renderHome();
    renderLibrary();
  }

  async function togglePlay() {
    if (!state.current) {
      if (state.library.length) await playFromList(state.library, 0);
      else toast("Сначала выбери трек");
      return;
    }
    if (audio.paused) {
      try { await audio.play(); } catch (err) { toast("Не удалось воспроизвести"); }
    } else {
      audio.pause();
    }
  }

  async function nextTrack() {
    if (!state.queue.length) return;
    await playIndex((state.index + 1) % state.queue.length);
  }

  async function previousTrack() {
    if (!state.queue.length) return;
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    await playIndex((state.index - 1 + state.queue.length) % state.queue.length);
  }

  function setMediaSession(track) {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: displayTitle(track),
        artist: track.artist,
        album: "Mol4ikMusic",
        artwork: [{ src: track.cover }],
      });
    } catch (_) { /* older WebView */ }
  }

  function updateProgressUI() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const current = audio.currentTime || 0;
    const percent = duration ? (current / duration) * 100 : 0;
    $("mini-progress").style.width = `${percent}%`;
    $("seek").value = duration ? Math.round((current / duration) * 1000) : 0;
    $("time-current").textContent = formatTime(current * 1000);
    $("time-total").textContent = formatTime(duration * 1000);
  }

  async function downloadCurrent() {
    const track = state.current;
    if (!track) { toast("Сначала выбери трек"); return; }
    const button = $("player-download");
    if (button.classList.contains("is-busy")) return;
    button.classList.add("is-busy");
    toast("Скачиваем трек…");
    try {
      const outcome = await call("download", {
        token: state.token,
        track_id: track.id,
        quality: state.quality,
      });
      const kb = Math.round(Number(outcome.bytes || 0) / 1024);
      toast(`Скачано: ${outcome.codec || "аудио"} · ${kb} КБ`);
      if (mascot) mascot.react("download");
    } catch (err) {
      toast(`Не удалось скачать: ${err.message}`);
    } finally {
      button.classList.remove("is-busy");
    }
  }

  audio.addEventListener("playing", () => {
    state.playing = true;
    if (mascot) {
      mascot.setPlaying(true);
      mascot.react("play");
    }
    updatePlayButtons();
    updateNowPlaying();
  });
  audio.addEventListener("pause", () => {
    state.playing = false;
    if (mascot) {
      mascot.setPlaying(false);
      mascot.react("pause");
    }
    updatePlayButtons();
  });
  audio.addEventListener("timeupdate", updateProgressUI);
  audio.addEventListener("loadedmetadata", updateProgressUI);
  audio.addEventListener("ended", () => nextTrack());
  audio.addEventListener("error", () => {
    if (audio.src) toast("Аудио не загрузилось");
    state.playing = false;
    updatePlayButtons();
  });

  // ------------------------------------------------------------
  // Auth
  // ------------------------------------------------------------

  function openAuth() {
    $("auth-modal").classList.remove("hidden");
    $("btn-logout").classList.toggle("hidden", !state.user);
    if (state.user) {
      setStatus(`Вы вошли как ${state.user.name || state.user.login}`);
    }
  }

  function closeAuth() {
    stopAuthPoll();
    $("auth-modal").classList.add("hidden");
  }

  function stopAuthPoll() {
    if (state.authPoll) clearInterval(state.authPoll);
    state.authPoll = null;
  }

  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
        return true;
      }
    } catch (_) { /* fall through */ }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  function openExternal(url) {
    if (NATIVE && window.Mol4ik.openUrl) {
      window.Mol4ik.openUrl(url);
    } else {
      window.open(url, "_blank", "noopener");
    }
  }

  async function startDeviceLogin() {
    stopAuthPoll();
    setStatus("Получаем код…");
    const button = $("btn-device-login");
    button.disabled = true;
    try {
      const code = await call("device_code");
      if (!code || !code.device_code) throw new Error("Яндекс не вернул код");
      $("device-box").classList.remove("hidden");
      $("device-code").textContent = code.user_code;
      const baseUrl = code.verification_url || "https://ya.ru/device";
      const url = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}user_code=${encodeURIComponent(code.user_code)}`;
      $("device-link").href = url;
      $("device-link").querySelector("span").textContent = baseUrl.replace(/^https?:\/\//, "");
      copyText(code.user_code);
      setStatus("Код скопирован. Подтверди вход на странице Яндекса.");
      openExternal(url);

      const interval = Math.max(1, Number(code.interval) || 5) * 1000;
      state.authDeadline = Date.now() + (Number(code.expires_in) || 600) * 1000;
      let failures = 0;
      state.authPoll = setInterval(async () => {
        if (Date.now() > state.authDeadline) {
          stopAuthPoll();
          setStatus("Время ожидания истекло — попробуй ещё раз", true);
          return;
        }
        try {
          const result = await call("device_poll", { device_code: code.device_code });
          failures = 0;
          if (result.status === "success" && result.access_token) {
            stopAuthPoll();
            state.token = result.access_token;
            localStorage.setItem("mol4ik_token", state.token);
            $("device-box").classList.add("hidden");
            setStatus("Готово! Загружаем любимые треки…");
            await refreshAccount();
            setStatus("Вход выполнен ✨");
            if (mascot) mascot.react("auth");
            setTimeout(closeAuth, 700);
          } else if (result.status === "error") {
            stopAuthPoll();
            setStatus(result.error_description || result.error || "Ошибка входа", true);
          }
        } catch (err) {
          failures += 1;
          if (failures >= 6) {
            stopAuthPoll();
            setStatus("Нет связи с Яндексом — проверь интернет", true);
          }
        }
      }, interval);
    } catch (err) {
      setStatus(`Не получилось: ${err.message}`, true);
    } finally {
      button.disabled = false;
    }
  }

  async function refreshAccount() {
    if (!state.token) {
      state.user = null;
      state.library = [];
      state.totalLiked = 0;
      renderAll();
      return;
    }
    try {
      const user = await call("status", { token: state.token });
      const library = await call("library", { token: state.token });
      state.user = user;
      state.library = (library.tracks || []).map(normalizeTrack);
      state.totalLiked = library.total_liked || state.library.length;
      renderAll();
    } catch (err) {
      state.user = null;
      state.library = [];
      state.totalLiked = 0;
      renderAll();
      throw err;
    }
  }

  async function saveManualToken() {
    const token = $("token-input").value.trim();
    if (!token) return;
    setStatus("Проверяем токен…");
    try {
      const user = await call("status", { token });
      state.token = token;
      state.user = user;
      localStorage.setItem("mol4ik_token", token);
      $("token-input").value = "";
      await refreshAccount();
      setStatus(`Привет, ${user.name || user.login}!`);
      if (mascot) mascot.react("auth");
      setTimeout(closeAuth, 700);
    } catch (err) {
      setStatus(`Токен не подошёл: ${err.message}`, true);
    }
  }

  function logout() {
    state.token = "";
    state.user = null;
    state.library = [];
    state.totalLiked = 0;
    state.recent = [];
    localStorage.removeItem("mol4ik_token");
    localStorage.removeItem("mol4ik_recent");
    stopAuthPoll();
    audio.pause();
    audio.removeAttribute("src");
    state.current = null;
    state.queue = [];
    state.index = -1;
    setStatus("Ты вышел из аккаунта");
    $("btn-logout").classList.add("hidden");
    renderAll();
    updateNowPlaying();
    if (mascot) mascot.react("logout");
    toast("До новых встреч 🌸");
  }

  // ------------------------------------------------------------
  // Search
  // ------------------------------------------------------------

  async function runSearch(query) {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      state.searchTracks = [];
      renderSearch();
      return;
    }
    if (NATIVE && !state.token) {
      $("search-results").replaceChildren();
      emptyState($("search-results"), "Нужен вход", "Войди в аккаунт, чтобы искать.");
      return;
    }
    try {
      const tracks = await call("search", { token: state.token, query: trimmed });
      state.searchTracks = (Array.isArray(tracks) ? tracks : []).map(normalizeTrack);
      renderSearch();
      if (mascot && state.searchTracks.length) {
        mascot.react("search", { count: state.searchTracks.length });
      }
    } catch (err) {
      state.searchTracks = [];
      renderSearch();
      toast(`Поиск не удался: ${err.message}`);
    }
  }

  // ------------------------------------------------------------
  // Mascot & effects
  // ------------------------------------------------------------

  function initPetals() {
    const canvas = $("petals");
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const colors = ["#ffb3e8", "#ff8fd8", "#d8b4fe", "#9ae6ff", "#ffffff"];
    const petals = [];
    let width = 0;
    let height = 0;
    let dpr = 1;

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function makePetal(randomY = true) {
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -20,
        size: 4 + Math.random() * 7,
        speed: 0.25 + Math.random() * 0.7,
        sway: 14 + Math.random() * 30,
        phase: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.02,
        rotation: Math.random() * Math.PI * 2,
        alpha: 0.18 + Math.random() * 0.42,
        color: colors[Math.floor(Math.random() * colors.length)],
      };
    }

    resize();
    window.addEventListener("resize", resize);
    const count = width < 520 ? 24 : 46;
    for (let i = 0; i < count; i += 1) petals.push(makePetal());

    let last = performance.now();
    function frame(now) {
      const delta = Math.min(32, now - last) / 16.6;
      last = now;
      context.clearRect(0, 0, width, height);
      for (let i = 0; i < petals.length; i += 1) {
        const petal = petals[i];
        petal.y += petal.speed * delta;
        petal.x += Math.sin(now / 1600 + petal.phase) * 0.35 * delta;
        petal.rotation += petal.spin * delta;
        if (petal.y > height + 24) {
          petals[i] = makePetal(false);
          continue;
        }
        context.save();
        context.translate(petal.x, petal.y);
        context.rotate(petal.rotation);
        context.globalAlpha = petal.alpha;
        context.fillStyle = petal.color;
        context.beginPath();
        context.moveTo(0, 0);
        context.bezierCurveTo(petal.size, -petal.size * 0.9, petal.size * 1.5, petal.size * 0.5, 0, petal.size);
        context.bezierCurveTo(-petal.size * 1.5, petal.size * 0.5, -petal.size, -petal.size * 0.9, 0, 0);
        context.fill();
        context.restore();
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function spawnHearts(target, clientX, clientY) {
    const rect = target.getBoundingClientRect();
    const x = clientX != null ? clientX - rect.left : rect.width / 2;
    const y = clientY != null ? clientY - rect.top : rect.height / 3;
    const symbols = ["♥", "✦", "♪", "♡", "✧"];
    for (let i = 0; i < 7; i += 1) {
      const heart = document.createElement("span");
      heart.className = "heart-pop";
      heart.textContent = symbols[Math.floor(Math.random() * symbols.length)];
      heart.style.left = `${x + (Math.random() - 0.5) * 80}px`;
      heart.style.top = `${y + (Math.random() - 0.5) * 40}px`;
      heart.style.fontSize = `${14 + Math.random() * 14}px`;
      target.appendChild(heart);
      setTimeout(() => heart.remove(), 1300);
    }
  }

  function initTilt() {
    if (!window.matchMedia || !window.matchMedia("(hover: hover)").matches) return;
    document.querySelectorAll(".tilt").forEach((element) => {
      element.addEventListener("pointermove", (event) => {
        const rect = element.getBoundingClientRect();
        const px = (event.clientX - rect.left) / rect.width - 0.5;
        const py = (event.clientY - rect.top) / rect.height - 0.5;
        element.style.transform = `perspective(900px) rotateY(${px * 5}deg) rotateX(${py * -4}deg)`;
      });
      element.addEventListener("pointerleave", () => {
        element.style.transform = "";
      });
    });
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.body.dataset.theme = theme;
    localStorage.setItem("mol4ik_theme", theme);
    document.querySelectorAll(".mood-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.theme === theme);
    });
  }

  function applyQuality(quality) {
    state.quality = quality;
    localStorage.setItem("mol4ik_quality", quality);
    document.querySelectorAll(".quality-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.quality === quality);
    });
    $("stat-quality").textContent = qualityLabel();
  }

  // ------------------------------------------------------------
  // Event wiring
  // ------------------------------------------------------------

  function wireEvents() {
    $("btn-auth").addEventListener("click", openAuth);
    $("auth-close").addEventListener("click", closeAuth);
    $("auth-modal").addEventListener("click", (event) => {
      if (event.target === $("auth-modal")) closeAuth();
    });
    $("btn-device-login").addEventListener("click", startDeviceLogin);
    $("btn-token-save").addEventListener("click", saveManualToken);
    $("btn-logout").addEventListener("click", logout);
    $("device-code").addEventListener("click", () => {
      const code = $("device-code").textContent.trim();
      if (copyText(code)) toast("Код скопирован");
    });

    document.querySelectorAll(".nav-btn[data-view]").forEach((button) => {
      button.addEventListener("click", () => switchView(button.dataset.view));
    });
    $("nav-player").addEventListener("click", () => {
      if (state.current) $("player-overlay").classList.remove("hidden");
      else toast("Сначала включи трек");
    });

    $("mini-open").addEventListener("click", () => $("player-overlay").classList.remove("hidden"));
    $("player-close").addEventListener("click", () => $("player-overlay").classList.add("hidden"));
    $("mini-toggle").addEventListener("click", togglePlay);
    $("player-toggle").addEventListener("click", togglePlay);
    $("mini-next").addEventListener("click", nextTrack);
    $("player-next").addEventListener("click", nextTrack);
    $("player-prev").addEventListener("click", previousTrack);

    $("seek").addEventListener("input", () => {
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      if (!duration) return;
      audio.currentTime = (Number($("seek").value) / 1000) * duration;
    });

    $("player-like").addEventListener("click", () => {
      $("player-like").classList.toggle("is-liked");
      toast($("player-like").classList.contains("is-liked") ? "Добавлено в настроение ♥" : "Убрали из настроения");
    });

    $("player-download").addEventListener("click", downloadCurrent);

    $("btn-wave").addEventListener("click", async () => {
      if (!state.user) { openAuth(); return; }
      if (!state.library.length) { toast("Нет любимых треков для волны"); return; }
      const index = Math.floor(Math.random() * state.library.length);
      toast(`Волна: ${state.library[index].title}`);
      await playFromList(state.library, index);
    });

    $("btn-shuffle").addEventListener("click", async () => {
      const pool = state.library.length ? state.library : state.recent;
      if (!pool.length) { toast("Сначала выбери трек"); return; }
      await playFromList(pool, Math.floor(Math.random() * pool.length));
    });

    document.querySelectorAll(".mood-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        applyTheme(chip.dataset.theme);
        if (mascot) mascot.react("theme");
        toast(`Настроение: ${chip.textContent.trim()}`);
      });
    });

    document.querySelectorAll(".quality-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        applyQuality(chip.dataset.quality);
        if (mascot) mascot.react("quality", { quality: chip.dataset.quality });
        toast(`Качество: ${qualityLabel()}`);
      });
    });

    $("search-input").addEventListener("input", (event) => {
      clearTimeout(state.searchTimer);
      const query = event.target.value;
      state.searchTimer = setTimeout(() => runSearch(query), 420);
    });
    $("search-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        clearTimeout(state.searchTimer);
        runSearch(event.target.value);
        event.target.blur();
      }
    });

    const mascotWrap = $("mascot-wrap");
    $("mascot").addEventListener("click", (event) => {
      spawnHearts(mascotWrap, event.clientX, event.clientY);
    });
    document.querySelectorAll(".moods").forEach((row) => {
      row.addEventListener("click", (event) => {
        if (event.target.classList.contains("mood-chip")) {
          for (let i = 0; i < 5; i += 1) {
            setTimeout(() => spawnHearts(mascotWrap, null, null), i * 70);
          }
        }
      });
    });

    document.addEventListener("keydown", (event) => {
      if (event.target instanceof HTMLInputElement) return;
      if (event.code === "Space") {
        event.preventDefault();
        togglePlay();
      }
      if (event.code === "Escape") {
        $("player-overlay").classList.add("hidden");
        closeAuth();
      }
    });
  }

  // ------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------

  function boot() {
    // Demo mode (opened in a normal browser): pretend to be logged in so the
    // full UI can be previewed without the Android bridge.
    if (!NATIVE && !state.token) {
      state.token = "demo-token";
    }
    applyTheme(state.theme);
    applyQuality(state.quality);
    wireEvents();
    initPetals();
    initTilt();
    renderAll();
    updateNowPlaying();
    renderSearch();
    if (mascot) mascot.setView("home");

    if (NATIVE && window.Mol4ik.version) {
      try { console.log("Mol4ikMusic", window.Mol4ik.version()); } catch (_) {}
    }

    if (state.token) {
      refreshAccount()
        .then(() => {
          if (mascot) mascot.react("boot", { loggedIn: !!state.user });
        })
        .catch((err) => {
          if (mascot) mascot.react("boot", { loggedIn: false });
          toast(`Не удалось загрузить аккаунт: ${err.message}`);
        });
    } else if (mascot) {
      mascot.react("boot", { loggedIn: false });
    }
  }

  // Android back button: close overlays first, return true when handled.
  window.mol4ikHandleBack = function () {
    const player = $("player-overlay");
    if (player && !player.classList.contains("hidden")) {
      player.classList.add("hidden");
      return true;
    }
    const auth = $("auth-modal");
    if (auth && !auth.classList.contains("hidden")) {
      closeAuth();
      return true;
    }
    return false;
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
