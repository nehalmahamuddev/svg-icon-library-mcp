export interface QuickTopic {
  label: string;
  href: string;
  svg: string;
}

export interface BrowseItem {
  slug: string;
  title: string;
  description: string;
  query: string;
  href: string;
  icons: string[];
}

export interface ToolCardItem {
  title: string;
  description: string;
  href: string;
  badge?: string;
  iconKey:
    | "viewer"
    | "optimizer"
    | "react"
    | "mobile"
    | "png"
    | "favicon"
    | "datauri"
    | "palette"
    | "collections";
}

export interface FaqItem {
  question: string;
  answer: string;
  linkLabel?: string;
  linkHref?: string;
}

export interface KeywordTopic {
  slug: string;
  title: string;
  description: string;
}

export const FALLBACK_GLYPHS: string[] = [
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.5s-7-4.5-7-10a4.2 4.2 0 0 1 7-3.1A4.2 4.2 0 0 1 19 10.5c0 5.5-7 10-7 10z"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2.6 5.4L20.5 9l-4.3 4.1 1 5.9L12 16.2 6.8 19l1-5.9L3.5 9l5.9-.6z"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 5 2 7 2 7H4s2-2 2-7"/><path d="M10 19a2 2 0 0 0 4 0"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4m8-4v4M3 10h18"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="15" rx="2"/><circle cx="12" cy="12.5" r="3.5"/></svg>`,
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18a4.5 4.5 0 0 1-.4-8.98A5.5 5.5 0 0 1 17.5 10a3.5 3.5 0 0 1 .5 6.96H7z"/></svg>`,
];

