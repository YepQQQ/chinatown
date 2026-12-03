const storagePrefix = "chinatown.audio.";
const preferences = { music: true, sfx: true };
const labels = { music: "音乐", sfx: "音效" };
const BGM_URL = "/assets/audio/bgm_chinatown.mp3";

let context;
let musicGain;
let sfxGain;
let bgmBuffer = null;
let bgmLoading = null;
let bgmSource = null;
let bgmLoopStart = 0;
let bgmLoopEnd = 0;
let musicDucked = false;
let duckTimer;
let currentVoiceAudio = null;

function detectGaplessBounds(buffer) {
  const sr = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const threshold = 0.0025;
  const maxTrim = Math.min(Math.floor(sr * 0.08), Math.floor(ch0.length * 0.02));
  let start = 0;
  while (start < maxTrim && Math.abs(ch0[start]) < threshold && Math.abs(ch1[start]) < threshold) {
    start += 1;
  }
  let end = ch0.length - 1;
  const minEnd = ch0.length - maxTrim;
  while (end > minEnd && Math.abs(ch0[end]) < threshold && Math.abs(ch1[end]) < threshold) {
    end -= 1;
  }
  return {
    loopStart: start / sr,
    loopEnd: Math.max((start + sr) / sr, (end + 1) / sr),
  };
}

async function ensureBgmBuffer() {
  if (bgmBuffer) return bgmBuffer;
  if (!context) return null;
  if (!bgmLoading) {
    bgmLoading = fetch(BGM_URL)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((arr) => (arr && context ? context.decodeAudioData(arr) : null))
      .then((decoded) => {
        if (decoded) {
          bgmBuffer = decoded;
          const bounds = detectGaplessBounds(decoded);
          bgmLoopStart = bounds.loopStart;
          bgmLoopEnd = bounds.loopEnd;
        }
        return bgmBuffer;
      })
      .catch(() => null)
      .finally(() => { bgmLoading = null; });
  }
  return bgmLoading;
}

function targetMusicGain() {
  if (!preferences.music || document.hidden) return 0;
  return musicDucked ? 0.13 : 0.42;
}

function stopBgmSource() {
  if (!bgmSource) return;
  try { bgmSource.stop(); } catch {}
  try { bgmSource.disconnect(); } catch {}
  bgmSource = null;
}

function startBgmSource() {
  if (!context || !bgmBuffer || !musicGain || bgmSource || context.state !== "running") return;
  const src = context.createBufferSource();
  src.buffer = bgmBuffer;
  src.loop = true;
  src.loopStart = bgmLoopStart;
  src.loopEnd = bgmLoopEnd || bgmBuffer.duration;
  src.connect(musicGain);
  src.start(0, bgmLoopStart);
  bgmSource = src;
}

function updateMusic() {
  if (!context || !musicGain) return;
  const audible = preferences.music && !document.hidden;
  musicGain.gain.setTargetAtTime(targetMusicGain(), context.currentTime, audible ? 0.25 : 0.12);
  if (audible) {
    if (bgmBuffer) {
      startBgmSource();
    } else {
      ensureBgmBuffer().then(() => {
        if (preferences.music && !document.hidden && context?.state === "running") {
          startBgmSource();
          musicGain.gain.setTargetAtTime(targetMusicGain(), context.currentTime, 0.28);
        }
      });
    }
  } else {
    stopBgmSource();
  }
}

function duckMusic(active, durationMs = 2600) {
  clearTimeout(duckTimer);
  musicDucked = active;
  if (context && musicGain) {
    musicGain.gain.setTargetAtTime(targetMusicGain(), context.currentTime, active ? 0.06 : 0.24);
  }
  if (active) {
    duckTimer = setTimeout(() => duckMusic(false), durationMs);
  }
}

async function unlockAudio() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return null;
  try {
    if (!context) {
      context = new AudioContext();
      musicGain = context.createGain();
      musicGain.gain.value = 0;
      musicGain.connect(context.destination);

      sfxGain = context.createGain();
      sfxGain.gain.value = 0.92;
      sfxGain.connect(context.destination);
    }
    if (context.state !== "running") await context.resume();
    updateMusic();
    return context;
  } catch {
    return null;
  }
}

