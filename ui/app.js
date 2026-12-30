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
  const DEMO_WAVES = [
    { id: "user:onyourwave", name: "Моя волна", group: "Личное", description: "Рекомендации по твоему вкусу" },
    { id: "user:collection", name: "Мне нравится", group: "Личное", description: "Твои любимые треки" },
    { id: "genre:pop", name: "Поп", group: "Жанры", description: "Мейнстрим и радиохиты" },
    { id: "genre:rock", name: "Рок", group: "Жанры", description: "Гитары и драйв" },
    { id: "genre:electronic", name: "Электроника", group: "Жанры", description: "Синтетика и биты" },
    { id: "mood:calm", name: "Спокойное", group: "Настроение", description: "Для тихих вечеров" },
    { id: "mood:energetic", name: "Энергичное", group: "Настроение", description: "Когда нужен заряд" },
    { id: "activity:work", name: "Для работы", group: "Занятия", description: "Фокус без слов" },
  ];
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
      case "waves":
        return DEMO_WAVES;
      case "wave_tracks": {
        const offset = demoWaveOffset % DEMO_LIBRARY.length;
        demoWaveOffset += 1;
        const tracks = [...DEMO_LIBRARY.slice(offset), ...DEMO_LIBRARY.slice(0, offset)];
        return { batch_id: `demo-batch-${demoWaveOffset}`, tracks };
      }
      case "wave_feedback":
        return { ok: true };
      default:
        throw new Error(`Неизвестная операция: ${op}`);
    }
  }

  let demoWaveOffset = 0;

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
    waves: [],
    wavesLoaded: false,
    waveId: localStorage.getItem("mol4ik_wave") || "user:onyourwave",
    waveBatchId: "",
    waveTracks: [],
    waveMode: false,
    waveLoading: false,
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
  // Adaptive palette from the current cover (Liquid Glass accent)
  // ------------------------------------------------------------

  const paletteCache = new Map();

  function hsl(h, s, l) {
    return `hsl(${Math.round((h + 360) % 360)} ${Math.round(s)}% ${Math.round(l)}%)`;
  }

  function fallbackPalette(seed) {
    let hash = 0;
    const text = String(seed || "mol4ik");
    for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    const hue = hash % 360;
    return [hsl(hue, 74, 62), hsl(hue + 42, 68, 54), hsl(hue - 46, 70, 60)];
  }

  function paletteFromPixels(data) {
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue;
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const lightness = (max + min) / 2;
      if (lightness < 0.08 || lightness > 0.94) continue;
      const chroma = max - min;
      const sat = chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * lightness - 1));
      let hue = 0;
      if (chroma !== 0) {
        if (max === r) hue = ((g - b) / chroma) % 6;
        else if (max === g) hue = (b - r) / chroma + 2;
        else hue = (r - g) / chroma + 4;
        hue *= 60;
      }
      const weight = 0.25 + sat * 0.75;
      const key = `${Math.round(hue / 18) * 18}:${Math.round(sat * 3)}:${Math.round(lightness * 3)}`;
      const entry = buckets.get(key) || { weight: 0, hue: 0, sat: 0, light: 0 };
      entry.weight += weight;
      entry.hue += hue * weight;
      entry.sat += sat * weight;
      entry.light += lightness * weight;
      buckets.set(key, entry);
    }
    const sorted = [...buckets.values()].sort((a, b) => b.weight - a.weight).slice(0, 6);
    if (!sorted.length) return null;
    const first = sorted[0];
    const hue = first.hue / first.weight;
    const sat = (first.sat / first.weight) * 100;
    const light = (first.light / first.weight) * 100;
    const vivid = [hsl(hue, Math.max(58, sat), Math.min(68, Math.max(46, light)) ) ];
    vivid.push(hsl(hue + 38, Math.max(52, sat * 0.9), Math.min(64, Math.max(44, light)) ));
    // A cool secondary keeps the gradient from turning monochrome.
    const cool = sorted.find((b) => Math.abs((b.hue / b.weight) - hue) > 70);
    vivid.push(cool ? hsl(cool.hue / cool.weight, 62, 58) : hsl(hue - 60, 62, 56));
    return vivid;
  }

  function loadCoverPalette(url) {
    if (!url) return Promise.resolve(null);
    if (paletteCache.has(url)) return Promise.resolve(paletteCache.get(url));
    return new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.decoding = "async";
      image.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 32;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(image, 0, 0, 32, 32);
          const palette = paletteFromPixels(context.getImageData(0, 0, 32, 32).data);
          paletteCache.set(url, palette);
          resolve(palette);
        } catch (_) {
          paletteCache.set(url, null);
          resolve(null);
        }
      };
      image.onerror = () => resolve(null);
      image.src = url;
    });
  }

  let paletteSerial = 0;
  function applyPalette(colors) {
    const style = document.body.style;
    if (!colors) {
      style.removeProperty("--accent");
      style.removeProperty("--accent-2");
      style.removeProperty("--accent-3");
      return;
    }
    style.setProperty("--accent", colors[0]);
    style.setProperty("--accent-2", colors[1]);
    style.setProperty("--accent-3", colors[2]);
  }

  function refreshPalette(track) {
    const serial = ++paletteSerial;
    if (!track) {
      applyPalette(null);
      return;
    }
    const seed = fallbackPalette(track.id || track.title);
    applyPalette(seed);
    loadCoverPalette(track.cover).then((colors) => {
      if (serial !== paletteSerial) return;
      if (colors) applyPalette(colors);
    });
  }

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
    if (name === "waves") {
      renderWaves();
      loadWaves();
    }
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
    renderWaves();
    renderQueue();
  }

  // ------------------------------------------------------------
  // Waves (rotor radio)
  // ------------------------------------------------------------

  function currentWave() {
    return state.waves.find((wave) => wave.id === state.waveId) || null;
  }

  function renderWaves() {
    const container = $("wave-groups");
    container.replaceChildren();

    const wave = currentWave();
    $("wave-now-name").textContent = wave ? wave.name : "Моя волна";
    $("wave-now-sub").textContent = wave && wave.description
      ? wave.description
      : "Бесконечный поток рекомендаций под тебя.";
    $("wave-play").querySelector("span").textContent = state.waveMode && state.playing ? "Пауза" : "Включить";
    $("wave-status").textContent = state.waveLoading ? "загружаю…" : "";

    const groups = new Map();
    for (const item of state.waves) {
      const key = item.group || "Волны";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }

    if (!groups.size) {
      if (!state.wavesLoaded && !state.waveLoading && state.user) {
        emptyState(container, "Собираю волны", "Ещё секунду — спрошу у Яндекса.");
        loadWaves();
      } else {
        emptyState(container, "Волны не загрузились", state.user
          ? "Проверь соединение и открой экран ещё раз."
          : "Войди в Яндекс Музыку, чтобы включить волну.");
      }
      renderWaveTracks();
      return;
    }

    for (const [group, items] of groups) {
      const title = document.createElement("span");
      title.className = "wave-group-title";
      title.textContent = group;
      container.appendChild(title);

      const row = document.createElement("div");
      row.className = "wave-chips";
      for (const item of items) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "wave-chip";
        chip.dataset.waveId = item.id;
        if (item.id === state.waveId) chip.classList.add("active");
        chip.textContent = item.name;
        chip.title = item.description || item.name;
        chip.addEventListener("click", () => selectWave(item.id));
        row.appendChild(chip);
      }
      container.appendChild(row);
    }
    renderWaveTracks();
  }

  function renderWaveTracks() {
    const tracks = state.waveTracks;
    $("wave-count").textContent = tracks.length
      ? `${tracks.length} ${plural(tracks.length, "трек", "трека", "треков")}`
      : "";
    $("wave-more").disabled = state.waveLoading || !state.user;
    $("wave-actions").classList.toggle("hidden", !tracks.length);
    renderTrackList($("wave-tracks"), tracks, state.user
      ? { title: "Волна ещё молчит", subtitle: "Нажми «Включить» — подберу треки." }
      : { title: "Нужен вход", subtitle: "Волны работают с аккаунтом Яндекс Музыки." });
  }

  async function loadWaves(force = false) {
    if (!state.user && !state.token) return;
    if (state.waveLoading) return;
    if (state.waves.length && !force) return;
    state.waveLoading = true;
    renderWaves();
    try {
      const waves = await call("waves", { token: state.token });
      state.waves = Array.isArray(waves) ? waves.filter((wave) => wave && wave.id) : [];
      if (!state.waves.some((wave) => wave.id === state.waveId) && state.waves.length) {
        state.waveId = state.waves[0].id;
        localStorage.setItem("mol4ik_wave", state.waveId);
      }
      state.wavesLoaded = true;
    } catch (err) {
      toast(`Волны не загрузились: ${err.message}`);
    } finally {
      state.waveLoading = false;
      renderWaves();
    }
  }

  function selectWave(id) {
    if (state.waveId === id) return;
    state.waveId = id;
    state.waveTracks = [];
    state.waveBatchId = "";
    localStorage.setItem("mol4ik_wave", id);
    renderWaves();
    const wave = currentWave();
    if (state.waveMode) {
      // Switching stations while listening restarts the stream immediately.
      startWave();
    } else if (wave) {
      toast(`Выбрана волна «${wave.name}»`);
    }
  }

  async function loadWaveBatch() {
    if (state.waveLoading) return [];
    state.waveLoading = true;
    renderWaveTracks();
    try {
      const batch = await call("wave_tracks", {
        token: state.token,
        station: state.waveId,
      });
      const tracks = (batch && Array.isArray(batch.tracks) ? batch.tracks : [])
        .map(normalizeTrack)
        .filter((track) => track && track.id);
      state.waveBatchId = (batch && batch.batch_id) || "";
      state.waveTracks = [...state.waveTracks, ...tracks];
      return tracks;
    } catch (err) {
      toast(`Волна не отвечает: ${err.message}`);
      return [];
    } finally {
      state.waveLoading = false;
      renderWaveTracks();
    }
  }

  async function startWave() {
    if (!state.user && !state.token) {
      openAuth();
      return;
    }
    state.waveMode = true;
    if (!state.waveTracks.length) {
      const tracks = await loadWaveBatch();
      if (!tracks.length) {
        state.waveMode = false;
        return;
      }
    }
    await playFromList(state.waveTracks, 0, { wave: true });
  }

  async function waveFeedback(kind) {
    if (!state.waveMode || !state.current) return;
    try {
      await call("wave_feedback", {
        token: state.token,
        station: state.waveId,
        track_id: state.current.id,
        batch_id: state.waveBatchId,
        kind,
      });
    } catch (err) {
      console.warn("wave feedback failed", err);
    }
  }

  // ------------------------------------------------------------
  // Playback
  // ------------------------------------------------------------

  function playIcon(button, playing) {
    const use = button.querySelector("use");
    if (use) use.setAttribute("href", playing ? "#i-pause" : "#i-play");
    button.setAttribute("aria-label", playing ? "Пауза" : "Играть");
  }

  async function playFromList(list, index, options = {}) {
    state.waveMode = !!options.wave;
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

  // ------------------------------------------------------------
  // Synced lyrics
  // The panel accepts lines from the native side (window.Mol4ikLyrics) and
  // otherwise asks the free LRCLIB catalogue. A miss keeps the panel hidden
  // instead of showing invented text. Expected shape: [{ text, time }].
  // ------------------------------------------------------------

  const lyricsCache = new Map();
  let lyricsSerial = 0;
  let activeLyric = null;
  let lyricsCooldownUntil = 0;

  function setLyrics(lines) {
    const panel = $("lyrics");
    const list = $("lyrics-scroll");
    if (!panel || !list) return;
    activeLyric = null;
    list.textContent = "";
    list.style.transform = "";
    const usable = Array.isArray(lines) ? lines.filter((line) => line && line.text) : [];
    panel.classList.toggle("is-empty", usable.length === 0);
    for (const line of usable) {
      const node = document.createElement("p");
      node.className = "lyrics-line";
      node.textContent = line.text;
      if (line.time != null) node.dataset.time = String(line.time);
      list.appendChild(node);
    }
    if (usable.length) highlightLyric(audio.currentTime || 0);
  }

  function highlightLyric(seconds) {
    const lines = document.querySelectorAll(".lyrics-line");
    let active = null;
    for (const line of lines) {
      const time = Number(line.dataset.time);
      if (line.dataset.time && !Number.isNaN(time) && time <= seconds) active = line;
    }
    if (active === activeLyric) return;
    activeLyric = active;
    for (const line of lines) line.classList.toggle("is-active", line === active);
    const list = $("lyrics-scroll");
    const panel = $("lyrics");
    if (!active || !list || !panel) return;
    // Keep the sung line around the vertical middle of the glass panel.
    const offset = active.offsetTop - panel.clientHeight * 0.42;
    list.style.transform = `translateY(${-Math.max(0, offset)}px)`;
  }

  function parseLrc(text) {
    const lines = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const body = raw.replace(/\[[^\]]*\]/g, "").trim();
      if (!body) continue;
      const stamps = raw.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g);
      for (const stamp of stamps) {
        const fraction = stamp[3] ? Number(`0.${stamp[3].padEnd(3, "0").slice(0, 3)}`) : 0;
        lines.push({ time: Number(stamp[1]) * 60 + Number(stamp[2]) + fraction, text: body });
      }
    }
    return lines.sort((a, b) => a.time - b.time);
  }

  function lyricsQuery(track) {
    const title = displayTitle(track)
      .replace(/[([].*?[)\]]/g, " ")
      .replace(/\s*[-–—]\s*(remaster(ed)?|remix|edit|version|live|acoustic|instrumental|prod\..*)$/i, " ")
      .replace(/\s+/g, " ")
      .trim();
    const artist = String(track.artist || "").replace(/\s*[×x&\/]\s*/g, " ").trim();
    return { title, artist, both: `${artist} ${title}`.trim() };
  }

  function pickLyrics(list, track) {
    if (!Array.isArray(list) || !list.length) return [];
    const wanted = Number(track.durationMs || 0) / 1000;
    const ranked = list
      .filter((item) => item && !item.instrumental && (item.syncedLyrics || item.plainLyrics))
      .map((item) => {
        const synced = item.syncedLyrics ? parseLrc(item.syncedLyrics) : [];
        const plain = !synced.length && item.plainLyrics
          ? item.plainLyrics.split(/\r?\n/).map((text) => text.trim()).filter(Boolean).map((text) => ({ time: null, text }))
          : [];
        const lines = synced.length ? synced : plain;
        const drift = wanted && item.duration ? Math.abs(item.duration - wanted) : 99;
        return { lines, drift, sync: synced.length ? 1 : 0 };
      })
      .filter((item) => item.lines.length >= 2)
      .sort((a, b) => b.sync - a.sync || (a.sync ? a.drift - b.drift : 0));
    return ranked.length ? ranked[0].lines : [];
  }

  async function searchLyrics(query) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      // The free catalogue rate-limits bursts: back off for a minute instead of
      // hammering it with every track the user skips through.
      if (response.status === 429) {
        lyricsCooldownUntil = Date.now() + 60000;
        return [];
      }
      if (!response.ok) return [];
      return await response.json();
    } catch (_) {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async function requestLyrics(track) {
    const serial = ++lyricsSerial;
    setLyrics([]);
    if (!track) return;
    const query = lyricsQuery(track);
    if (!query.both) return;
    if (Date.now() < lyricsCooldownUntil) return;
    if (lyricsCache.has(query.both)) {
      const cached = lyricsCache.get(query.both);
      if (serial === lyricsSerial && cached.length) setLyrics(cached);
      return;
    }
    let hits = await searchLyrics(query.both);
    let lines = pickLyrics(hits, track);
    // Romaji vs. native titles rarely match on the first try: retry with the
    // bare title before giving up.
    if (!lines.length && query.title && query.title !== query.both) {
      hits = await searchLyrics(query.title);
      lines = pickLyrics(hits, track);
    }
    // Only hits are cached: a failed lookup should be retried next time.
    if (lines.length) lyricsCache.set(query.both, lines);
    if (serial === lyricsSerial && lines.length) setLyrics(lines);
  }

  window.Mol4ikLyrics = {
    set: setLyrics,
    clear: () => setLyrics([]),
    highlight: highlightLyric,
    load: requestLyrics,
  };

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
      refreshPalette(track);
      requestLyrics(track);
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
      refreshPalette(null);
      lyricsSerial++;
      setLyrics([]);
    }
    document.querySelectorAll(".track").forEach((row) => {
      row.classList.toggle("is-current", !!track && row.dataset.trackId === track.id);
    });
    $("player-like").classList.remove("is-liked");
    $("player-dislike").classList.remove("is-active");
    renderQueue();
    updatePlayButtons();
  }

  function updatePlayButtons() {
    playIcon($("mini-toggle"), state.playing);
    playIcon($("player-toggle"), state.playing);
    const visualizer = $("visualizer");
    visualizer.classList.toggle("is-playing", state.playing);
    const vinyl = $("vinyl");
    if (vinyl) vinyl.classList.toggle("is-spinning", state.playing);
    const wavePlay = $("wave-play");
    if (wavePlay) wavePlay.querySelector("span").textContent = state.waveMode && state.playing ? "Пауза" : "Включить";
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
    if (state.waveMode) {
      await waveFeedback("skip");
      if (state.index >= state.queue.length - 1) {
        const added = await loadWaveBatch();
        if (added.length) state.queue = state.waveTracks.map(normalizeTrack);
      }
      if (state.index + 1 < state.queue.length) {
        await playIndex(state.index + 1);
      }
      return;
    }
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
    $("seek").style.setProperty("--seek-progress", `${percent}%`);
    highlightLyric(current);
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
    startEnergyLoop();
    updatePlayButtons();
    updateNowPlaying();
  });
  audio.addEventListener("pause", () => {
    state.playing = false;
    if (mascot) {
      mascot.setPlaying(false);
      mascot.react("pause");
    }
    stopEnergyLoop();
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
      // Waves are independent of the library call; fetch them once the account
      // is known so the wave tab is ready by the time it is opened.
      loadWaves(true);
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

  // The 3D mascot sways to the actual audio, so the beat comes from an
  // AnalyserNode instead of a timer.
  const mascot3d = () => window.Mol4ikMascot3D || null;
  let audioAnalyser = null;
  let analyserBytes = null;
  let energyTimer = null;

  function startEnergyLoop() {
    const view = mascot3d();
    if (!view) return;
    view.setPlaying(true);
    if (energyTimer) return;
    try {
      if (!audioAnalyser) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        const context = new Context();
        const source = context.createMediaElementSource(audio);
        const analyser = context.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.78;
        source.connect(analyser);
        analyser.connect(context.destination);
        audioAnalyser = analyser;
        analyserBytes = new Uint8Array(analyser.frequencyBinCount);
      }
      audioAnalyser.context.resume();
    } catch (err) {
      // Some WebViews refuse a media-element source; the mascot then sways at
      // its default tempo, which is still fine.
      console.warn("Analyser unavailable:", err);
      audioAnalyser = null;
      return;
    }
    energyTimer = setInterval(() => {
      const current = mascot3d();
      if (!current || !audioAnalyser || !analyserBytes) return;
      audioAnalyser.getByteFrequencyData(analyserBytes);
      let sum = 0;
      for (let i = 0; i < analyserBytes.length; i++) sum += analyserBytes[i];
      const average = sum / analyserBytes.length / 255;
      current.setEnergy(Math.min(1, average * 2.6));
    }, 120);
  }

  function stopEnergyLoop() {
    if (energyTimer) clearInterval(energyTimer);
    energyTimer = null;
    const view = mascot3d();
    if (view) {
      view.setPlaying(false);
      view.setEnergy(0);
    }
  }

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
      const liked = $("player-like").classList.toggle("is-liked");
      $("player-dislike").classList.remove("is-active");
      if (state.waveMode) waveFeedback(liked ? "like" : "skip");
      toast(liked ? "Волна запомнит: нравится ♥" : "Убрали из настроения");
    });

    $("player-dislike").addEventListener("click", () => {
      const disliked = $("player-dislike").classList.toggle("is-active");
      $("player-like").classList.remove("is-liked");
      if (state.waveMode) waveFeedback(disliked ? "dislike" : "like");
      toast(disliked ? "Волна запомнит: не в настроение" : "Отменили дизлайк");
      if (disliked) nextTrack();
    });

    $("player-download").addEventListener("click", downloadCurrent);

    $("btn-wave").addEventListener("click", async () => {
      if (!state.user && !state.token) { openAuth(); return; }
      switchView("waves");
      await startWave();
    });

    $("wave-play").addEventListener("click", async () => {
      if (state.waveMode && state.playing) {
        audio.pause();
        return;
      }
      if (state.waveMode && state.current) {
        await togglePlay();
        return;
      }
      await startWave();
    });

    $("wave-more").addEventListener("click", async () => {
      const added = await loadWaveBatch();
      if (added.length) {
        if (state.waveMode) state.queue = state.waveTracks.map(normalizeTrack);
        toast(`Добавил ${trackCount(added.length)}`);
      }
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