export const QUICK_TOPICS: QuickTopic[] = [
  {
    label: "Arrows",
    href: "/icons/arrow/",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`,
  },
  {
    label: "Brands",
    href: "/collections/brands/",
    svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1.5C6.2 1.5 1.5 6.2 1.5 12c0 4.64 3.01 8.58 7.18 9.97.53.1.72-.23.72-.51v-1.8c-2.92.63-3.54-1.41-3.54-1.41-.48-1.21-1.17-1.54-1.17-1.54-.95-.65.07-.64.07-.64 1.06.07 1.61 1.09 1.61 1.09.94 1.61 2.46 1.14 3.06.87.09-.68.37-1.14.67-1.4-2.33-.26-4.78-1.17-4.78-5.19 0-1.15.41-2.09 1.08-2.82-.11-.27-.47-1.33.1-2.78 0 0 .88-.28 2.89 1.08a10.04 10.04 0 0 1 5.26 0c2.01-1.36 2.89-1.08 2.89-1.08.57 1.45.21 2.51.1 2.78.67.73 1.08 1.67 1.08 2.82 0 4.03-2.46 4.92-4.8 5.18.38.32.72.97.72 1.95v2.89c0 .28.19.61.73.51C19.49 20.58 22.5 16.64 22.5 12c0-5.8-4.7-10.5-10.5-10.5Z"/></svg>`,
  },
  {
    label: "Flags",
    href: "/collections/flags/",
    svg: `<svg viewBox="0 0 24 24"><clipPath id="us-flag-clip"><circle cx="12" cy="12" r="10"/></clipPath><g clip-path="url(#us-flag-clip)"><rect width="24" height="24" fill="#fff"/><rect y="2" width="24" height="2" fill="#dc2626"/><rect y="6" width="24" height="2" fill="#dc2626"/><rect y="10" width="24" height="2" fill="#dc2626"/><rect y="14" width="24" height="2" fill="#dc2626"/><rect y="18" width="24" height="2" fill="#dc2626"/><rect width="12" height="12" fill="#1d4ed8"/><circle cx="4.5" cy="4.5" r="0.9" fill="#fff"/><circle cx="7.5" cy="4.5" r="0.9" fill="#fff"/><circle cx="6" cy="7" r="0.9" fill="#fff"/><circle cx="4.5" cy="9.5" r="0.9" fill="#fff"/><circle cx="7.5" cy="9.5" r="0.9" fill="#fff"/></g></svg>`,
  },
  {
    label: "Emoji",
    href: "/collections/emoji/",
    svg: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#fbbf24"/><circle cx="8.8" cy="9.5" r="1.35" fill="#1f2937"/><circle cx="15.2" cy="9.5" r="1.35" fill="#1f2937"/><path d="M7.8 14a4.5 4.5 0 0 0 8.4 0Z" fill="#fff" stroke="#1f2937" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  },
  {
    label: "Weather",
    href: "/collections/weather/",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2m-7.07-15.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>`,
  },
  {
    label: "Developer",
    href: "/collections/developer/",
    svg: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="2.1" fill="#0ea5e9"/><ellipse cx="12" cy="12" rx="10" ry="4" stroke="#0ea5e9" stroke-width="1.6"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)" stroke="#0ea5e9" stroke-width="1.6"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)" stroke="#0ea5e9" stroke-width="1.6"/></svg>`,
  },
  {
    label: "Animated",
    href: "/collections/animated/",
    svg: `<svg viewBox="0 0 24 24" fill="none" class="animate-spin" style="animation-duration: 1.4s"><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  },
  {
    label: "Maps",
    href: "/collections/maps/",
    svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`,
  },
];

export const BROWSE_CATEGORIES: BrowseItem[] = [
  {
    slug: "ui-icons",
    title: "UI & Interface",
    description: "Navigation, menus, buttons and layout controls",
    query: "menu",
    href: "/collections/ui-icons/",
    icons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "arrows",
    title: "Arrows & Navigation",
    description: "Directional chevrons, pointers and flow cues",
    query: "arrow",
    href: "/icons/arrow/",
    icons: [
      FALLBACK_GLYPHS[1],
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m9 6 6 6-6 6"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>`,
    ],
  },
  {
    slug: "brands",
    title: "Brands & Logos",
    description: "Company logos, developer tools and social marks",
    query: "brand",
    href: "/collections/brands/",
    icons: [FALLBACK_GLYPHS[7], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[6]],
  },
  {
    slug: "flags",
    title: "World Flags",
    description: "Country flags and regional symbols in SVG format",
    query: "flag",
    href: "/collections/flags/",
    icons: [FALLBACK_GLYPHS[7], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[6]],
  },
  {
    slug: "emoji",
    title: "Emoji",
    description: "Expressive faces, reactions and emoji icon sets",
    query: "emoji",
    href: "/collections/emoji/",
    icons: [FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[3], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "animated",
    title: "Animated & Loaders",
    description: "Spinners, progress rings and loading indicators",
    query: "spinner",
    href: "/collections/animated/",
    icons: [FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[1]],
  },
  {
    slug: "developer",
    title: "Dev & Code",
    description: "Terminal, git, database, API and cloud icons",
    query: "code",
    href: "/collections/developer/",
    icons: [
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m8 8-4 4 4 4m8-8 4 4-4 4"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.66 3.13 3 7 3s7-1.34 7-3V6"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="m8 10 3 2.5L8 15m5 0h3"/></svg>`,
    ],
  },
  {
    slug: "e-commerce",
    title: "E-Commerce",
    description: "Shopping carts, wallets, receipts and cards",
    query: "cart",
    href: "/collections/e-commerce/",
    icons: [
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/><path d="M3 4h2l2.4 11h10.8l2-7H6.5"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 7h12l1 13H5z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg>`,
    ],
  },
  {
    slug: "media",
    title: "Media & Camera",
    description: "Video, audio, playback and photography controls",
    query: "camera",
    href: "/collections/media/",
    icons: [
      FALLBACK_GLYPHS[10],
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="6,4 20,12 6,20"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 18V5l10-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>`,
    ],
  },
  {
    slug: "weather",
    title: "Weather & Nature",
    description: "Sun, rain, wind, moon and forecast icons",
    query: "weather",
    href: "/collections/weather/",
    icons: [
      FALLBACK_GLYPHS[11],
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M19 14.5A7 7 0 0 1 9.5 5a7 7 0 1 0 9.5 9.5z"/></svg>`,
    ],
  },
  {
    slug: "maps",
    title: "Maps & Travel",
    description: "Pins, compass, globe and transit markers",
    query: "map",
    href: "/collections/maps/",
    icons: [
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z"/><circle cx="12" cy="11" r="2"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2z"/></svg>`,
    ],
  },
  {
    slug: "medical",
    title: "Healthcare & Science",
    description: "Medical crosses, labs, atoms and diagnostics",
    query: "heart",
    href: "/collections/medical/",
    icons: [
      FALLBACK_GLYPHS[3],
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 3h6m-4 0v5l-5 9a2 2 0 0 0 1.7 3h8.6a2 2 0 0 0 1.7-3l-5-9V3"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 5v14M5 12h14"/></svg>`,
    ],
  },
];

export const BROWSE_STYLES: BrowseItem[] = [
  {
    slug: "outline",
    title: "Outline Icons",
    description: "Crisp stroke-only vector icons for clean modern UIs",
    query: "",
    href: "/search/?style=outline",
    icons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "filled",
    title: "Filled Icons",
    description: "High-contrast solid glyphs for active states & toolbars",
    query: "",
    href: "/search/?style=filled",
    icons: [
      `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54z"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>`,
    ],
  },
  {
    slug: "duotone",
    title: "Duotone Icons",
    description: "Layered two-tone depth for feature cards and SaaS navs",
    query: "",
    href: "/search/?style=duotone",
    icons: [FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[9], FALLBACK_GLYPHS[10]],
  },
  {
    slug: "multicolor",
    title: "Multicolor Icons",
    description: "Full-color illustrations, badges, flags and brand marks",
    query: "",
    href: "/search/?style=multicolor",
    icons: [
      `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#f97316"/><path d="M9 12l2 2 4-4" stroke="#fff" stroke-width="2" fill="none"/></svg>`,
      `<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4" fill="#3b82f6"/><circle cx="12" cy="12" r="4" fill="#fde047"/></svg>`,
      `<svg viewBox="0 0 24 24"><path d="M12 3l8 16H4z" fill="#10b981"/></svg>`,
    ],
  },
  {
    slug: "user",
    title: "User & Profile",
    description: "Avatars, teams, permissions and account badges",
    query: "user",
    href: "/icons/user/",
    icons: [FALLBACK_GLYPHS[6], FALLBACK_GLYPHS[7], FALLBACK_GLYPHS[8]],
  },
  {
    slug: "settings",
    title: "Settings & Controls",
    description: "Gears, sliders, toggles and system preferences",
    query: "settings",
    href: "/icons/settings/",
    icons: [FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[9]],
  },
  {
    slug: "calendar",
    title: "Calendar & Time",
    description: "Schedules, clocks, timers and reminders",
    query: "calendar",
    href: "/icons/calendar/",
    icons: [
      FALLBACK_GLYPHS[9],
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
      FALLBACK_GLYPHS[8],
    ],
  },
  {
    slug: "star",
    title: "Star & Rating",
    description: "Favorites, bookmarks, awards and badges",
    query: "star",
    href: "/icons/star/",
    icons: [FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[3], FALLBACK_GLYPHS[0]],
  },
  {
    slug: "check",
    title: "Check & Status",
    description: "Success checkmarks, alerts and feedback cues",
    query: "check",
    href: "/icons/check/",
    icons: [
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/></svg>`,
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 13l4 4L19 7"/></svg>`,
      FALLBACK_GLYPHS[8],
    ],
  },
  {
    slug: "edit",
    title: "Edit & Pen",
    description: "Pencil, brush, layers and creative design tools",
    query: "edit",
    href: "/icons/edit/",
    icons: [
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>`,
      FALLBACK_GLYPHS[4],
      FALLBACK_GLYPHS[10],
    ],
  },
  {
    slug: "download",
    title: "Download & Export",
    description: "Cloud sync, share, upload and download arrows",
    query: "download",
    href: "/icons/download/",
    icons: [
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 4v11m-4-4 4 4 4-4M4 19h16"/></svg>`,
      FALLBACK_GLYPHS[11],
      FALLBACK_GLYPHS[1],
    ],
  },
  {
    slug: "home",
    title: "Home & Dashboard",
    description: "Landing pages, houses, dashboards and overview icons",
    query: "home",
    href: "/icons/home/",
    icons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[10]],
  },
];

export const BROWSE_LICENSES: BrowseItem[] = [
  {
    slug: "mit",
    title: "MIT License",
    description: "Permissive open-source license, commercial ready",
    query: "",
    href: "/search/?license=MIT",
    icons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[2]],
  },
  {
    slug: "apache",
    title: "Apache-2.0",
    description: "Enterprise-friendly open license with patent grant",
    query: "",
    href: "/search/?license=Apache-2.0",
    icons: [FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[6]],
  },
  {
    slug: "cc0",
    title: "CC0 / Public Domain",
    description: "Zero attribution required, unrestricted usage",
    query: "",
    href: "/search/?license=CC0",
    icons: [FALLBACK_GLYPHS[3], FALLBACK_GLYPHS[9], FALLBACK_GLYPHS[10]],
  },
  {
    slug: "isc",
    title: "ISC License",
    description: "Minimal permissive license used by modern icon sets",
    query: "",
    href: "/search/?license=ISC",
    icons: [FALLBACK_GLYPHS[7], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[11]],
  },
  {
    slug: "cc-by",
    title: "CC BY 4.0",
    description: "Free for commercial use with simple attribution",
    query: "",
    href: "/search/?license=CC%20BY%204.0",
    icons: [FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[6], FALLBACK_GLYPHS[7]],
  },
  {
    slug: "all",
    title: "All Licenses",
    description: "Search the entire library across all license types",
    query: "",
    href: "/search/",
    icons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[11]],
  },
];