function detectButtonSfx(button) {
  if (!button || button.dataset.sfx === "none") return null;
  if (button.dataset.sfx) return button.dataset.sfx;
  if (button.matches(".deed-chip, .rail-chip, .shop-card, [data-reaction]")) return null;
  if (button.matches("[data-close-modal], #closeInfoButton, #closeTradeButton, #closeDockDrawerButton, #backTitleButton, #waitingBackButton, #backHomeButton, .menu-leave")) {
    return "uiBack";
  }
  if (button.matches(".btn-coral, .btn-mint, .btn-gold, .btn-sky, .title-action, #startGameButton, #enterGameButton")) {
    return "uiConfirm";
  }
  return "uiTap";
}

export function initAudio() {
  const controls = [...document.querySelectorAll("[data-audio]")];
  for (const kind of Object.keys(preferences)) {
    try { preferences[kind] = localStorage.getItem(storagePrefix + kind) !== "off"; } catch {}
  }
  const renderControls = () => {
    for (const button of controls) {
      const kind = button.dataset.audio;
      const label = `${labels[kind]}${preferences[kind] ? "开" : "关"}`;
      button.setAttribute("aria-pressed", String(preferences[kind]));
      if (button.dataset.audioIcon !== undefined) {
        button.setAttribute("aria-label", label);
        button.title = label;
      } else {
        button.textContent = label;
      }
    }
  };
  renderControls();
  document.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    const kind = button.dataset.audio;
    if (kind) {
      preferences[kind] = !preferences[kind];
      try { localStorage.setItem(storagePrefix + kind, preferences[kind] ? "on" : "off"); } catch {}
      renderControls();
      if (kind === "sfx" && !preferences.sfx) stopVoiceLine();
    }
    const sfxKind = kind ? "uiTap" : detectButtonSfx(button);
    unlockAudio().then(() => {
      if (sfxKind && preferences.sfx) playSfx(sfxKind);
    });
  }, { capture: true });
  document.addEventListener("visibilitychange", updateMusic);
}

const hapticPatterns = {
  deed: 8, undo: 8, place: 12, complete: [16, 36, 22],
  trade: [12, 24, 14], coinCascade: [10, 22, 10, 22, 16],
};

export function triggerHaptic(kind) {
  const device = globalThis.navigator;
  const pattern = hapticPatterns[kind];
  if (!preferences.sfx || !pattern || typeof device?.vibrate !== "function") return;
  try { device.vibrate(pattern); } catch {}
}

export function stopVoiceLine() {
  if (currentVoiceAudio) {
    try {
      currentVoiceAudio.pause();
      currentVoiceAudio.currentTime = 0;
    } catch {}
    currentVoiceAudio = null;
  }
  duckMusic(false);
}

export function playVoiceLine(avatarId, clipKey) {
  if (!preferences.sfx || document.hidden || !clipKey) return;
  const safeAvatar = /^a[1-8]$/.test(String(avatarId || "")) ? String(avatarId) : "a1";
  const safeKey = String(clipKey).replace(/[^a-z0-9_-]/gi, "");
  if (!safeKey) return;

  stopVoiceLine();
  const audio = new Audio(`/assets/audio/voices/${safeAvatar}/${safeKey}.mp3`);
  audio.preload = "auto";
  audio.volume = 0.96;
  currentVoiceAudio = audio;
  duckMusic(true, 5000);

  const cleanup = () => {
    if (currentVoiceAudio === audio) {
      currentVoiceAudio = null;
      duckMusic(false);
    }
  };
  audio.addEventListener("ended", cleanup, { once: true });
  audio.addEventListener("error", cleanup, { once: true });
  audio.play().catch(cleanup);
}

