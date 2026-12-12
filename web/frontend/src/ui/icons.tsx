// Round-5 icons: one stroke family (Lucide-like, 24 grid, 2 px), drawn in currentColor so colour
// always comes from a token. Decorative: every icon is aria-hidden and sits next to a word.
import type { ReactElement } from "react";

const svg = (d: string) => function Icon({ size = 20 }: { size?: number }): ReactElement {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={d} /></svg>
  );
};

export const IconCheck = svg("M4 13l5 5L20 7");
export const IconMic = svg("M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11a7 7 0 0 0 14 0M12 18v3");
export const IconKeyboard = svg("M3 7h18v10H3ZM7 11h.01M11 11h.01M15 11h.01M8 14h8");
export const IconSpeaker = svg("M4 10v4h4l5 4V6L8 10ZM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12");
export const IconBulb = svg("M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z");
export const IconUpload = svg("M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3");
export const IconCamera = svg("M4 8h3l2-3h6l2 3h3v11H4ZM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z");
export const IconDoc = svg("M6 3h8l4 4v14H6ZM14 3v4h4M9 12h6M9 16h6");
export const IconMap = svg("M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3ZM9 3v15M15 6v15");
export const IconSliders = svg("M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4");
export const IconPause = svg("M9 5v14M15 5v14");
export const IconWave = svg("M6 10v4M10 7v10M14 9v6M18 11v2");
export const IconBack = svg("M10 6l-6 6 6 6M4 12h16");
export const IconCup = svg("M5 9h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5ZM17 10h1a3 3 0 0 1 0 6h-1M8 3v3M12 3v3");
export const IconPrint = svg("M7 8V3h10v5M7 17H4v-7h16v7h-3M7 14h10v7H7Z");
export const IconShare = svg("M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 3v12M7 8l5-5 5 5");
export const IconCopy = svg("M8 8h12v12H8ZM4 16V4h12");
export const IconPen = svg("M4 20h4L19 9l-4-4L4 16ZM14 6l4 4");
export const IconFlag = svg("M5 21V4M5 4h11l-2 4 2 4H5");
export const IconBook = svg("M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2ZM4 5v16M8 7h7");
export const IconChevronDown = svg("M6 9l6 6 6-6");
export const IconArrowRight = svg("M5 12h14M13 6l6 6-6 6");
export const IconLock = svg("M6 11h12v9H6ZM8 11V8a4 4 0 0 1 8 0v3");
export const IconTrash = svg("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13");
export const IconEye = svg("M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z");
