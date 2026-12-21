import { NextResponse } from "next/server";

const PLAYER = "https://api.spotify.com/v1/me/player";

// Somewhere Spotify is open but idle. A computer comes first: the board is on one.
async function idleDevice(auth: Record<string, string>): Promise<string | null> {
  const res = await fetch(`${PLAYER}/devices`, { headers: auth, cache: "no-store" });
  if (!res.ok) return null;
  const { devices = [] } = await res.json();
  const usable = devices.filter((d: any) => d?.id && !d.is_restricted);
  return (usable.find((d: any) => d.type === "Computer") || usable[0])?.id ?? null;
}

// One command to Spotify's player. When Spotify turns it down, its reason goes
// back to the board, which says what to do about it.
export async function playerCommand(token: string, method: "PUT" | "POST", path: string, body?: object) {
  const auth: Record<string, string> = { Authorization: `Bearer ${token}` };
  const send = (to: string) => fetch(PLAYER + to, {
    method,
    headers: body ? { ...auth, "Content-Type": "application/json" } : auth,
    body: body ? JSON.stringify(body) : undefined,
  });

  try {
    let res = await send(path);
    // Open but idle, no device counts as the active one and Spotify answers
    // 404. Starting something is allowed to name the device itself.
    if (res.status === 404 && path === "/play") {
      const device = await idleDevice(auth);
      if (device) res = await send(`/play?device_id=${encodeURIComponent(device)}`);
    }
    if (res.ok) return NextResponse.json({ success: true });

    const reason = (await res.json().catch(() => null))?.error?.reason;
    console.error(`Spotify ${method} ${path} refused:`, res.status, reason || "");
    return NextResponse.json({ error: "Spotify refused", reason }, { status: res.status });
  } catch (error) {
    console.error(`Spotify ${method} ${path} error:`, error);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