export function playSfx(mode = "clack") {
  try {
    if (!preferences.sfx || document.hidden || context?.state !== "running") return;
    const audioCtx = context;
    const dest = sfxGain || audioCtx.destination;
    const now = audioCtx.currentTime;
    const tone = (freq, off, dur, vol, type = "triangle", endFreq = freq * 1.02) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, now + off);
      o.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + off + dur);
      g.gain.setValueAtTime(0.0001, now + off);
      g.gain.linearRampToValueAtTime(vol, now + off + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + off + dur);
      o.connect(g).connect(dest);
      o.start(now + off);
      o.stop(now + off + dur + 0.02);
    };
    if (mode === "uiTap") {
      tone(540, 0, 0.048, 0.07, "triangle", 760);
      tone(1080, 0.006, 0.032, 0.026, "sine", 1180);
    } else if (mode === "uiConfirm") {
      tone(523.25, 0, 0.075, 0.085, "triangle", 587.33);
      tone(783.99, 0.042, 0.11, 0.075, "sine", 830);
    } else if (mode === "uiBack") {
      tone(480, 0, 0.065, 0.065, "triangle", 320);
      tone(320, 0.03, 0.06, 0.04, "sine", 250);
    } else if (mode === "tradeOffer") {
      tone(880, 0, 0.14, 0.075, "sine", 885);
      tone(1174.66, 0.085, 0.22, 0.08, "sine", 1180);
      tone(1760, 0.085, 0.09, 0.028, "sine", 1765);
    } else if (mode === "tradeDecline") {
      tone(330, 0, 0.09, 0.06, "triangle", 260);
      tone(220, 0.07, 0.12, 0.05, "triangle", 190);
    } else if (mode === "clack") {
      tone(440, 0, 0.055, 0.07, "triangle", 640);
      tone(740, 0.015, 0.075, 0.045, "sine", 780);
    } else if (mode === "deed") {
      tone(430, 0, 0.075, 0.08, "triangle", 560);
      tone(1120, 0, 0.038, 0.032, "sine", 1200);
    } else if (mode === "trade" || mode === "abacus") {
      [620, 845, 1046.5].forEach((frequency, index) => {
        tone(frequency, index * 0.068, 0.085, 0.07, "triangle", frequency * 1.03);
        tone(frequency * 2.2, index * 0.068, 0.038, 0.025, "sine");
      });
    } else if (mode === "coinCascade") {
      [783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98].forEach((frequency, index) => {
        tone(frequency, index * 0.064, 0.24, 0.055, "sine");
        tone(frequency * 2.71, index * 0.064, 0.09, 0.026, "sine");
      });
    } else if (mode === "undo") {
      tone(520, 0, 0.11, 0.065, "triangle", 350);
      tone(350, 0.04, 0.12, 0.045, "sine", 280);
    } else if (mode === "place") {
      tone(320, 0, 0.065, 0.085, "triangle", 390);
      tone(587.33, 0.022, 0.16, 0.075, "sine");
      tone(783.99, 0.065, 0.19, 0.065, "sine");
    } else if (mode === "upgrade") {
      tone(440, 0, 0.12, 0.075, "triangle");
      tone(587.33, 0.058, 0.16, 0.08, "sine");
      tone(880, 0.115, 0.26, 0.085, "sine");
    } else if (mode === "complete") {
      tone(523.25, 0, 0.16, 0.08, "triangle");
      tone(659.25, 0.06, 0.18, 0.08, "sine");
      tone(783.99, 0.12, 0.22, 0.085, "sine");
      tone(1046.5, 0.18, 0.36, 0.095, "sine");
    } else if (mode === "victory") {
      [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) => tone(f, i * 0.1, 0.44, 0.075));
      [523.25, 659.25, 783.99].forEach((f) => tone(f, 0.48, 0.6, 0.042, "sine"));
    } else if (mode === "income") {
      [587.33, 659.25, 783.99, 987.77, 1174.66].forEach((f, i) => tone(f, i * 0.055, 0.22, 0.06, "sine"));
    } else if (mode === "error") {
      tone(220, 0, 0.09, 0.065, "triangle", 170);
      tone(165, 0.065, 0.11, 0.055, "triangle", 130);
    }
  } catch {}
}
