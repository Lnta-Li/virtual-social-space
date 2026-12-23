/* Global UI sound effects, synthesized with WebAudio — no audio
   files to load, so every sound is instant and works offline.
   The palette matches the scrapbook style: paper ticks and swishes
   (filtered noise), marimba notes (sine + quiet harmonic, fast
   decay) and soft bubbles (sine glides), all on a C-major
   pentatonic scale so overlapping sounds never clash. Volumes are
   deliberately restrained; the settings page offers a toggle and
   three volume levels, persisted per device in localStorage
   (sound is a per-device preference — collaborators each keep
   their own, unlike the owner's server-side settings).

   Browsers refuse audio before the first user gesture, so the
   context is created/resumed inside pointerdown/keydown handlers
   and any sound requested while the context is still suspended
   (e.g. a message arriving before the user has ever tapped) is
   dropped rather than queued — nothing blasts out later. */

export type SoundName =
  | "click" | "nav" | "back" | "pop" | "close"
  | "toggleOn" | "toggleOff" | "select" | "slider" | "zoom"
  | "swipe" | "dislike" | "apply" | "accepted" | "rejected"
  | "like" | "unlike" | "comment" | "send" | "imageSend"
  | "notify" | "receive" | "moment" | "reply"
  | "voiceStart" | "voiceStop" | "voiceCancel"
  | "sparkle" | "success" | "error" | "createDone" | "exportDone"
  | "delete" | "save" | "copy" | "download" | "refresh";

export type SoundVolume = 0 | 1 | 2; // 轻柔 / 正常 / 响亮

export interface SoundPrefs {
  enabled: boolean;
  volume: SoundVolume;
}

const STORAGE_KEY = "virtual-social-space:sound-prefs:v1";
const VOLUME_GAIN: Record<SoundVolume, number> = { 0: 0.3, 1: 0.55, 2: 0.9 };

function loadPrefs(): SoundPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SoundPrefs>;
      return {
        enabled: parsed.enabled !== false,
        volume: parsed.volume === 0 || parsed.volume === 2 ? parsed.volume : 1,
      };
    }
  } catch { /* storage blocked: defaults still work for the session */ }
  return { enabled: true, volume: 1 };
}

let prefs: SoundPrefs = loadPrefs();

export function getSoundPrefs(): SoundPrefs {
  return { ...prefs };
}

export function setSoundPrefs(patch: Partial<SoundPrefs>): SoundPrefs {
  prefs = { ...prefs, ...patch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch { /* session-only prefs */ }
  if (master && audioCtx) {
    master.gain.setTargetAtTime(
      VOLUME_GAIN[prefs.volume], audioCtx.currentTime, 0.02);
  }
  return { ...prefs };
}

/* ---------------- audio graph ---------------- */

let audioCtx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;

function ensureContext(): AudioContext | null {
  if (audioCtx) return audioCtx;
  const Ctor = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  audioCtx = new Ctor();
  master = audioCtx.createGain();
  master.gain.value = VOLUME_GAIN[prefs.volume];
  // Gentle compression keeps stacked sounds from spiking.
  const comp = audioCtx.createDynamicsCompressor();
  comp.threshold.value = -24;
  comp.knee.value = 18;
  comp.ratio.value = 6;
  comp.attack.value = 0.003;
  comp.release.value = 0.18;
  master.connect(comp);
  comp.connect(audioCtx.destination);
  // One shared white-noise buffer for every paper sound.
  const len = audioCtx.sampleRate;
  noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return audioCtx;
}

/** Create/resume the context inside a user gesture. Safe to call
    on every pointerdown/keydown; a no-op once running. */
export function unlockAudio(): void {
  const ctx = ensureContext();
  if (!ctx || ctx.state === "running") return;
  void ctx.resume().catch(() => undefined);
}

/* ---------------- synthesis primitives ---------------- */

interface Voice {
  tone: (freq: number, delay: number, dur: number, gain: number,
    type?: OscillatorType, glideTo?: number) => void;
  marimba: (freq: number, delay: number, gain?: number, dur?: number) => void;
  bubble: (from: number, to: number, delay: number, dur: number, gain: number) => void;
  noise: (delay: number, dur: number, gain: number,
    filterType: BiquadFilterType, freqFrom: number, freqTo?: number, q?: number) => void;
  paper: (delay: number, gain: number, dur?: number) => void;
  thump: (delay: number, gain: number) => void;
}

function makeVoice(ctx: AudioContext, pitch: number): Voice {
  const out = master as GainNode;
  const tone: Voice["tone"] = (freq, delay, dur, gain, type = "sine", glideTo) => {
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq * pitch, t0);
    if (glideTo) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(30, glideTo * pitch), t0 + dur);
    }
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(out);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  };
  const marimba: Voice["marimba"] = (freq, delay, gain = 0.16, dur = 0.3) => {
    tone(freq, delay, dur, gain, "sine");
    // The woody knock: a quiet 4th harmonic that dies fast.
    tone(freq * 4.02, delay, Math.min(0.09, dur), gain * 0.22, "sine");
    tone(freq * 2, delay, dur * 0.5, gain * 0.12, "triangle");
  };
  const bubble: Voice["bubble"] = (from, to, delay, dur, gain) => {
    tone(from, delay, dur, gain, "sine", to);
  };
  const noise: Voice["noise"] = (delay, dur, gain, filterType, freqFrom, freqTo, q = 0.9) => {
    if (!noiseBuffer) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freqFrom, t0);
    if (freqTo) {
      filter.frequency.exponentialRampToValueAtTime(freqTo, t0 + dur);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.02, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(out);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + dur + 0.05);
  };
  const paper: Voice["paper"] = (delay, gain, dur = 0.16) => {
    noise(delay, dur, gain, "bandpass", 700, 2400, 0.7);
  };
  const thump: Voice["thump"] = (delay, gain) => {
    tone(160, delay, 0.14, gain, "sine", 72);
    noise(delay, 0.07, gain * 0.5, "lowpass", 420);
  };
  return { tone, marimba, bubble, noise, paper, thump };
}

