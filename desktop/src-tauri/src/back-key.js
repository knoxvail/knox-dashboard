// The back key. The window has no address bar and no back button, so a page
// that leaves the board (a sign-in, a link that opens in the window) would be
// a dead end. The app runs this at the start of every page the window opens,
// in the main frame only, and on any page that is not the board it puts a key
// in the top left corner that goes back to the board.
//
// lib.rs fills in the two placeholders below before handing this over: the
// dashboard's addresses, and the window's start page.
//
// The key sits in a closed shadow root, so the page's styles and scripts
// cannot reach it. Its look comes from a constructed style sheet, which a
// page's Content Security Policy does not block (sign-in pages set strict
// ones), and it is built from elements and text only, never from HTML
// strings, so pages that require Trusted Types accept it too.
(function () {
  var HOSTS = __HOSTS__;
  var BOARD = __BOARD__;
  if (window.top !== window) return;
  // the board itself: the root page on any of the dashboard's addresses
  if (HOSTS.indexOf(location.hostname) >= 0 && location.pathname === "/") return;

  // The board's dark key, made to float over any page: the deck's ink, its
  // hairline rim and the 34px key height, on a frosted slab of its paper.
  var EASE = "120ms cubic-bezier(0.16, 1, 0.3, 1)";
  var CSS =
    ":host { all: initial !important; position: fixed !important; top: 12px !important; left: 12px !important;" +
    " z-index: 2147483647 !important; display: block !important; }" +
    "a { display: inline-flex; align-items: center; gap: 8px; box-sizing: border-box; height: 34px; padding: 0 14px 0 11px;" +
    " border: 1px solid oklch(94% 0.010 80 / 0.2); background: oklch(12.5% 0.009 75 / 0.86);" +
    " -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); box-shadow: 0 2px 12px oklch(0% 0 0 / 0.28);" +
    " color: oklch(84% 0.011 80); font: 500 15px/1 Jost, Futura, 'Century Gothic', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;" +
    " text-decoration: none; white-space: nowrap; cursor: pointer; -webkit-user-select: none; user-select: none;" +
    " transition: background-color " + EASE + ", border-color " + EASE + ", color " + EASE + "; }" +
    "a:hover { background: oklch(20% 0.010 75 / 0.92); border-color: oklch(94% 0.010 80 / 0.36); color: oklch(94% 0.010 80); }" +
    "a:active { background: oklch(25% 0.010 75 / 0.94); }" +
    "a:focus-visible { outline: 1px solid oklch(94% 0.010 80); outline-offset: 2px; }" +
    "span { font: 400 12px/1 'Segoe Fluent Icons', 'Segoe MDL2 Assets'; }" +
    "@media print { :host { display: none !important; } }";

  function add() {
    var root = document.documentElement;
    if (!root || root.querySelector(":scope > dashboard-back")) return;
    var host = document.createElement("dashboard-back");
    var shadow = host.attachShadow({ mode: "closed" });
    try {
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      shadow.adoptedStyleSheets = [sheet];
    } catch (e) {
      return;
    }
    var key = document.createElement("a");
    key.href = BOARD;
    key.title = "Back to Dashboard";
    key.setAttribute("aria-label", "Back to Dashboard");
    var arrow = document.createElement("span");
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "\uE72B";
    key.appendChild(arrow);
    key.appendChild(document.createTextNode("Dashboard"));
    // Handled here, so the page never sees the press and cannot turn it into
    // something else, and so it always stays in this window.
    key.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      location.assign(BOARD);
    });
    shadow.appendChild(key);
    root.appendChild(host);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add, { once: true });
  else add();
})();
