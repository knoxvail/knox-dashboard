import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dashboard",
  description: "One screen for the day: today's six, the queue, the map of goals and projects, and what is coming in.",
};

// Render on every request (server-rendered, not statically prerendered/cached)
export const dynamic = "force-dynamic";
export const revalidate = 0;

// The saved colourway goes on <html> before first paint, so a board kept on
// Station or Paper never flashes Night on load. Night is the default and
// needs no attribute.
const THEME_BOOT = `try{var t=localStorage.getItem("knox_theme_v2");if(t==="station"||t==="paper")document.documentElement.dataset.theme=t}catch(e){}`;

// The desktop app opens the board with ?shell=desktop. The flag is kept on the
// device so every later load inside the app knows it, and it goes on <html>
// before first paint so the page lets the window's frosting through from the
// start. ?shell=web clears it. The js class lets the stylesheet tuck away
// what only shows on hover, so nothing is hidden when scripts are off.
//
// Inside the app (Tauri's bridge is on the page), the board then asks the
// window to drop the system title bar and to show itself. The window opens
// hidden, so its first frame is already seamless. Once the title bar is gone,
// data-titlebar="own" tells the stylesheet and the window keys
// (app/_board/frame.tsx) to stand in for it. A page that does not ask, or a
// window that says no, keeps the system title bar.
const SHELL_BOOT = `document.documentElement.classList.add("js");try{var r=document.documentElement,s=new URLSearchParams(location.search).get("shell");if(s==="desktop")localStorage.setItem("knox_shell","desktop");else if(s==="web")localStorage.removeItem("knox_shell");if(localStorage.getItem("knox_shell")==="desktop")r.dataset.shell="desktop";var w=window.__TAURI_INTERNALS__;if(w&&r.dataset.shell==="desktop"&&location.pathname==="/")w.invoke("plugin:window|set_decorations",{value:false}).then(function(){r.dataset.titlebar="own"},function(){}).then(function(){return w.invoke("plugin:window|show")}).catch(function(){})}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* Bodoni Moda for the clock and the figures, Lexend Giga for the titles,
            Jost for everything read */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bodoni+Moda:opsz,wght@6..96,400..600&family=Jost:wght@300..600&family=Lexend+Giga:wght@300;600&display=swap" />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT + SHELL_BOOT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
