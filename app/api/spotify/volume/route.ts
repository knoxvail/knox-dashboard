import { NextRequest, NextResponse } from "next/server";
import { playerCommand } from "../player";

export async function POST(request: NextRequest) {
  const token = request.cookies.get("spotify_access_token")?.value;
  if (!token) return NextResponse.json({ error: "Not connected" }, { status: 401 });

  const { volume } = await request.json().catch(() => ({}));
  if (typeof volume !== "number" || !(volume >= 0 && volume <= 100)) {
    return NextResponse.json({ error: "Volume must be between 0 and 100" }, { status: 400 });
  }
  return playerCommand(token, "PUT", `/volume?volume_percent=${Math.round(volume)}`);
}
