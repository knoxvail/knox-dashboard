"use client";

// Sound for the board: brown noise under the work, and a soft click under the
// keys. Both are switches on the deck, and each device keeps them as they
// were left.
//
// The brown noise is a recording that ships inside the desktop app only. It
// is not ours to publish, so it is in neither the repo nor the site. The app
// hands it to the page before any of the page's own scripts run, as
// window.__dashboardSound.brownNoise (a data: URL). A browser has no such
// thing, so there the Noise key does not show.
//
// The click comes the same way: the app hands over a recorded key click
// (window.__dashboardSound.click, a short WAV), decoded as the deck mounts
// so the first press already has it. A browser has no recording, so there the
// click is made here from a few milliseconds of shaped noise: a sharp strike
// as the key goes down, a softer one as it bottoms out.

import { useEffect, useRef, useState } from "react";

type SoundWindow = Window & {
  // loopStart and loopEnd (seconds) mark the part of the noise file that loops
  __dashboardSound?: { brownNoise?: string; loopStart?: number; loopEnd?: number; click?: string };
  webkitAudioContext?: typeof AudioContext;
};

const NOISE_KEY = "knox_noise";   // "1" while the noise is on
const CLICKS_KEY = "knox_clicks"; // "0" once the clicks are turned off

const NOISE_FADE_IN = 1.6;  // seconds
const NOISE_FADE_OUT = 0.7;
const CLICK_LEVEL = 0.17;
// The recorded click is longer and fuller than the made one. At this level
// the two are equally loud (same K-weighted energy, the measure LUFS uses).
// Change one and the other by the same ratio to keep them matched.
const RECORDED_CLICK_LEVEL = 0.15;
// what counts as a key: things that act when pressed, not text fields
const KEYS = 'button, a[href], [role="button"], [role="tab"], [role="switch"], [role="menuitem"], summary, input[type="checkbox"], input[type="radio"]';

// ---- One audio context for the page --------------------------------------------
// Browsers start it suspended until the person presses something, so it is
// made, or woken, from inside a press.

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext || (window as SoundWindow).webkitAudioContext;
  if (!AC) return null;
  try { ctx = new AC({ latencyHint: "interactive" }); } catch { ctx = null; }
  return ctx;
}
function wake(c: AudioContext) {
  if (c.state === "suspended") c.resume().catch(() => {});
}

// ---- The click -----------------------------------------------------------------

let clicksOn = true;
let clickBuffer: AudioBuffer | null = null;
let recordedClick: AudioBuffer | null = null;
let recordedClickLoading = false;
let lastClick = 0;

// Decodes the app's recorded click ahead of the first press. An offline
// context decodes without a press and without waking the page's audio; the
// buffer it gives plays in any context.
function loadRecordedClick() {
  if (recordedClick || recordedClickLoading || typeof window === "undefined") return;
  const url = (window as SoundWindow).__dashboardSound?.click;
  if (!url || typeof OfflineAudioContext === "undefined") return;
  recordedClickLoading = true;
  fetch(url)
    .then((r) => r.arrayBuffer())
    .then((bytes) => new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes))
    .then(
      (buffer) => { recordedClick = buffer; },
      () => { recordedClickLoading = false; },
    );
}

function makeClick(c: BaseAudioContext): AudioBuffer {
  const rate = c.sampleRate;
  const length = Math.round(rate * 0.03);
  const buffer = c.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  // a fixed seed, so every press sounds like the same key
  let seed = 22222;
  const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const down = Math.exp(-t / 0.0022);
    const bottom = t > 0.007 ? 0.45 * Math.exp(-(t - 0.007) / 0.003) : 0;
    data[i] = noise() * (down + bottom);
  }
  return buffer;
}

// Plays the key click if clicks are on. Safe to call from any handler.
export function keyClick() {
  if (!clicksOn || typeof document === "undefined" || document.hidden) return;
  const c = audio();
  if (!c) return;
  wake(c);
  const now = c.currentTime;
  if (now - lastClick < 0.025) return;
  lastClick = now;
  const source = c.createBufferSource();
  const level = c.createGain();
  if (recordedClick) {
    source.buffer = recordedClick;
    level.gain.value = RECORDED_CLICK_LEVEL;
    source.connect(level);
  } else {
    clickBuffer ??= makeClick(c);
    source.buffer = clickBuffer;
    const tone = c.createBiquadFilter();
    tone.type = "bandpass";
    tone.frequency.value = 2600;
    tone.Q.value = 0.7;
    level.gain.value = CLICK_LEVEL;
    source.connect(tone);
    tone.connect(level);
  }
  level.connect(c.destination);
  source.start(now);
}

// ---- The brown noise -----------------------------------------------------------

let noiseBuffer: Promise<AudioBuffer | null> | null = null;
let noiseSource: AudioBufferSourceNode | null = null;
let noiseLevel: GainNode | null = null;
// false as soon as the key goes off, so a track still decoding does not start late
let noiseWanted = false;

function trackUrl(): string {
  if (typeof window === "undefined") return "";
  return (window as SoundWindow).__dashboardSound?.brownNoise || "";
}