/* Pentatonic palette (Hz). */
const N = {
  F4: 349.23, G4: 392, A4: 440, C5: 523.25, D5: 587.33,
  E5: 659.25, G5: 783.99, A5: 880, C6: 1046.5, D6: 1174.66,
  E6: 1318.51, G6: 1567.98,
};

const RECIPES: Record<SoundName, (v: Voice) => void> = {
  // Paper tick: the everyday button press.
  click: (v) => {
    v.noise(0, 0.035, 0.1, "bandpass", 1900, 1200, 1.1);
    v.tone(720, 0, 0.055, 0.055, "triangle", 500);
  },
  // Page turn to another tab.
  nav: (v) => {
    v.paper(0, 0.07, 0.14);
    v.marimba(N.E5, 0, 0.11, 0.2);
    v.marimba(N.A5, 0.065, 0.11, 0.24);
  },
  back: (v) => {
    v.paper(0, 0.06, 0.13);
    v.marimba(N.A5, 0, 0.1, 0.18);
    v.marimba(N.E5, 0.06, 0.1, 0.22);
  },
  // Dialog / photo opening: a soft bubble rising.
  pop: (v) => {
    v.bubble(520, 940, 0, 0.13, 0.13);
    v.noise(0, 0.04, 0.045, "bandpass", 2400, 1600, 1);
  },
  close: (v) => {
    v.bubble(820, 460, 0, 0.11, 0.1);
  },
  toggleOn: (v) => {
    v.marimba(N.G5, 0, 0.12, 0.18);
    v.marimba(N.C6, 0.055, 0.12, 0.26);
  },
  toggleOff: (v) => {
    v.marimba(N.E5, 0, 0.11, 0.16);
    v.marimba(N.C5, 0.055, 0.11, 0.22);
  },
  select: (v) => {
    v.marimba(N.A5, 0, 0.1, 0.14);
    v.noise(0, 0.03, 0.05, "bandpass", 2100, 1500, 1.1);
  },
  // Slider ticks; pitch follows the value (see installGlobalSounds).
  slider: (v) => {
    v.tone(1250, 0, 0.035, 0.045, "sine");
  },
  zoom: (v) => {
    v.bubble(700, 1150, 0, 0.09, 0.08);
  },
  // Card flip: a paper swish.
  swipe: (v) => {
    v.noise(0, 0.19, 0.11, "bandpass", 550, 2100, 0.65);
  },
  dislike: (v) => {
    v.noise(0, 0.17, 0.09, "bandpass", 1500, 480, 0.7);
    v.marimba(N.G4, 0.02, 0.09, 0.2);
    v.marimba(N.F4, 0.1, 0.08, 0.24);
  },
  // Sending a friend application: stamp thump + hopeful arpeggio.
  apply: (v) => {
    v.thump(0, 0.1);
    v.marimba(N.C5, 0.01, 0.12, 0.24);
    v.marimba(N.E5, 0.08, 0.12, 0.24);
    v.marimba(N.G5, 0.15, 0.13, 0.32);
  },
  accepted: (v) => {
    v.marimba(N.C5, 0, 0.13, 0.26);
    v.marimba(N.E5, 0.09, 0.13, 0.26);
    v.marimba(N.G5, 0.18, 0.14, 0.3);
    v.marimba(N.C6, 0.27, 0.15, 0.42);
    v.tone(N.G6, 0.36, 0.3, 0.045, "sine");
  },
  // A gentle let-down, never a buzzer.
  rejected: (v) => {
    v.marimba(N.A4, 0, 0.11, 0.3);
    v.marimba(N.F4, 0.16, 0.1, 0.42);
  },
  // Heart popping.
  like: (v) => {
    v.bubble(640, 1320, 0, 0.12, 0.15);
    v.marimba(N.E6, 0.05, 0.07, 0.22);
    v.noise(0, 0.03, 0.04, "bandpass", 2600, 1900, 1);
  },
  unlike: (v) => {
    v.bubble(880, 560, 0, 0.1, 0.09);
  },
  comment: (v) => {
    v.bubble(600, 1020, 0, 0.11, 0.12);
    v.marimba(N.G5, 0.05, 0.1, 0.2);
  },
  // Message leaving: a little whoosh upward.
  send: (v) => {
    v.bubble(680, 1210, 0, 0.15, 0.13);
    v.noise(0, 0.13, 0.05, "bandpass", 900, 2600, 0.7);
  },
  // Photo/video leaving: soft shutter clicks + whoosh.
  imageSend: (v) => {
    v.noise(0, 0.03, 0.1, "highpass", 2600);
    v.noise(0.055, 0.03, 0.08, "highpass", 2200);
    v.bubble(640, 1160, 0.07, 0.15, 0.12);
  },
  // New message while elsewhere: the two-note ding-dong.
  notify: (v) => {
    v.marimba(N.A5, 0, 0.16, 0.34);
    v.marimba(N.E6, 0.14, 0.16, 0.46);
  },
  // New bubble while scrolled up in the same chat: quieter, single.
  receive: (v) => {
    v.marimba(N.E6, 0, 0.09, 0.3);
    v.bubble(900, 1250, 0, 0.09, 0.05);
  },
  // A friend posted a moment.
  moment: (v) => {
    v.marimba(N.G5, 0, 0.12, 0.3);
    v.marimba(N.C6, 0.12, 0.12, 0.4);
  },
  // A comment reply arrived.
  reply: (v) => {
    v.marimba(N.D6, 0, 0.12, 0.3);
    v.marimba(N.A5, 0.12, 0.11, 0.38);
  },
  voiceStart: (v) => {
    v.tone(N.A5, 0, 0.09, 0.1, "sine");
    v.tone(N.D6, 0.09, 0.11, 0.1, "sine");
  },
  voiceStop: (v) => {
    v.tone(N.D6, 0, 0.08, 0.09, "sine");
    v.tone(N.A5, 0.08, 0.1, 0.09, "sine");
    v.bubble(700, 1150, 0.14, 0.13, 0.09);
  },
  voiceCancel: (v) => {
    v.tone(N.A4, 0, 0.1, 0.08, "sine", 330);
  },
  // AI assist starting: a tiny sparkle.
  sparkle: (v) => {
    v.tone(N.E6, 0, 0.16, 0.06, "sine");
    v.tone(N.G6, 0.07, 0.2, 0.055, "sine");
    v.tone(N.C6, 0.14, 0.24, 0.05, "sine");
  },
  success: (v) => {
    v.marimba(N.C5, 0, 0.12, 0.24);
    v.marimba(N.E5, 0.08, 0.12, 0.24);
    v.marimba(N.G5, 0.16, 0.13, 0.36);
  },
  // Soft low thud for errors — noticeable, not alarming.
  error: (v) => {
    v.tone(233, 0, 0.16, 0.11, "triangle", 185);
    v.noise(0, 0.06, 0.05, "lowpass", 500);
  },
  createDone: (v) => {
    v.marimba(N.C5, 0, 0.13, 0.28);
    v.marimba(N.E5, 0.1, 0.13, 0.28);
    v.marimba(N.G5, 0.2, 0.14, 0.32);
    v.marimba(N.C6, 0.3, 0.15, 0.44);
    v.marimba(N.E6, 0.42, 0.12, 0.5);
    v.tone(N.G6, 0.52, 0.34, 0.04, "sine");
  },
  exportDone: (v) => {
    v.thump(0, 0.11);
    v.marimba(N.G5, 0.02, 0.12, 0.26);
    v.marimba(N.C6, 0.11, 0.13, 0.3);
    v.marimba(N.E6, 0.2, 0.12, 0.42);
  },
  // Paper crumpling away.
  delete: (v) => {
    v.noise(0, 0.09, 0.1, "bandpass", 900, 500, 0.8);
    v.noise(0.07, 0.11, 0.09, "bandpass", 1400, 600, 0.8);
    v.marimba(N.F4, 0.05, 0.08, 0.26);
  },
  save: (v) => {
    v.marimba(N.E5, 0, 0.11, 0.2);
    v.marimba(N.G5, 0.07, 0.12, 0.3);
  },
  copy: (v) => {
    v.noise(0, 0.03, 0.07, "bandpass", 2000, 1400, 1.1);
    v.marimba(N.A5, 0.03, 0.1, 0.18);
  },
  download: (v) => {
    v.bubble(1050, 640, 0, 0.13, 0.11);
    v.noise(0.1, 0.035, 0.06, "bandpass", 1600, 1100, 1);
  },
  refresh: (v) => {
    v.noise(0, 0.14, 0.07, "bandpass", 700, 1900, 0.7);
    v.marimba(N.D5, 0.02, 0.09, 0.18);
  },
};

