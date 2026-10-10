import type { JSX } from "react";

const P: Record<string, JSX.Element> = {
  film: <><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></>,
  music: <><path d="M9 17V5l11-2v12M9 8l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/></>,
  ai: <><rect x="5" y="6" width="14" height="13" rx="4"/><path d="M12 3v3M2 11h3M19 11h3M9 16h6"/><circle cx="9" cy="11" r=".7"/><circle cx="15" cy="11" r=".7"/></>,
  apps: <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></>,
  code: <path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18"/>,
  briefcase: <><rect x="3" y="7" width="18" height="14" rx="3"/><path d="M8 7V4h8v3M3 12c6 4 12 4 18 0M10 13h4"/></>,
  game: <><path d="M7 7h10c3 0 5 9 4 12-1 3-5-2-6-2H9c-1 0-5 5-6 2C2 16 4 7 7 7Z"/><path d="M6 11v5M3.5 13.5h5M16 12h.1M18 15h.1"/></>,
  book: <><path d="M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1Zm0 0v15"/></>,
  globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></>,
  iqiyi: <><rect x="2" y="5" width="20" height="14" rx="4"/><path d="M6 9v6M9 9h5v6H9zm5 6 2 2M18 9v6"/></>,
  youku: <><path d="m4 6 5 6-5 6M11 6l9 6-9 6Z"/></>,
  tencent: <><path d="m6 3 15 9-15 9Zm4 5 7 4-7 4Z"/></>,
  bilibili: <><rect x="3" y="6" width="18" height="14" rx="3"/><path d="m7 2 3 4m7-4-3 4M7 11v4M17 11v4m-7 1 2 1 2-1"/></>,
  netease: <><circle cx="12" cy="12" r="9"/><path d="M15 6c-7 0-9 12-3 12 5 0 6-8 1-8-4 0-4 5-1 5M15 6l1-3"/></>,
  qqmusic: <><path d="M10 17V4l9 2v4l-9-2"/><ellipse cx="7" cy="18" rx="4" ry="3"/><path d="m17 13 3 2-3 2"/></>,
  kugou: <><path d="M5 4v16M18 4l-9 8 10 8M9 12h10"/></>,
  deepseek: <><path d="M3 11c4 1 6-3 10-2 3 0 4 2 5 3l3-4v7l-3-1c-2 6-10 7-13 1l-2-4Z"/><circle cx="14" cy="12" r=".7"/></>,
  chatgpt: <><path d="M12 3a5 5 0 0 1 8 5 5 5 0 0 1 0 8 5 5 0 0 1-8 5 5 5 0 0 1-8-5 5 5 0 0 1 0-8 5 5 0 0 1 8-5Z"/><path d="m12 7 5 3v5l-5 3-5-3v-5Zm0 0v6l5 2m-5-2-5 2"/></>,
  kimi: <><path d="M5 4v16M18 4l-9 8 9 8"/><circle cx="19" cy="4" r="2"/></>,
  doubao: <><path d="M3 12c0-6 18-6 18 0v3c0 7-18 7-18 0Z"/><path d="M3 12c2 5 16 5 18 0M8 9l1-4m6 4-1-4"/></>,
  today: (
    <>
      <rect x="3" y="4.5" width="18" height="16" rx="3" />
      <path d="M3 9h18M8 2.5v4M16 2.5v4" />
    </>
  ),
  cal: (
    <>
      <rect x="3" y="4.5" width="18" height="16" rx="3" />
      <path d="M3 9h18M8 2.5v4M16 2.5v4M7 13h3M14 13h3M7 17h3" />
    </>
  ),
  check: <path d="M4.5 12.5l5 5L19.5 6.5" />,
  wallet: (
    <>
      <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h12.5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2.5 2.5 0 0 1-2.5-2.5z" />
      <path d="M16 12h5" />
      <circle cx="16.5" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  plan: (
    <>
      <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.65 8.4a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.08A1.7 1.7 0 0 0 10 2.48V2.4a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.08a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.03z" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  edit: (
    <>
      <path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z" />
      <path d="M13.5 6.5l3 3" />
    </>
  ),
  trash: (
    <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l1 12a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-12" />
  ),
  download: <path d="M12 3v12M7 10l5 5 5-5M4 20h16" />,
  upload: <path d="M12 15V3M7 8l5-5 5 5M4 20h16" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  play: <path d="M8 5v14l11-7z" />,
  pause: <path d="M7 5h4v14H7zM13 5h4v14h-4z" />,
  "arrow-l": <path d="M15 5l-7 7 7 7" />,
  "arrow-r": <path d="M9 5l7 7-7 7" />,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4v7h-7" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </>
  ),
  star: <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.2 1.2-6.5L2.5 9.4l6.6-.9z" />,
  chat: (
    <>
      <path d="M21 12a8 8 0 0 1-8 8H5.5L3 22l1-3.5A8 8 0 1 1 21 12z" />
      <path d="M8.5 11h7M8.5 14h4" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="2.5" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3.5M8.5 21.5h7" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M20 20H3" />
    </>
  ),
};

export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg
      className="icon"
      aria-hidden="true"
      focusable="false"
      data-icon={name}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {P[name] || null}
    </svg>
  );
}