export const KEYWORD_TOPICS: KeywordTopic[] = [
  { slug: "arrow", title: "Arrow Icons", description: "Directional arrows, chevrons, pointers, and navigation cues." },
  { slug: "home", title: "Home Icons", description: "Houses, dashboards, start screens, and landing icons." },
  { slug: "search", title: "Search Icons", description: "Magnifying glasses, filters, find, and lookup icons." },
  { slug: "user", title: "User Icons", description: "Profiles, avatars, teams, and account symbols." },
  { slug: "settings", title: "Settings Icons", description: "Gears, cogs, sliders, and configuration controls." },
  { slug: "mail", title: "Mail Icons", description: "Envelopes, inbox, newsletters, and messaging icons." },
  { slug: "heart", title: "Heart Icons", description: "Favorites, likes, health, and wishlists." },
  { slug: "star", title: "Star Icons", description: "Ratings, bookmarks, featured badges, and awards." },
  { slug: "calendar", title: "Calendar Icons", description: "Dates, schedules, events, and reminders." },
  { slug: "camera", title: "Camera Icons", description: "Photography, capture, video, and lens icons." },
  { slug: "cloud", title: "Cloud Icons", description: "Cloud storage, sync, weather, and deployment." },
  { slug: "code", title: "Code Icons", description: "Developer brackets, terminals, APIs, and syntax." },
  { slug: "wallet", title: "Wallet & Finance Icons", description: "Payments, cards, billing, and currency icons." },
  { slug: "lock", title: "Lock & Security Icons", description: "Authentication, privacy, shields, and keys." },
  { slug: "map", title: "Map & Pin Icons", description: "Locations, GPS pins, globes, and navigation." },
  { slug: "chart", title: "Chart & Analytics Icons", description: "Bar charts, line graphs, metrics, and KPIs." },
  { slug: "bell", title: "Bell & Notification Icons", description: "Alerts, reminders, alarms, and badges." },
  { slug: "edit", title: "Edit & Pencil Icons", description: "Compose, rename, modify, and design tools." },
  { slug: "download", title: "Download Icons", description: "Save, export, import, and file transfer arrows." },
  { slug: "check", title: "Checkmark Icons", description: "Success states, verified badges, and completion." },
];

