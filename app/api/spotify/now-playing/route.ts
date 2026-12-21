import { NextRequest, NextResponse } from "next/server";
import { playerCommand } from "../player";

// what is on, songs and podcast episodes both
const PLAYER = "/me/player?additional_types=track,episode";

async function spotifyFetch(endpoint: string, token: string) {
  return fetch(`https://api.spotify.com/v1${endpoint}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
}

async function refreshSpotifyToken(refreshToken: string) {
  try {
    const tokenResponse = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(
          `${process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`
        ).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }).toString(),
    });

    if (!tokenResponse.ok) return null;
    const tokenData = await tokenResponse.json();
    return tokenData.access_token;
  } catch {
    return null;
  }
}

function buildPlayerResponse(data: any) {
  const item = data.item;
  const device = data.device;
  return NextResponse.json({
    connected: true,
    playing: data.is_playing,
    track: item?.name,
    // an episode has a show where a song has artists and an album
    artist: item?.artists?.map((a: any) => a.name).join(", ") || item?.show?.name,
    album: item?.album?.name,
    albumArt: (item?.album?.images || item?.images || item?.show?.images)?.[0]?.url,
    progress: data.progress_ms,
    duration: item?.duration_ms,
    deviceName: device?.name,
    // null where the device keeps its volume to itself, as phones do
    volume: device?.supports_volume === false ? null : device?.volume_percent ?? null,
    shuffle: !!data.shuffle_state,
    context: data.context?.uri,
  });
}

function setAccessCookie(response: NextResponse, value: string) {
  response.cookies.set({
    name: "spotify_access_token",
    value,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    // Keep the cookie for 30 days so it survives past the access token's 1-hour
    // lifetime. A stale value just triggers the 401 -> refresh path rather than
    // silently dropping us back to "Connect to Spotify".
    maxAge: 60 * 60 * 24 * 30,
  });
}

async function refreshAndFetch(refreshToken: string) {
  const newToken = await refreshSpotifyToken(refreshToken);
  if (!newToken) return NextResponse.json({ connected: false, expired: true });

  let playerData: any = null;
  try {
    const retry = await spotifyFetch(PLAYER, newToken);
    if (retry.ok && retry.status !== 204) {
      playerData = await retry.json();
    }
  } catch (error) {
    console.error("Error fetching player data after Spotify token refresh:", error);
  }

  const response = playerData
    ? buildPlayerResponse(playerData)
    : NextResponse.json({ connected: true, playing: false });
  setAccessCookie(response, newToken);
  return response;
}

export async function GET(request: NextRequest) {
  const token = request.cookies.get("spotify_access_token")?.value;
  const refreshToken = request.cookies.get("spotify_refresh_token")?.value;

  // No credentials at all -> genuinely disconnected.
  if (!token && !refreshToken) return NextResponse.json({ connected: false });

  // Access token cookie expired/was deleted but the refresh token is still
  // valid -> refresh proactively instead of reporting "not connected".
  if (!token && refreshToken) return refreshAndFetch(refreshToken);

  try {
    const res = await spotifyFetch(PLAYER, token!);

    if (res.status === 204) return NextResponse.json({ connected: true, playing: false });

    if (res.status === 401) {
      if (!refreshToken) return NextResponse.json({ connected: false, expired: true });
      return refreshAndFetch(refreshToken);
    }

    // Too many asks or a bad minute at Spotify: say so, and the board keeps
    // showing the last good reading.
    if (!res.ok) return NextResponse.json({ error: "Spotify did not answer" }, { status: 502 });

    const data = await res.json();
    return buildPlayerResponse(data);
  } catch {
    if (refreshToken) return refreshAndFetch(refreshToken);
    return NextResponse.json({ connected: false });
  }
}

export async function POST(request: NextRequest) {
  const token = request.cookies.get("spotify_access_token")?.value;
  if (!token) return NextResponse.json({ error: "Not connected" }, { status: 401 });

  const { action, position, on } = await request.json().catch(() => ({}));
  switch (action) {
    case "play":
    case "pause":
      return playerCommand(token, "PUT", `/${action}`);
    case "next":
    case "previous":
      return playerCommand(token, "POST", `/${action}`);
    case "seek":
      if (!Number.isFinite(position) || position < 0) break;
      return playerCommand(token, "PUT", `/seek?position_ms=${Math.round(position)}`);
    case "shuffle":
      return playerCommand(token, "PUT", `/shuffle?state=${on === true}`);
  }
  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
