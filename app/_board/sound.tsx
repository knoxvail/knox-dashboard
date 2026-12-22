"use client";

// Sound for the board: a background sound to work to, and a soft click under
// the keys. Both are switches on the deck.
//
// The background sounds are recordings that ship inside the desktop app only.
// They are not ours to publish, so they are in neither the repo nor the site.
// The app hands them to the page before any of the page's own scripts run, as
// window.__dashboardSound.tracks (data: URLs, each with the part that loops).
// A browser has no such thing, so there these keys do not show.
//
// Each time the app opens, the first of them, the brown noise, starts by
// itself. Another sound, or none, is a choice for as long as the window stays
// open: a reload or a trip to a sign-in page keeps it, a restart does not. The
// slider beside the keys is the volume of the one that is on. Each sound keeps
// its own, on this device, for good.
//
// The click comes the same way: the app hands over a recorded key click
// (window.__dashboardSound.click, a short WAV), decoded as the deck mounts
// so the first press already has it. A browser has no recording, so there the
// click is made here from a few milliseconds of shaped noise: a sharp strike
// as the key goes down, a softer one as it bottoms out.

import { useCallback, useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { Icon } from "./kit";

// The background sounds, in the order of their keys. The files read the same on
// a loudness meter, but deep noise sounds far softer than rain or birdsong at
// the same reading. `level` is what makes each as loud to the ear as the first
// (worked out in the desktop README, under "Remaking a loop"). `at` is where its
// slider starts out, in percent. The rain and the meadow start 8 dB under
// that match: at an even one they were too loud to work to.
const SOUNDS = [
  { id: "brown", name: "Noise", what: "the brown noise", level: 1, at: 70 },
  { id: "rain", name: "Rain", what: "the rain", level: 0.11, at: 45 },
  { id: "meadow", name: "Meadow", what: "the meadow", level: 0.155, at: 45 },
] as const;
type Sound = (typeof SOUNDS)[number];
type SoundId = Sound["id"];
type Volumes = Record<SoundId, number>;

// A place on the slider as a gain. Squared, so the steps sound even to the ear.
// All the way up is twice `level`, which the recordings have the room for.
const gainAt = (s: Sound, at: number) => s.level * 2 * (at / 100) ** 2;

type SoundWindow = Window & {
  // loopStart and loopEnd (seconds) mark the part of the file that loops
  __dashboardSound?: { tracks?: Partial<Record<SoundId, { url: string; loopStart: number; loopEnd: number }>>; click?: string };
  webkitAudioContext?: typeof AudioContext;
};

const SOUND_KEY = "knox_sound";   // what this window was last set to: a sound's id, or "off"
const VOLUME_KEY = "knox_sound_volume"; // where each sound's slider was left, on this device
const CLICKS_KEY = "knox_clicks"; // "0" once the clicks are turned off, on this device

const FADE_IN = 1.6;  // seconds
const FADE_OUT = 0.7;
const CLICK_LEVEL = 0.17;
// The recorded click is longer and fuller than the made one. At this level
// the two are equally loud (same K-weighted energy, the measure LUFS uses).
// Change one and the other by the same ratio to keep them matched.
const RECORDED_CLICK_LEVEL = 0.15;
// what counts as a key: things that act when pressed, not text fields
const KEYS = 'button, a[href], [role="button"], [role="tab"], [role="switch"], [role="menuitem"], summary, input[type="checkbox"], input[type="radio"]';

// ---- One audio context for the page --------------------------------------------
// The desktop app lets it run at once. A browser holds it back until the person
// presses something, so every press wakes it.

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

// ---- The background sound --------------------------------------------------------

let playing: { id: SoundId; source: AudioBufferSourceNode; gain: AudioParam } | null = null;
// what was asked for last, so a sound still decoding does not start late
let wanted: SoundId | null = null;
let volumes = Object.fromEntries(SOUNDS.map((s) => [s.id, s.at])) as Volumes;

function savedVolumes(): Volumes {
  const out = { ...volumes };
  try {
    const saved = JSON.parse(localStorage.getItem(VOLUME_KEY) || "{}");
    for (const { id } of SOUNDS) if (typeof saved[id] === "number" && saved[id] >= 0 && saved[id] <= 100) out[id] = saved[id];
  } catch {}
  return out;
}

// Moves a sound's volume. If it is playing it follows at once, over a few
// milliseconds, so a drag along the slider makes no crackle.
function setVolumeOf(s: Sound, at: number) {
  volumes = { ...volumes, [s.id]: at };
  if (!ctx || playing?.id !== s.id) return;
  const { gain } = playing;
  const now = ctx.currentTime;
  const from = gain.value;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(from, now);
  gain.linearRampToValueAtTime(gainAt(s, at), now + 0.06);
}

const trackOf = (id: SoundId) =>
  typeof window === "undefined" ? undefined : (window as SoundWindow).__dashboardSound?.tracks?.[id];

function fadeOut() {
  const was = playing;
  playing = null;
  if (!was || !ctx) return;
  const now = ctx.currentTime;
  was.gain.cancelScheduledValues(now);
  was.gain.setValueAtTime(was.gain.value, now);
  was.gain.linearRampToValueAtTime(0, now + FADE_OUT);
  was.source.stop(now + FADE_OUT + 0.05);
}

function stopSound() {
  wanted = null;
  fadeOut();
}

// Starts a sound. The one before it plays on until the new one is decoded, then
// the two cross over. False if it could not be played.
async function playSound(s: Sound): Promise<boolean> {
  const { id } = s;
  wanted = id;
  const c = audio();
  const track = trackOf(id);
  if (!c || !track) return false;
  wake(c);
  const buffer = await fetch(track.url)
    .then((r) => r.arrayBuffer())
    .then((bytes) => c.decodeAudioData(bytes))
    .catch(() => null);
  if (wanted !== id || playing?.id === id) return true; // a later press has taken over
  if (!buffer) return false;
  fadeOut();
  // The file runs a little past both ends of the loop, so the encoder never
  // disturbs the part that is heard.
  const source = c.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.loopStart = track.loopStart;
  source.loopEnd = track.loopEnd;
  const fader = c.createGain();
  source.connect(fader);
  fader.connect(c.destination);
  const { gain } = fader;
  const now = c.currentTime;
  gain.setValueAtTime(0, now);
  gain.linearRampToValueAtTime(gainAt(s, volumes[id]), now + FADE_IN);
  // start somewhere inside the loop, so it does not open the same way each time
  source.start(now, track.loopStart + Math.random() * (track.loopEnd - track.loopStart));
  playing = { id, source, gain };
  return true;
}

// ---- The deck keys ---------------------------------------------------------------

export function SoundKeys() {
  const [sounds, setSounds] = useState<Sound[]>([]); // the ones this app came with
  const [sound, setSound] = useState<SoundId | null>(null);
  const [dial, setDial] = useState<Sound>(SOUNDS[0]); // the one the slider is for: what is on, or was last
  const [volume, setVolume] = useState(volumes);
  const [clicks, setClicks] = useState(true);

  const play = useCallback((s: Sound) => {
    setSound(s.id);
    setDial(s);
    playSound(s).then((ok) => { if (!ok) { stopSound(); setSound(null); } });
  }, []);

  // read the settings once, on the client, get the app's recorded click ready
  // and start the sound
  useEffect(() => {
    loadRecordedClick();
    const here = SOUNDS.filter((s) => trackOf(s.id));
    setSounds(here);
    volumes = savedVolumes();
    setVolume(volumes);
    let last: string | null = null; // null in a window that has just opened
    try {
      setClicks(localStorage.getItem(CLICKS_KEY) !== "0");
      last = sessionStorage.getItem(SOUND_KEY);
    } catch {}
    const first = last === "off" ? undefined : here.find((s) => s.id === last) ?? here[0];
    if (first) play(first);
    return stopSound; // nothing keeps playing once the deck is gone
  }, [play]);

  useEffect(() => {
    const onPress = () => { if (ctx) wake(ctx); };
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onPress, true);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onPress, true);
    };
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

  // the key that is down goes up; any other goes down and lets that one up
  const pressSound = (s: Sound) => {
    const off = s.id === sound;
    try { sessionStorage.setItem(SOUND_KEY, off ? "off" : s.id); } catch {}
    if (!off) return play(s);
    stopSound();
    setSound(null);
  };

  const turn = (at: number) => {
    setVolumeOf(dial, at);
    setVolume(volumes);
    try { localStorage.setItem(VOLUME_KEY, JSON.stringify(volumes)); } catch {}
  };

  const toggleClicks = () => {
    const next = !clicks;
    try { localStorage.setItem(CLICKS_KEY, next ? "1" : "0"); } catch {}
    setClicks(next);
  };

  return (
    <>
      {sounds.length > 0 && (
        <div className="bank" role="group" aria-label="Background sound">
          {sounds.map((s) => (
            <button key={s.id} type="button" className="btn" aria-pressed={s.id === sound} onClick={() => pressSound(s)} title={s.id === sound ? `Turn ${s.what} off` : `Play ${s.what}`}>
              {s.name}
            </button>
          ))}
          <div className="level" title={sound ? `Volume of ${dial.what}` : "Nothing is on"}>
            <label htmlFor="sound-volume" aria-hidden="true"><Icon name="volume" /></label>
            <input
              id="sound-volume" type="range" className="fader" min={0} max={100} value={volume[dial.id]} disabled={!sound}
              aria-label={`Volume of ${dial.what}`} style={{ "--at": volume[dial.id] / 100 } as CSSProperties}
              onChange={(e) => turn(Number(e.target.value))}
            />
          </div>
        </div>
      )}
      <button type="button" className="btn" aria-pressed={clicks} onClick={toggleClicks} title={clicks ? "Turn the key clicks off" : "Turn the key clicks on"}>
        Clicks
      </button>
    </>
  );
}