function loadNoise(c: AudioContext): Promise<AudioBuffer | null> {
  noiseBuffer ??= fetch(trackUrl())
    .then((r) => r.arrayBuffer())
    .then((bytes) => c.decodeAudioData(bytes))
    .catch(() => { noiseBuffer = null; return null; });
  return noiseBuffer;
}

async function startNoise(): Promise<boolean> {
  noiseWanted = true;
  const c = audio();
  if (!c || !trackUrl()) return false;
  wake(c);
  const buffer = await loadNoise(c);
  if (!buffer || !noiseWanted) return false;
  if (noiseSource) return true;
  // The file is cut to loop with no seam. The app may mark a part of it to
  // loop (it pads the ends so the encoder never cuts off the sound there).
  const info = (window as SoundWindow).__dashboardSound || {};
  const marked = typeof info.loopStart === "number" && typeof info.loopEnd === "number"
    && info.loopStart >= 0 && info.loopEnd > info.loopStart && info.loopEnd <= buffer.duration;
  const from = marked ? info.loopStart! : 0;
  const to = marked ? info.loopEnd! : buffer.duration;
  const source = c.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  if (marked) { source.loopStart = from; source.loopEnd = to; }
  const level = c.createGain();
  const now = c.currentTime;
  level.gain.setValueAtTime(0, now);
  level.gain.linearRampToValueAtTime(1, now + NOISE_FADE_IN);
  source.connect(level);
  level.connect(c.destination);
  // start somewhere inside the loop, so it does not open the same way each time
  source.start(now, from + Math.random() * (to - from));
  noiseSource = source;
  noiseLevel = level;
  return true;
}

function stopNoise() {
  noiseWanted = false;
  const c = ctx;
  const source = noiseSource;
  const level = noiseLevel;
  noiseSource = null;
  noiseLevel = null;
  if (!c || !source || !level) return;
  const now = c.currentTime;
  level.gain.cancelScheduledValues(now);
  level.gain.setValueAtTime(level.gain.value, now);
  level.gain.linearRampToValueAtTime(0, now + NOISE_FADE_OUT);
  source.stop(now + NOISE_FADE_OUT + 0.05);
}

// ---- The deck keys ---------------------------------------------------------------

export function SoundKeys() {
  const [hasTrack, setHasTrack] = useState(false);
  const [noise, setNoise] = useState(false);
  const [clicks, setClicks] = useState(true);
  const noiseRef = useRef(false);

  // read the device's settings once, on the client, and get the app's
  // recorded click ready
  useEffect(() => {
    loadRecordedClick();
    setHasTrack(!!trackUrl());
    try {
      setClicks(localStorage.getItem(CLICKS_KEY) !== "0");
      setNoise(!!trackUrl() && localStorage.getItem(NOISE_KEY) === "1");
    } catch {}
  }, []);

  // the click under every key while clicks are on
  useEffect(() => {
    clicksOn = clicks;
    if (!clicks) return;
    const onPress = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const key = (e.target as Element | null)?.closest?.(KEYS) as HTMLElement | null;
      if (!key || key.matches(":disabled") || key.getAttribute("aria-disabled") === "true") return;
      keyClick();
    };
    window.addEventListener("pointerdown", onPress, true);
    return () => window.removeEventListener("pointerdown", onPress, true);
  }, [clicks]);

  // The noise follows its key. Left on from last time, it waits for the first
  // press anywhere on the page, since sound cannot start before one.
  useEffect(() => {
    noiseRef.current = noise;
    if (!noise) { stopNoise(); return; }
    let waiting = false;
    const onFirstPress = () => {
      window.removeEventListener("pointerdown", onFirstPress, true);
      window.removeEventListener("keydown", onFirstPress, true);
      if (noiseRef.current) startNoise();
    };
    if (ctx && ctx.state === "running") startNoise();
    else {
      waiting = true;
      window.addEventListener("pointerdown", onFirstPress, true);
      window.addEventListener("keydown", onFirstPress, true);
    }
    return () => {
      if (waiting) {
        window.removeEventListener("pointerdown", onFirstPress, true);
        window.removeEventListener("keydown", onFirstPress, true);
      }
    };
  }, [noise]);

  // nothing keeps playing once the deck is gone
  useEffect(() => () => stopNoise(), []);

  const toggleNoise = () => {
    const next = !noise;
    try { localStorage.setItem(NOISE_KEY, next ? "1" : "0"); } catch {}
    // started here too, inside the press, so the browser lets it begin
    if (next) startNoise();
    setNoise(next);
  };

  const toggleClicks = () => {
    const next = !clicks;
    try { localStorage.setItem(CLICKS_KEY, next ? "1" : "0"); } catch {}
    setClicks(next);
  };

  return (
    <>
      {hasTrack && (
        <button type="button" className="btn" aria-pressed={noise} onClick={toggleNoise} title={noise ? "Turn the brown noise off" : "Turn the brown noise on"}>
          Noise
        </button>
      )}
      <button type="button" className="btn" aria-pressed={clicks} onClick={toggleClicks} title={clicks ? "Turn the key clicks off" : "Turn the key clicks on"}>
        Clicks
      </button>
    </>
  );
}