/* Same-sound debounce: a burst of identical events (double-fired
   handlers, several bubbles landing at once, a watcher plus an
   explicit call) collapses into one sound. */
const MIN_INTERVAL_MS: Partial<Record<SoundName, number>> = {
  click: 50, nav: 160, back: 160, pop: 180, close: 180,
  toggleOn: 120, toggleOff: 120, select: 90, slider: 90, zoom: 90,
  swipe: 220, dislike: 250, apply: 400, accepted: 1200, rejected: 1200,
  like: 160, unlike: 160, comment: 200, send: 140, imageSend: 250,
  notify: 1400, receive: 900, moment: 1600, reply: 1400,
  voiceStart: 400, voiceStop: 400, voiceCancel: 400,
  sparkle: 500, success: 600, error: 650, createDone: 1500,
  exportDone: 1200, delete: 400, save: 300, copy: 300,
  download: 300, refresh: 300,
};
const lastPlayedAt = new Map<SoundName, number>();

export function playSound(
  name: SoundName,
  opts?: { pitch?: number; force?: boolean; fromGesture?: boolean },
): void {
  if (!prefs.enabled) return;
  const ctx = audioCtx;
  if (!ctx || !master) return;
  const now = performance.now();
  const minGap = MIN_INTERVAL_MS[name] ?? 100;
  if (!opts?.force
    && now - (lastPlayedAt.get(name) ?? -Infinity) < minGap) return;
  lastPlayedAt.set(name, now);
  const schedule = () => {
    try {
      RECIPES[name](makeVoice(ctx, opts?.pitch ?? 1));
    } catch { /* audio is decoration; never break the interaction */ }
  };
  if (ctx.state === "running") {
    schedule();
    return;
  }
  // Not unlocked yet (no gesture so far) or interrupted by the OS:
  // drop the sound instead of queueing it for a later blast. The
  // one exception is a sound requested by the very gesture that
  // unlocks audio (the first tap): resume is async, so play it as
  // soon as the context runs, if that is still immediate.
  if (opts?.fromGesture) {
    void ctx.resume().then(() => {
      if (ctx.state === "running" && prefs.enabled
        && performance.now() - now < 600) schedule();
    }).catch(() => undefined);
  }
}

