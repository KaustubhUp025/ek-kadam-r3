// Line icons from child.html (r3/ui), one stroke family. Decorative: always aria-hidden.
const svg = (d: string) => () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true"><path d={d} /></svg>
);
export const SpeakerIcon = svg("M4 10v4h4l5 4V6L8 10ZM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12");
export const BulbIcon = svg("M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z");
export const MicIcon = svg("M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11a7 7 0 0 0 14 0M12 18v3");
export const CheckIcon = svg("M4 13l5 5L20 7");
export const PictureIcon = svg("M4 5h16v14H4ZM4 16l5-5 4 4 3-3 4 4M15.5 9h.01");
export const KeyboardIcon = svg("M3 7h18v10H3ZM7 11h.01M11 11h.01M15 11h.01M8 14h8");
export const BackIcon = svg("M10 6l-6 6 6 6M4 12h16");
export const CupIcon = svg("M5 9h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5ZM17 10h1a3 3 0 0 1 0 6h-1M8 3v3M12 3v3");

/** Picture cards: one drawing per icon key (state.js ICONS, web/app/cards.py). */
const KEYS = new Set(["leaf", "moon", "cloud", "sun", "water", "food", "home", "book", "number", "animal", "person",
  "star", "bird", "fish", "car", "hose"]);
export const pictureSrc = (icon: string): string => `/static/assets/pictures/${KEYS.has(icon) ? icon : "star"}.svg`;
