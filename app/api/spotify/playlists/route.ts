import { NextRequest, NextResponse } from "next/server";
import { playerCommand } from "../player";

export async function GET(request: NextRequest) {
  const token = request.cookies.get("spotify_access_token")?.value;
  if (!token) return NextResponse.json({ error: "Not connected" }, { status: 401 });

  try {
    const res = await fetch("https://api.spotify.com/v1/me/playlists?limit=50", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    // a 401 has the board renew Spotify's pass and ask again
    if (!res.ok) return NextResponse.json({ error: "Spotify did not answer" }, { status: res.status === 401 ? 401 : 502 });
    const data = await res.json();
    // Spotify leaves nulls in this list where a playlist is gone
    const playlists = (data.items || []).filter(Boolean).map((p: any) => ({
      id: p.id,
      name: p.name,
      uri: p.uri,
      image: (p.images?.[1] || p.images?.[0])?.url, // shown small; the first is the biggest
    }));
    return NextResponse.json({ playlists });
  } catch {
    return NextResponse.json({ error: "Spotify did not answer" }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  const token = request.cookies.get("spotify_access_token")?.value;
  if (!token) return NextResponse.json({ error: "Not connected" }, { status: 401 });

  const { uri } = await request.json().catch(() => ({}));
  if (typeof uri !== "string" || !uri.startsWith("spotify:")) {
    return NextResponse.json({ error: "Invalid Spotify URI" }, { status: 400 });
  }
  return playerCommand(token, "PUT", "/play", { context_uri: uri });
}