/* ---------------- global delegated sounds ----------------
   One capture-phase listener classifies every button/link/switch
   press, so the whole app sounds alive without wiring hundreds of
   handlers. Specific moments (message sent, friend accepted, …)
   call playSound directly; where a button also has a keyboard
   path, the button carries data-sfx="none" and the action itself
   plays the sound exactly once. data-sfx="<name>" overrides the
   classification. */

const SOUND_NAMES = new Set<string>(Object.keys(RECIPES));

function classifyPress(el: HTMLElement): SoundName | null {
  const override = el.dataset.sfx;
  if (override === "none") return null;
  if (override && SOUND_NAMES.has(override)) return override as SoundName;
  if ((el as HTMLButtonElement).disabled
    || el.getAttribute("aria-disabled") === "true") return null;

  if (el.getAttribute("role") === "switch") {
    // Capture phase: aria-checked still holds the pre-click value.
    return el.getAttribute("aria-checked") === "true" ? "toggleOff" : "toggleOn";
  }
  const label = `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""}`
    .replace(/\s+/g, " ").trim().slice(0, 80);

  // Voice playback speaks for itself; don't talk over it.
  if (/播放.*语音|暂停语音|试听/.test(label)) return null;
  if (/按住说话|松开发送|松开取消/.test(label)) return null;

  if (el.closest('nav[aria-label="主导航"]')) {
    return /添加好友/.test(label) ? "pop" : "nav";
  }
  if (/取消点赞/.test(label)) return "unlike";
  if (/点赞/.test(label)) return "like";
  if (/不喜欢/.test(label)) return "dislike";
  if (/上一张|下一张/.test(label)) return "swipe";
  if (/发送评论/.test(label)) return "comment";
  if (/发送照片|发送视频/.test(label)) return "imageSend";
  if (/发送申请|申请加|加为好友|申请重新添加/.test(label)) return "apply";
  if (/发送消息/.test(label)) return "send";
  if (/查看翻译|收起翻译|转文字|收起文字/.test(label)) return "select";
  if (/^返回|先返回/.test(label)) return "back";
  if (/关闭|取消/.test(label)) return "close";
  if (/删除|清空|放弃|移除/.test(label)) return "delete";
  if (/保存图片|下载/.test(label)) return "download";
  if (/复制/.test(label)) return "copy";
  if (/保存/.test(label)) return "save";
  if (/重试|再试一次|重新打包|重新创造|重发/.test(label)) return "refresh";
  if (/放大|缩小/.test(label)) return "zoom";
  if (/帮我填写|让AI修改|按这个改|AI 生成|生成设定图|生成生活照/.test(label)) return "sparkle";
  if (/创造角色/.test(label)) return "apply";
  if (/查看.*大图|添加好友|创造好友|导出全部|打包/.test(label)) return "pop";
  if (/查看.*主页|查看.*档案|去聊天|发消息|和.+聊天|和.+的对话/.test(label)) return "nav";
  if (/展开/.test(label)) return "pop";
  if (/收起/.test(label)) return "close";
  if (/^评论|评论，有/.test(label)) return "pop";
  if (/有新消息|新动态|新回复/.test(label)) return "nav";
  return "click";
}