export const TOOL_CARDS: ToolCardItem[] = [
  {
    title: "SVG Viewer & Editor",
    description: "Inspect, zoom, pan & edit raw SVG in CodeMirror 6",
    href: "/svg-viewer/",
    iconKey: "viewer",
  },
  {
    title: "SVG Optimizer (SVGO)",
    description: "Minify paths & strip bloat right in your browser",
    href: "/svg-optimizer/",
    iconKey: "optimizer",
  },
  {
    title: "SVG to React JSX",
    description: "Generate typed TSX, JSX & React.memo components",
    href: "/svg-to-react-jsx",
    iconKey: "react",
  },
  {
    title: "SVG to React Native",
    description: "Convert SVGs into react-native-svg JSX components",
    href: "/svg-to-react-native-jsx",
    iconKey: "mobile",
  },
  {
    title: "SVG to PNG / WebP / ICO",
    description: "Rasterize SVGs up to 16x scale locally via Canvas",
    href: "/svg-to-png",
    iconKey: "png",
  },
  {
    title: "Favicon ZIP Generator",
    description: "Export multi-size favicon bundles in one click",
    href: "/svg-to-png",
    iconKey: "favicon",
  },
  {
    title: "SVG to Base64 / Data URI",
    description: "Encode as CSS url() or Base64 data URI instantly",
    href: "/svg-to-base64/",
    iconKey: "datauri",
  },
  {
    title: "Global Icon Search",
    description: "Filter 532k+ icons by style, license, or pack",
    href: "/search/",
    iconKey: "palette",
  },
  {
    title: "Icon Packs Directory",
    description: "Browse 6,983+ curated icon packs & licenses",
    href: "/pack/",
    iconKey: "collections",
  },
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: "What is SVG Icon Library & Studio?",
    answer:
      "SVG Icon Library combines a fast multi-pack icon search experience (/search/, /pack/, /collections/) with a full in-browser CodeMirror 6 SVG Studio (/studio) featuring SVGO optimization, React & React Native JSX conversion, PNG/WebP/ICO raster export, and a zero-auth Remote MCP server.",
    linkLabel: "Search all icons",
    linkHref: "/search/",
  },
  {
    question: "How does icon inspection and editing work?",
    answer:
      "Click any icon in /search/, /pack/, /collections/, or /icons/ to open the instant bottom Inspector Drawer—where you can preview sizes (16px–64px), recolor fills/strokes, copy SVG, React JSX, Data URI, or download PNGs. Need full code editing or SVGO? Click 'Edit in SVG Studio' inside the drawer.",
    linkLabel: "Browse icon packs",
    linkHref: "/pack/",
  },
  {
    question: "Can I use these icons in commercial projects?",
    answer:
      "Nearly all packs use permissive open-source licenses like MIT, Apache-2.0, ISC, or CC0. You can filter directly by license in /search/ or inspect license metadata on every icon before exporting.",
    linkLabel: "Filter MIT icons",
    linkHref: "/search/?license=MIT",
  },
  {
    question: "How does the zero-auth MCP server work for AI agents?",
    answer:
      "Point Claude Code, Cursor, Antigravity, VS Code, or Windsurf to our Streamable HTTP /mcp endpoint (no API key or login needed). Your AI agent can call search_icons, get_icon, list_collections, and get_collection_icons to find and inline crisp SVGs directly into your codebase.",
    linkLabel: "View MCP setup guide",
    linkHref: "/mcp-server",
  },
];

export const MARQUEE_BADGES: string[] = [
  "532,494+ SVG Icons",
  "6,983+ Collections",
  "Zero-Auth Remote MCP",
  "Offline SQLite FTS5 (<2ms)",
  "SVGO Browser Optimizer",
  "React & React Native JSX",
  "PNG / WebP / ICO Export",
  "Base64 & CSS Data URI",
  "CodeMirror 6 Live Editor",
  "MIT · Apache-2.0 · CC0",
  "Cloudflare Edge Cached",
  "Daily GitHub Sync",
];
