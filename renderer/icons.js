/* Monochrome SVG icon set (replaces emoji glyphs) */
const ICONS = (() => {
  const s = (inner, vb = '0 0 24 24') =>
    `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const f = (inner) => `<svg viewBox="0 0 24 24" fill="currentColor">${inner}</svg>`;
  return {
    prev: f('<path d="M6 5h2.2v14H6zM20 5.8v12.4L9.5 12z"/>'),
    next: f('<path d="M15.8 5H18v14h-2.2zM4 5.8v12.4L14.5 12z"/>'),
    play: f('<path d="M7.5 4.5l13 7.5-13 7.5z"/>'),
    pause: f('<path d="M6.5 5h3.6v14H6.5zM13.9 5h3.6v14h-3.6z"/>'),
    repeat: s('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>'),
    order: s('<path d="M4 6h14"/><path d="M4 12h9"/><path d="M4 18h14"/><path d="M18 9l3 3-3 3"/>'),
    repeatOne: s('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4" stroke-width="1.8"/>'),
    shuffle: s('<path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/>'),
    heart: s('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21.2l7.8-7.8 1-1a5.5 5.5 0 0 0 0-7.8z"/>'),
    heartFill: f('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21.2l7.8-7.8 1-1a5.5 5.5 0 0 0 0-7.8z"/>'),
    volume: s('<path d="M11 5L6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>'),
    mini: s('<rect x="2" y="4" width="20" height="16" rx="3"/><rect x="12" y="12" width="7" height="5" rx="1.5" fill="currentColor" stroke="none"/>'),
    lyrics: s('<path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h7"/><circle cx="18.5" cy="16.5" r="2.5"/><path d="M21 16.5V8l-3 1.5"/>'),
    close: s('<path d="M5 5l14 14M19 5L5 19"/>'),
    minus: s('<path d="M5 12h14"/>'),
    compact: s('<rect x="3" y="8" width="18" height="8" rx="2.5"/>'),
    artMode: s('<rect x="4" y="3" width="16" height="18" rx="2.5"/><circle cx="12" cy="11" r="3.2"/><path d="M7 18c1.4-2 3-3 5-3s3.6 1 5 3"/>'),
    disc: s('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6"/>'),
    back: s('<path d="M15 5l-7 7 7 7"/>'),
    expand: s('<path d="M7 14l5-5 5 5"/>'),
    expandDown: s('<path d="M7 10l5 5 5-5"/>'),
    lock: s('<rect x="4.5" y="10.5" width="15" height="9.5" rx="2.5" fill="currentColor" stroke="none"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>'),
    unlock: s('<rect x="4.5" y="10.5" width="15" height="9.5" rx="2.5" fill="currentColor" stroke="none"/><path d="M8 10.5V7.5a4 4 0 0 1 7.4-1.8"/>'),
    top: s('<rect x="3.5" y="3.5" width="17" height="12" rx="2.5"/><path d="M7 20h10"/>'),
    pin: s('<path d="M12 17v5"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>')
  };
})();