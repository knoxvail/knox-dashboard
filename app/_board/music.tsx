"use client";

// The music. One player, shown two ways: small in the strip at the top of
// every view, and opened to fill the board around the cover. Spotify does the
// playing, on whatever device it is open on; this shows what is on and passes
// the key presses along.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ConnectButton, ExpandButton, Icon } from "./kit";
import type { NowPlaying, Playlist } from "./kit";

type Timer = ReturnType<typeof setTimeout>;
type Press = "previous" | "play" | "pause" | "next";

const READ_EVERY = 10_000;

// where the track is now: the last reading, plus the time since if it plays on
const positionOf = (n: NowPlaying) =>
  Math.min(n.duration || 0, (n.progress || 0) + (n.playing ? performance.now() - (n.readAt || 0) : 0));

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// What Spotify gives as its reason when it turns a key press down. An empty
// line is a press that had already happened, so there is nothing to say.
const REFUSED: Record<string, string> = {
  NO_ACTIVE_DEVICE: "Spotify isn’t open anywhere. Open it on this PC or your phone, then try again",
  PREMIUM_REQUIRED: "Spotify only allows that on a Premium account",
  VOLUME_CONTROL_DISALLOW: "That device keeps its own volume. Turn it up or down there",
  ALREADY_PLAYING: "",
  ALREADY_PAUSED: "",
};