let installed = false;

/** Install the delegated listeners. Returns a cleanup function. */
export function installGlobalSounds(): () => void {
  if (installed) return () => undefined;
  installed = true;

  let pressAt: { x: number; y: number } | null = null;
  const onPointerDown = (e: PointerEvent) => {
    pressAt = { x: e.clientX, y: e.clientY };
    unlockAudio();
  };
  const onKeyDown = () => unlockAudio();
  const onClick = (e: MouseEvent) => {
    unlockAudio();
    // A drag that ends on a button (card swipe, drag-scroll rail)
    // still fires click; it was not a press, so stay silent — the
    // gesture's own sound (swipe) already played.
    if (e.detail > 0 && pressAt
      && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > 28) {
      pressAt = null;
      return;
    }
    pressAt = null;
    const target = e.target as HTMLElement | null;
    const el = target?.closest?.(
      'button, a[href], [role="button"], [role="switch"], summary',
    ) as HTMLElement | null;
    if (!el) return;
    const name = classifyPress(el);
    if (name) playSound(name, { fromGesture: true });
  };
  const onChange = (e: Event) => {
    const el = e.target as HTMLElement | null;
    if (!el || el.dataset.sfx === "none") return;
    if (el instanceof HTMLSelectElement) {
      unlockAudio();
      playSound("select", { fromGesture: true });
    } else if (el instanceof HTMLInputElement
      && (el.type === "checkbox" || el.type === "radio")) {
      unlockAudio();
      playSound(el.checked ? "toggleOn" : "toggleOff", { fromGesture: true });
    }
  };
  const onInput = (e: Event) => {
    const el = e.target as HTMLElement | null;
    if (!(el instanceof HTMLInputElement) || el.type !== "range") return;
    if (el.dataset.sfx === "none") return;
    unlockAudio();
    const min = Number(el.min) || 0;
    const max = Number(el.max) || 100;
    const ratio = max > min
      ? Math.max(0, Math.min(1, (Number(el.value) - min) / (max - min)))
      : 0.5;
    // Pitch climbs with the value, like a little xylophone gliss.
    playSound("slider", { pitch: 0.75 + ratio * 0.6, fromGesture: true });
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  // iOS unlocks most reliably on the up/click side of the gesture.
  document.addEventListener("pointerup", onKeyDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("change", onChange, true);
  document.addEventListener("input", onInput, true);
  return () => {
    installed = false;
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("pointerup", onKeyDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("change", onChange, true);
    document.removeEventListener("input", onInput, true);
  };
}
