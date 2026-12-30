/* ============================================================
   Mol4ik — the character who lives in the app.

   She reacts to what you do (play, pause, download, search, theme),
   blinks, dances with the music, gets sleepy when nothing happens and
   follows you around as a small companion outside the home screen.
   ============================================================ */

(() => {
  "use strict";

  const LINES = {
    boot: [
      "Привет! Я Мол4ик — твой проводник в музыку.",
      "О, привет. Что послушаем сегодня?",
      "Я на месте. Волосы-антенна уже наготове 🎧",
    ],
    bootGuest: [
      "Привет! Я Мол4ик. Войди в аккаунт — и я покажу твои любимые треки.",
      "Я тут. Только без входа не увижу, что тебе нравится — нажми на аватарку.",
    ],
    play: [
      "О, эта песня — огонь!",
      "Люблю этот бит ♪",
      "Погнали!",
      "Ух, мурашки…",
      "Вот это настроение.",
    ],
    pause: [
      "Тишина тоже красивая.",
      "Пауза? Я тут посижу.",
      "Отдохнём немного.",
    ],
    track: [
      "Ммм, «{title}»… отличный выбор.",
      "«{title}» — прямо в настроение.",
      "Оу, «{title}». Обожаю.",
      "Ставлю «{title}» в сердечко.",
    ],
    download: [
      "Сохранила в офлайн. Теперь можно и без сети.",
      "Скачано! Никаких буферов.",
      "Готово — трек теперь мой навсегда.",
    ],
    quality: {
      lossless: ["FLAC? Ты человек с хорошим вкусом.", "Лосслесс — это моё любимое."],
      hq: ["HQ — золотая середина.", "320 кбит/с — как раз то, что надо."],
      nq: ["Экономим трафик? Понимаю.", "NQ тоже сойдёт, если что."],
    },
    theme: [
      "О, новый вайб! Мне идёт.",
      "Сменила настроение — стало красиво.",
      "Этот цвет мне к лицу.",
    ],
    auth: [
      "Теперь я вижу твои любимые треки ✨",
      "Приятно познакомиться!",
      "Ура, у нас общий музыкальный вкус.",
    ],
    logout: [
      "Буду скучать. Возвращайся скорее!",
      "Окей… я подожду тебя здесь.",
    ],
    search: [
      "Нашла кое-что интересное.",
      "Смотри, что удалось найти.",
      "Кажется, тебе понравится.",
    ],
    poke: [
      "Хе-хе, щекотно!",
      "Я тут! 🎧",
      "Не отвлекай — я слушаю.",
      "Ещё разок?",
      "У меня оранжевая шевелюра — для настроения.",
      "Ты угадал: я живу в этом приложении.",
    ],
    sleepy: [
      "zZz…",
      "…я не сплю, я медитирую.",
      "Ммм… ещё одну песню…",
    ],
    downloadError: ["Ой, не получилось скачать. Проверь интернет?"],
  };

  const COOLDOWN = {
    play: 7000,
    pause: 7000,
    track: 5000,
    download: 2500,
    quality: 4500,
    theme: 3500,
    search: 4000,
    auth: 3000,
    logout: 3000,
    poke: 900,
  };

  const SLEEP_AFTER_MS = 55000;
  const IDLE_TALK_EVERY_MS = 42000;

  let heroWrap = null;
  let heroBubble = null;
  let stage = null;
  let companion = null;
  let companionBubble = null;
  let currentView = "home";
  let playing = false;
  let sleepy = false;
  let lastInteraction = Date.now();
  let lastIdleLine = Date.now();
  let lastLine = "";
  let booted = false;
  const lastReacted = {};

  function now() {
    return Date.now();
  }

  function pick(pool) {
    if (!pool || !pool.length) return "";
    let line = pool[Math.floor(Math.random() * pool.length)];
    if (pool.length > 1 && line === lastLine) {
      line = pool[(pool.indexOf(line) + 1) % pool.length];
    }
    lastLine = line;
    return line;
  }

  function showBubble(element, text) {
    if (!element) return;
    element.textContent = text;
    element.classList.remove("hidden");
    element.classList.remove("pop");
    // restart the pop animation
    void element.offsetWidth;
    element.classList.add("pop");
    if (element._hideTimer) clearTimeout(element._hideTimer);
    const duration = Math.min(7000, 2200 + text.length * 42);
    element._hideTimer = setTimeout(() => {
      element.classList.add("hidden");
    }, duration);
  }

  function say(text) {
    if (!text) return;
    if (currentView === "home" && heroBubble) {
      if (companionBubble) companionBubble.classList.add("hidden");
      showBubble(heroBubble, text);
    } else if (companionBubble) {
      if (heroBubble) heroBubble.classList.add("hidden");
      showBubble(companionBubble, text);
    }
  }

  function setStateClasses() {
    for (const element of [heroWrap, companion]) {
      if (!element) continue;
      element.classList.toggle("is-dancing", playing && !sleepy);
      element.classList.toggle("is-sleepy", sleepy && !playing);
    }
  }

  function wake(reason = "input") {
    lastInteraction = now();
    if (sleepy) {
      sleepy = false;
      setStateClasses();
      if (reason === "input") {
        // A soft greeting when the user pokes a sleeping character.
        const line = pick(["Ой, я не спала! Что делаем?", "Ммм? Ты здесь? Я слушаю."]);
        setTimeout(() => say(line), 60);
      }
    }
  }

  function setPlaying(value) {
    playing = !!value;
    if (playing) {
      wake("music");
    }
    setStateClasses();
  }

  function sleepCheck() {
    const sinceInteraction = now() - lastInteraction;
    if (!playing && !sleepy && sinceInteraction > SLEEP_AFTER_MS) {
      sleepy = true;
      setStateClasses();
      return;
    }
    if (sleepy && !playing && now() - lastIdleLine > IDLE_TALK_EVERY_MS) {
      lastIdleLine = now();
      say(pick(LINES.sleepy));
    }
  }

  function react(type, payload = {}) {
    wake("app");
    if (!booted) return;
    const cooldown = COOLDOWN[type] ?? 0;
    if (cooldown && now() - (lastReacted[type] || 0) < cooldown) return;
    lastReacted[type] = now();

    let pool = LINES[type];
    if (type === "quality") pool = LINES.quality[payload.quality] || LINES.quality.hq;
    if (type === "boot") pool = payload.loggedIn ? LINES.boot : LINES.bootGuest;
    if (!pool) return;

    let line = pick(pool);
    if (payload.title) {
      const title = String(payload.title);
      line = line.replace("{title}", title.length > 26 ? `${title.slice(0, 25)}…` : title);
    }
    say(line);
  }

  function createCompanion() {
    companion = document.createElement("button");
    companion.type = "button";
    companion.className = "mascot-companion hidden";
    companion.setAttribute("aria-label", "Мол4ик — талисман приложения");
    companion.title = "Мол4ик";

    const image = document.createElement("img");
    image.src = "mascot-avatar.jpg";
    image.alt = "";
    image.draggable = false;
    companion.appendChild(image);

    companionBubble = document.createElement("span");
    companionBubble.className = "companion-bubble hidden";
    companionBubble.setAttribute("role", "status");
    companion.appendChild(companionBubble);

    companion.addEventListener("click", (event) => {
      event.stopPropagation();
      wake("input");
      react("poke");
      spawnCompanionHearts();
    });

    document.body.appendChild(companion);
  }

  function spawnCompanionHearts() {
    if (!companion) return;
    const symbols = ["♥", "✦", "♪", "♡", "✧"];
    for (let i = 0; i < 5; i += 1) {
      const heart = document.createElement("span");
      heart.className = "heart-pop";
      heart.textContent = symbols[Math.floor(Math.random() * symbols.length)];
      heart.style.position = "fixed";
      heart.style.zIndex = "34";
      heart.style.left = `${companion.getBoundingClientRect().left + 20 + (Math.random() - 0.5) * 34}px`;
      heart.style.top = `${companion.getBoundingClientRect().top + 6}px`;
      heart.style.fontSize = `${12 + Math.random() * 12}px`;
      heart.style.pointerEvents = "none";
      document.body.appendChild(heart);
      setTimeout(() => heart.remove(), 1300);
    }
  }

  function setView(name) {
    currentView = name;
    if (heroBubble) heroBubble.classList.add("hidden");
    if (companionBubble) companionBubble.classList.add("hidden");
    if (companion) companion.classList.toggle("hidden", name === "home");
  }

  function init() {
    heroWrap = document.getElementById("mascot-wrap");
    heroBubble = document.getElementById("hero-bubble");
    stage = document.getElementById("mascot");

    if (stage) {
      stage.addEventListener("click", (event) => {
        event.stopPropagation();
        wake("input");
        react("poke");
      });
    }

    createCompanion();

    document.addEventListener("pointerdown", () => wake("input"), { passive: true });
    document.addEventListener("keydown", () => wake("input"));

    setInterval(sleepCheck, 10000);
    setStateClasses();
    booted = true;
  }

  window.Mol4ikMascot = {
    init,
    react,
    say,
    setPlaying,
    setView,
    wake,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