// Reads what is on every ten seconds and sends the key presses.
export function useSpotify(toast: (msg: string) => void) {
  const [now, setNow] = useState<NowPlaying | null>(null); // null until the first reading is in
  const [playlists, setPlaylists] = useState<Playlist[] | "loading" | "failed">("loading");
  const [volume, setLevel] = useState<number | null>(null);
  const holdLevel = useRef(0); // until then, the volume just set here wins over a reading
  const sendLevel = useRef<Timer>();
  const again = useRef<Timer[]>([]);

  const read = useCallback(async () => {
    try {
      let res = await fetch("/api/spotify/now-playing");
      if (!res.ok) return; // keep showing the last good reading
      let data: NowPlaying = await res.json();
      if (data.expired) {
        await fetch("/api/spotify/refresh", { method: "POST" });
        res = await fetch("/api/spotify/now-playing");
        if (!res.ok) return;
        data = await res.json();
      }
      setNow({ ...data, readAt: performance.now() });
      if (performance.now() > holdLevel.current) setLevel(data.volume ?? null);
    } catch {}
  }, []);

  // Spotify takes a moment to catch up with a press, so look twice
  const readSoon = useCallback(() => {
    again.current.forEach(clearTimeout);
    again.current = [500, 1800].map(ms => setTimeout(read, ms));
  }, [read]);

  useEffect(() => {
    read();
    const id = setInterval(read, READ_EVERY);
    return () => { clearInterval(id); clearTimeout(sendLevel.current); again.current.forEach(clearTimeout); };
  }, [read]);

  const send = useCallback(async (to: string, body: object) => {
    const post = () => fetch(`/api/spotify/${to}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    let ok = false, reason = "";
    try {
      let res = await post();
      // Spotify's pass lasts an hour, and a reading renews it
      if (res.status === 401) { await read(); res = await post(); }
      ok = res.ok;
      if (!ok) reason = (await res.json().catch(() => null))?.reason || "";
    } catch {}
    if (!ok) {
      holdLevel.current = 0; // show the real volume again
      const why = REFUSED[reason] ?? "Spotify didn’t take that. Nothing changed";
      if (why) toast(why);
    }
    readSoon();
  }, [read, readSoon, toast]);

  // Each of these shows at once and is put right by the next reading.
  const press = useCallback((action: Press) => {
    if (action === "play" || action === "pause") {
      setNow(n => n && { ...n, progress: positionOf(n), readAt: performance.now(), playing: action === "play" });
    }
    send("now-playing", { action });
  }, [send]);
  const seek = useCallback((position: number) => {
    setNow(n => n && { ...n, progress: position, readAt: performance.now() });
    send("now-playing", { action: "seek", position });
  }, [send]);
  const setShuffle = useCallback((on: boolean) => {
    setNow(n => n && { ...n, shuffle: on });
    send("now-playing", { action: "shuffle", on });
  }, [send]);
  const setVolume = useCallback((level: number) => {
    setLevel(level);
    holdLevel.current = performance.now() + 4000;
    // a drag passes through many levels; only the one it settles on is sent
    clearTimeout(sendLevel.current);
    sendLevel.current = setTimeout(() => send("volume", { volume: level }), 180);
  }, [send]);

  const loadPlaylists = useCallback(async () => {
    const get = () => fetch("/api/spotify/playlists");
    try {
      let res = await get();
      if (res.status === 401) { await read(); res = await get(); } // as in send
      if (!res.ok) throw new Error(String(res.status));
      setPlaylists((await res.json()).playlists);
    } catch { setPlaylists(p => (Array.isArray(p) ? p : "failed")); }
  }, [read]);
  const playPlaylist = useCallback((uri: string) => { send("playlists", { uri }); }, [send]);

  return useMemo(
    () => ({ now, volume, playlists, read, readSoon, press, seek, setShuffle, setVolume, loadPlaylists, playPlaylist }),
    [now, volume, playlists, read, readSoon, press, seek, setShuffle, setVolume, loadPlaylists, playPlaylist],
  );
}
export type Player = ReturnType<typeof useSpotify>;

// The cover, whole. With nothing on, the rings of a record in hairlines.
function Cover({ now, src = now?.albumArt, alt = "" }: { now: NowPlaying | null; src?: string; alt?: string }) {
  if (src) return <img className="cover" src={src} alt={alt} draggable={false} />;
  return (
    <svg className="cover cover--none" viewBox="0 0 100 100" aria-hidden focusable="false">
      {[42, 33, 24, 13, 1.5].map(r => <circle key={r} cx="50" cy="50" r={r} vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

function Transport({ player, big }: { player: Player; big?: boolean }) {
  const playing = !!player.now?.playing;
  const size = big ? 22 : 20;
  return (
    <div className={big ? "keys" : "ctl"} role="group" aria-label="Playback">
      <button type="button" aria-label="Previous track" title="Previous track" onClick={() => player.press("previous")}><Icon name="prev" size={size} /></button>
      <button type="button" data-down={(big && playing) || undefined} aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} onClick={() => player.press(playing ? "pause" : "play")}><Icon name={playing ? "pause" : "play"} size={size} /></button>
      <button type="button" aria-label="Next track" title="Next track" onClick={() => player.press("next")}><Icon name="next" size={size} /></button>
    </div>
  );
}

// How far into the track: one plain line that fills. It keeps its own time
// between readings, so nothing else redraws each second. Click it, drag along
// it or use the arrow keys to move around in the track.
function TrackBar({ player }: { player: Player }) {
  const { now, seek, readSoon } = player;
  const [, tick] = useState(0);
  const [held, setHeld] = useState<number | null>(null); // where a drag has it
  const settle = useRef<Timer>();
  const ranOut = useRef(false);
  const duration = now?.duration || 0;

  useEffect(() => {
    if (!now?.playing || !duration) return;
    const id = setInterval(() => {
      tick(n => n + 1);
      // at the end of the track, ask once what came on next
      const out = positionOf(now) >= duration;
      if (out && !ranOut.current) readSoon();
      ranOut.current = out;
    }, 1000);
    return () => clearInterval(id);
  }, [now, duration, readSoon]);
  useEffect(() => () => clearTimeout(settle.current), []);

  const at = Math.min(duration, held ?? (now ? positionOf(now) : 0));
  const move = (ms: number) => {
    setHeld(ms);
    clearTimeout(settle.current);
    settle.current = setTimeout(() => { setHeld(null); seek(ms); }, 250);
  };

  return (
    <input
      type="range" className="fader fader--line" min={0} max={duration || 1000} step={1000} value={at} disabled={!duration}
      style={{ "--at": duration ? at / duration : 0 } as CSSProperties}
      aria-label="Place in the track" aria-valuetext={`${clock(at)} of ${clock(duration)}`}
      onChange={e => move(Number(e.target.value))}
    />
  );
}

// `bare` is the strip's: a small speaker for the word, and no figure.
function Volume({ player, id, bare }: { player: Player; id: string; bare?: boolean }) {
  const { volume, now } = player;
  const off = volume === null;
  return (
    <div className="level" title={off && now?.deviceName ? `${now.deviceName} keeps its own volume` : undefined}>
      <label htmlFor={id}>{bare ? <><Icon name="volume" size={18} /><span className="vh">Volume</span></> : "Volume"}</label>
      <input
        id={id} type="range" className={bare ? "fader fader--line" : "fader"} min={0} max={100} value={volume ?? 0} disabled={off}
        style={{ "--at": (volume ?? 0) / 100 } as CSSProperties}
        onChange={e => player.setVolume(Number(e.target.value))}
      />
      {bare ? null : <span className="fig">{volume}</span>}
    </div>
  );
}

// The last page key, and the player on it. The key is the name, the cover and
// what is on; a press anywhere on it opens Music. The place in the track runs
// along its foot, and the keys and the volume follow in boxes of their own.
// Opened, the player has all of this, so the name stays alone.
export function StripPlayer({ player, open, onOpen }: { player: Player; open: boolean; onOpen: () => void }) {
  const { now } = player; // null until the first reading is in
  const on = !open && now?.connected ? now : null;
  const off = !open && now && !now.connected;
  return (
    <section className={off ? "strip strip--off" : "strip"} aria-label="Music">
      <button type="button" className="what" aria-current={open ? "page" : undefined} aria-keyshortcuts="Alt+5" onClick={onOpen} title="Open Music (Alt 5)">
        <span className="name">Music</span>
        {on?.track ? <Cover now={on} /> : null}
        {on ? (
          <span className="who">
            {on.track ? <span className="t">{on.track}</span> : <span className="a">Nothing playing</span>}
            {on.track && on.artist ? <span className="a">{on.artist}</span> : null}
          </span>
        ) : null}
      </button>
      {on ? (
        <>
          <Transport player={player} />
          <TrackBar player={player} />
          <Volume player={player} id="strip-volume" bare />
        </>
      ) : null}
      {off ? (
        <>
          <p>Spotify is not connected.</p>
          <a className="btn" href="/api/spotify/login">Connect Spotify</a>
        </>
      ) : null}
    </section>
  );
}

// Opened: the cover as big as the box allows, and everything that works it
// down the side, with the playlists in a small list at the foot.
// Spotify answers with a 640 px cover, soft when it is shown this big. The
// original sits beside it under another prefix. Their docs do not mention that
// one, so it goes up only after it has loaded; until then, or if it is ever
// gone, the 640 px cover stays.
const COVER_640 = "ab67616d0000b273", COVER_ORIGINAL = "ab67616d000082c1";
function useOriginalCover(src?: string) {
  const original = src?.includes(COVER_640) ? src.replace(COVER_640, COVER_ORIGINAL) : undefined;
  const [loaded, setLoaded] = useState<string>();
  useEffect(() => {
    if (!original) return;
    const img = new Image();
    img.onload = () => setLoaded(original);
    img.src = original;
    return () => { img.onload = null; };
  }, [original]);
  return original && loaded === original ? original : src;
}

export function MusicPane({ player, onToggle }: { player: Player; onToggle: () => void }) {
  const { now, playlists, loadPlaylists } = player;
  const cover = useOriginalCover(now?.albumArt);
  useEffect(() => { loadPlaylists(); }, [loadPlaylists]);

  const head = (
    <header className="pane-head">
      <h2>Music</h2>
      <div className="side"><ExpandButton name="music" open onToggle={onToggle} /></div>
    </header>
  );
  if (now && !now.connected) {
    return (
      <section className="pane is-open" data-pane="music" aria-label="Music">
        {head}
        <ConnectButton href="/api/spotify/login" label="Connect Spotify" what="Not connected. What is playing shows here." />
      </section>
    );
  }
  return (
    <section className="pane is-open" data-pane="music" aria-label="Music">
      <div className="player">
        <Cover now={now} src={cover} alt={now?.track ? `Cover of ${now.album || now.track}` : ""} />
        <div className="player-rest">
          <div className="player-side">
            {head}
            <div className="player-now">
              <div className="player-name">
                <p className="track">{now?.track || "Nothing playing"}</p>
                <p className="artist">{now?.track ? now.artist : "Pick a playlist, or press play."}</p>
                {now?.album ? <p className="album">{now.album}</p> : null}
              </div>
              <TrackBar player={player} />
              <div className="player-keys">
                <Transport player={player} big />
                <button type="button" className="btn" aria-pressed={!!now?.shuffle} onClick={() => player.setShuffle(!now?.shuffle)}>Shuffle</button>
                <Volume player={player} id="volume" />
              </div>
            </div>
          </div>
          <section className="lists" aria-labelledby="lists-head">
            <header className="pane-head">
              <h3 id="lists-head">Playlists</h3>
              <div className="side"><a className="btn btn--bare" href="/api/spotify/login" title="Sign in to Spotify again and pick the right account">Switch account</a></div>
            </header>
            {playlists === "loading" ? (
              <p className="pane-empty" role="status">Loading your playlists</p>
            ) : playlists === "failed" ? (
              <div className="pane-empty" role="status">
                <p>Spotify didn’t send your playlists.</p>
                <button type="button" className="btn" onClick={loadPlaylists}>Try again</button>
              </div>
            ) : playlists.length === 0 ? (
              <p className="pane-empty">No playlists on this account.</p>
            ) : (
              <ul>
                {playlists.map(p => {
                  const on = !!now?.context?.endsWith(p.id);
                  return (
                    <li key={p.id}>
                      <button type="button" className="list-row" aria-current={on || undefined} onClick={() => player.playPlaylist(p.uri)}>
                        {p.image ? <img src={p.image} alt="" width={40} height={40} loading="lazy" draggable={false} /> : <span className="blank" />}
                        <span className="t">{p.name}</span>
                        {on ? <span className="on">On now</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
