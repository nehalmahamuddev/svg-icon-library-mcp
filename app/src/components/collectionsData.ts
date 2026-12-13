import { FALLBACK_GLYPHS } from "./landingData";

export type CollectionGroupKey = "topic" | "style" | "brands" | "stack";

export interface CuratedCollectionDef {
  slug: string;
  group: CollectionGroupKey;
  titleLead: string;
  titleRest?: string;
  description: string;
  packsSummary: string;
  packSlugs: string[];
  query?: string;
  styleFilter?: "filled" | "outline" | "duotone" | "multicolor";
  fallbackCount: number;
  fallbackIcons: string[];
}

export const COLLECTION_GROUPS: Array<{
  id: string;
  key: CollectionGroupKey;
  label: string;
  title: string;
  subtitle: string;
}> = [
  {
    id: "g-topic",
    key: "topic",
    label: "By topic",
    title: "By topic",
    subtitle: "Subject-specific collections across flags, weather, food, maps, healthcare & more",
  },
  {
    id: "g-style",
    key: "style",
    label: "By style",
    title: "By style",
    subtitle: "Consistent visual weights, stroke styles, duotone, multicolor, pixel art & animated icons",
  },
  {
    id: "g-brands",
    key: "brands",
    label: "Brands and code",
    title: "Brands and code",
    subtitle: "Company logos, programming languages, developer tools and core UI icon sets",
  },
  {
    id: "g-stack",
    key: "stack",
    label: "For your stack",
    title: "For your stack",
    subtitle: "Framework-ready SVG icon collections for Astro, Next.js, Vue.js and Figma",
  },
];

export const CURATED_COLLECTIONS: CuratedCollectionDef[] = [
  // ── By topic (17) ──────────────────────────────────────────────────────────
  {
    slug: "flags",
    group: "topic",
    titleLead: "Flag Icons",
    titleRest: " - Free SVG Country Flags for Every Country",
    description:
      "Flag icons are a practical UI component for any project that needs to represent countries, languages, or regions. This collection covers open-source packs spanning rectangular flags, circular flags, and rounded-rectangle styles, all free for commercial use and available as SVG for crisp rendering at any size.",
    packsSummary: "Flag Icons, Circle Flags, Tabler Flags",
    packSlugs: ["flag", "circle-flags", "tabler-flags"],
    fallbackCount: 1440,
    fallbackIcons: [FALLBACK_GLYPHS[7], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[6]],
  },
  {
    slug: "weather",
    group: "topic",
    titleLead: "Free Weather SVG Icons",
    titleRest: ": Weather Icons & Meteocons",
    description:
      "Weather icons for forecast widgets, dashboards, climate apps, and outdoor tools — covering sun, clouds, rain, snow, wind, storms, and moon phases.",
    packsSummary: "Weather Icons, Meteocons",
    packSlugs: ["wi", "meteocons"],
    query: "weather",
    fallbackCount: 666,
    fallbackIcons: [FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "food",
    group: "topic",
    titleLead: "Free Food & Drink SVG Icons",
    description:
      "Crisp food, beverage, restaurant, kitchen, and grocery SVG icons across emoji and UI icon sets for menus, delivery apps, and nutrition trackers.",
    packsSummary: "Noto Emoji, Twitter Emoji, Material Design Icons +2 more",
    packSlugs: ["noto", "twemoji", "mdi", "lucide", "tabler"],
    query: "food",
    fallbackCount: 22858,
    fallbackIcons: [FALLBACK_GLYPHS[3], FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[2]],
  },
  {
    slug: "transport",
    group: "topic",
    titleLead: "Free Transport & Vehicle SVG Icons",
    description:
      "Cars, trains, airplanes, bikes, ships, transit routes, and logistics SVG icons for travel booking, fleet tracking, and mapping interfaces.",
    packsSummary: "Material Design Icons, Tabler Icons, Fluent UI System Icons +3 more",
    packSlugs: ["mdi", "tabler", "fluent", "lucide", "fa6-solid"],
    query: "car",
    fallbackCount: 40583,
    fallbackIcons: [FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[6], FALLBACK_GLYPHS[0]],
  },
  {
    slug: "maps",
    group: "topic",
    titleLead: "Free Map & Location SVG Icons",
    description:
      "Map pins, compasses, navigation markers, POI symbols, and cartography glyphs for interactive maps and location-based apps.",
    packsSummary: "Maki, Tabler Icons, Lucide +5 more",
    packSlugs: ["maki", "tabler", "lucide", "heroicons", "mdi"],
    query: "map",
    fallbackCount: 22795,
    fallbackIcons: [FALLBACK_GLYPHS[6], FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "medical",
    group: "topic",
    titleLead: "Medical Icons",
    titleRest: " - Free Health & Healthcare SVG Icon Packs",
    description:
      "Clinical, hospital, pharmacy, anatomy, diagnostics, and public health SVG icons built for healthcare apps and medical dashboards.",
    packsSummary: "Health Icons, Lucide, Tabler Icons",
    packSlugs: ["healthicons", "lucide", "tabler", "mdi"],
    query: "medical",
    fallbackCount: 2412,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[5]],
  },
  {
    slug: "education",
    group: "topic",
    titleLead: "Free Education & Learning SVG Icons",
    description:
      "Books, graduation caps, classrooms, science flasks, courses, and LMS interface icons for edtech platforms and documentation.",
    packsSummary: "Tabler Icons, Fluent UI System Icons, Lucide +3 more",
    packSlugs: ["tabler", "fluent", "lucide", "heroicons", "bi"],
    query: "book",
    fallbackCount: 43939,
    fallbackIcons: [FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "e-commerce",
    group: "topic",
    titleLead: "Free E-Commerce & Shopping SVG Icons",
    description:
      "Shopping carts, checkout bags, credit cards, wallets, price tags, discounts, and order fulfillment icons for online stores.",
    packsSummary: "Tabler Icons, Lucide, Solar +3 more",
    packSlugs: ["tabler", "lucide", "solar", "heroicons", "bi"],
    query: "cart",
    fallbackCount: 34459,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[3], FALLBACK_GLYPHS[2]],
  },
  {
    slug: "communication",
    group: "topic",
    titleLead: "Free Communication & Messaging SVG Icons",
    description:
      "Chat bubbles, inbox, phone calls, video meetings, notifications, and collaboration icons for messaging and SaaS products.",
    packsSummary: "Lucide, Fluent UI System Icons, Tabler Icons +3 more",
    packSlugs: ["lucide", "fluent", "tabler", "heroicons", "phosphor"],
    query: "chat",
    fallbackCount: 42351,
    fallbackIcons: [FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[1]],
  },
  {
    slug: "cryptocurrency",
    group: "topic",
    titleLead: "Free Cryptocurrency SVG Icons",
    titleRest: ": Web3, Token & Bitcoin Icon Sets",
    description:
      "Bitcoin, Ethereum, stablecoins, DeFi tokens, wallets, and blockchain network SVG logos for crypto exchanges and Web3 dashboards.",
    packsSummary: "Cryptocurrency Icons, Web3 Icons, Simple Icons",
    packSlugs: ["cryptocurrency", "cryptocurrency-color", "token", "token-branded", "simple-icons"],
    query: "crypto",
    fallbackCount: 7197,
    fallbackIcons: [FALLBACK_GLYPHS[9], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[7]],
  },
  {
    slug: "gaming",
    group: "topic",
    titleLead: "Game Icons",
    titleRest: " - Free SVG Gaming Icon Packs to Download",
    description:
      "RPG weapons, shields, potions, dice, achievements, controllers, and fantasy symbols from Game Icons and UI packs.",
    packsSummary: "Game Icons",
    packSlugs: ["game-icons", "lucide", "tabler"],
    fallbackCount: 4133,
    fallbackIcons: [FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[10], FALLBACK_GLYPHS[11]],
  },
  {
    slug: "hand-gestures",
    group: "topic",
    titleLead: "Free Hand Gesture SVG Icons",
    titleRest: " - Pointing, Thumbs, Waves & More",
    description:
      "Thumbs up, pointing cursors, clapping, waving, and touch gesture SVG icons for onboarding, reactions, and mobile UX.",
    packsSummary: "Noto Emoji, Twitter Emoji, Lucide +3 more",
    packSlugs: ["noto", "twemoji", "lucide", "tabler"],
    query: "hand",
    fallbackCount: 24453,
    fallbackIcons: [FALLBACK_GLYPHS[3], FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[5]],
  },
  {
    slug: "accessibility",
    group: "topic",
    titleLead: "Free Accessibility SVG Icons",
    titleRest: " - A11y & Inclusive Design",
    description:
      "Screen reader, captions, contrast, hearing, vision, and inclusive accessibility symbols from Carbon, Fluent, and Material.",
    packsSummary: "Carbon, Fluent UI System Icons, Material Design Icons +3 more",
    packSlugs: ["carbon", "fluent", "mdi", "lucide", "tabler"],
    query: "accessibility",
    fallbackCount: 40469,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "arrows",
    group: "topic",
    titleLead: "Free Arrow SVG Icons",
    titleRest: " – Chevrons, Pointers & Direction Icons",
    description:
      "Directional arrows, chevrons, carets, refresh loops, and navigation indicators across consistent stroke and solid packs.",
    packsSummary: "Lucide, Tabler Icons, Phosphor +3 more",
    packSlugs: ["lucide", "tabler", "phosphor", "heroicons", "bi"],
    query: "arrow",
    fallbackCount: 29526,
    fallbackIcons: [FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "file-types",
    group: "topic",
    titleLead: "Free File Type & Document SVG Icons",
    description:
      "File extensions, folders, PDF, JSON, TypeScript, config files, and code editor file-tree icons from VSCode Icons and File Icons.",
    packsSummary: "VSCode Icons, File Icons, Catppuccin Icons +2 more",
    packSlugs: ["vscode-icons", "file-icons", "catppuccin", "lucide", "tabler"],
    fallbackCount: 11461,
    fallbackIcons: [FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[9]],
  },
  {
    slug: "email",
    group: "topic",
    titleLead: "Free SVG Icons for Email Templates",
    titleRest: " - Inline-Safe Email Icons",
    description:
      "Clean mail, envelope, inbox, send, attachment, and newsletter SVG icons optimized for HTML emails and transactional templates.",
    packsSummary: "Lucide, Feather Icons, Tabler Icons +3 more",
    packSlugs: ["lucide", "feather", "tabler", "heroicons", "bi"],
    query: "mail",
    fallbackCount: 11018,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[2]],
  },
  {
    slug: "social-media",
    group: "topic",
    titleLead: "Social Media Icons",
    titleRest: " - Free SVG Logos for Every Platform",
    description:
      "Official-style SVG marks for GitHub, X/Twitter, YouTube, Instagram, LinkedIn, Discord, TikTok, Facebook, and community platforms.",
    packsSummary: "Simple Icons, Font Awesome 6 Brands, Remix Icon +4 more",
    packSlugs: ["simple-icons", "fa6-brands", "fa7-brands", "cib", "bi"],
    query: "social",
    fallbackCount: 18304,
    fallbackIcons: [FALLBACK_GLYPHS[7], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[6]],
  },

  // ── By style (11) ──────────────────────────────────────────────────────────
  {
    slug: "line-art",
    group: "style",
    titleLead: "Free Outline & Line Art SVG Icons",
    titleRest: " – Lucide, Feather, Heroicons & More",
    description:
      "Clean single-weight outline and stroke-based SVG icon packs with editable stroke-width and currentColor support.",
    packsSummary: "Lucide, Iconoir, Feather Icons +6 more",
    packSlugs: ["lucide", "iconoir", "feather", "heroicons", "tabler", "akar-icons"],
    styleFilter: "outline",
    fallbackCount: 16579,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[2]],
  },
  {
    slug: "monochrome",
    group: "style",
    titleLead: "Free Monochrome SVG Icons",
    titleRest: " - Single-Color Minimal Icons",
    description:
      "Minimalist single-color SVG icons that adapt automatically to light and dark themes using currentColor.",
    packsSummary: "Lucide, Iconoir, Tabler Icons +7 more",
    packSlugs: ["lucide", "iconoir", "tabler", "radix-icons", "teenyicons", "heroicons"],
    styleFilter: "outline",
    fallbackCount: 16706,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "duotone",
    group: "style",
    titleLead: "Free Duotone SVG Icons",
    titleRest: " - Two-Tone Icon Packs",
    description:
      "Two-tone SVG icons with layered opacity and secondary accent fills for modern SaaS dashboards and feature cards.",
    packsSummary: "Phosphor, Solar, IconPark TwoTone +2 more",
    packSlugs: ["phosphor", "solar", "icon-park-twotone", "lucide-lab"],
    styleFilter: "duotone",
    fallbackCount: 23258,
    fallbackIcons: [FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[3]],
  },
  {
    slug: "multicolor",
    group: "style",
    titleLead: "Free Multi-Color SVG Icons",
    titleRest: " - Colored Icon Packs",
    description:
      "Vibrant multi-color SVG illustrations, app icons, and colored UI glyphs ready for hero sections and onboarding flows.",
    packsSummary: "Fluent UI System Color Icons, Flat Color Icons, Noto Emoji +4 more",
    packSlugs: ["fluent-color", "flat-color-icons", "noto", "vscode-icons", "catppuccin"],
    styleFilter: "multicolor",
    fallbackCount: 13512,
    fallbackIcons: [FALLBACK_GLYPHS[7], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[9]],
  },
  {
    slug: "gradient",
    group: "style",
    titleLead: "Free Gradient SVG Icons",
    titleRest: " - Colorful Multi-Tone Icons",
    description:
      "Rich gradient and multi-tone SVG icons for product badges, pricing cards, and modern marketing pages.",
    packsSummary: "Fluent UI System Color Icons, Flat Color Icons, Skill Icons +2 more",
    packSlugs: ["fluent-color", "flat-color-icons", "skill-icons", "cryptocurrency-color"],
    styleFilter: "multicolor",
    fallbackCount: 5217,
    fallbackIcons: [FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[9], FALLBACK_GLYPHS[7]],
  },
  {
    slug: "emoji",
    group: "style",
    titleLead: "Free SVG Emoji Icons",
    titleRest: ": Twemoji, Noto, Fluent Emoji & More",
    description:
      "Thousands of crisp vector emojis from Twitter Emoji (Twemoji), Google Noto Emoji, Microsoft Fluent Emoji, OpenMoji, and EmojiOne.",
    packsSummary: "Twitter Emoji, Noto Emoji, Fluent Emoji +6 more",
    packSlugs: ["twemoji", "noto", "fluent-emoji", "fluent-emoji-flat", "openmoji", "emojione"],
    fallbackCount: 24403,
    fallbackIcons: [FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[3], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "pixel-art",
    group: "style",
    titleLead: "Free Pixel Art SVG Icons",
    titleRest: " - Retro & 8-Bit Style",
    description:
      "Crisp grid-aligned pixel art SVG icons from Pixelarticons, Dinkie Icons, and retro gaming sets.",
    packsSummary: "Pixelarticons, Dinkie Icons, Game Icons",
    packSlugs: ["pixelarticons", "dinkie-icons", "game-icons"],
    fallbackCount: 20626,
    fallbackIcons: [FALLBACK_GLYPHS[10], FALLBACK_GLYPHS[11], FALLBACK_GLYPHS[5]],
  },
  {
    slug: "material",
    group: "style",
    titleLead: "Free Material Design SVG Icons",
    titleRest: " - Outlined, Filled, Rounded & Sharp Styles",
    description:
      "Google Material Symbols, Material Design Icons (MDI), and Google Material Icons across outlined, filled, rounded, and sharp variants.",
    packsSummary: "Material Symbols, Material Design Icons, Google Material Icons +3 more",
    packSlugs: ["material-symbols", "mdi", "ic", "material-symbols-light", "line-md"],
    fallbackCount: 51601,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "animated",
    group: "style",
    titleLead: "Free Animated SVG Icons",
    titleRest: " - Loading & Spinner Icons",
    description:
      "Pure CSS & SMIL animated SVG icons including SVG Spinners, Material Line Icons (line-md), and animated weather Meteocons.",
    packsSummary: "SVG Spinners, Material Line Icons, Meteocons",
    packSlugs: ["svg-spinners", "line-md", "meteocons"],
    fallbackCount: 1711,
    fallbackIcons: [FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[5], FALLBACK_GLYPHS[1]],
  },
  {
    slug: "loading-spinners",
    group: "style",
    titleLead: "Free SVG Loading Spinners",
    titleRest: " : Animated Spinner & Loader Icons",
    description:
      "Lightweight animated SVG spinners, dots, bars, and progress rings from SVG Spinners and Material Line Icons.",
    packsSummary: "SVG Spinners, Material Line Icons",
    packSlugs: ["svg-spinners", "line-md"],
    fallbackCount: 1264,
    fallbackIcons: [FALLBACK_GLYPHS[4], FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[5]],
  },
  {
    slug: "dark-mode",
    group: "style",
    titleLead: "Free SVG Icons for Dark Mode",
    titleRest: " - High-Contrast Dark Theme Icons",
    description:
      "High-contrast stroke and pastel dark-theme icon packs including Lucide, Phosphor, Catppuccin Icons, and Carbon.",
    packsSummary: "Lucide, Phosphor, Catppuccin Icons +5 more",
    packSlugs: ["lucide", "phosphor", "catppuccin", "carbon", "radix-icons", "iconoir"],
    fallbackCount: 34482,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[9], FALLBACK_GLYPHS[2]],
  },

  // ── Brands and code (4) ────────────────────────────────────────────────────
  {
    slug: "brands",
    group: "brands",
    titleLead: "Free Brand Logo SVG Icons",
    titleRest: " - Company, Social and Tech Logos",
    description:
      "Thousands of vector brand logos, company marks, tech stacks, and social badges from Simple Icons, Devicon, SVG Logos, and CoreUI Brands.",
    packsSummary: "Simple Icons, Devicon, SVG Logos +10 more",
    packSlugs: ["simple-icons", "devicon", "logos", "cbi", "cib", "fa6-brands"],
    fallbackCount: 26628,
    fallbackIcons: [FALLBACK_GLYPHS[7], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[6]],
  },
  {
    slug: "programming",
    group: "brands",
    titleLead: "Free Programming & Developer SVG Icons",
    titleRest: " - Language Logos & File Type Icons",
    description:
      "TypeScript, Python, Rust, Go, React, Docker, Kubernetes, and IDE file icons from VSCode Icons, Devicon, File Icons, and Skill Icons.",
    packsSummary: "VSCode Icons, Devicon, File Icons +7 more",
    packSlugs: ["vscode-icons", "devicon", "file-icons", "skill-icons", "catppuccin", "logos"],
    fallbackCount: 7639,
    fallbackIcons: [FALLBACK_GLYPHS[9], FALLBACK_GLYPHS[8], FALLBACK_GLYPHS[7]],
  },
  {
    slug: "developer",
    group: "brands",
    titleLead: "Free Developer Tool SVG Icons",
    titleRest: " - Code, Terminal & DevOps",
    description:
      "Terminal, git branch, CI/CD, API, container, and IDE icons from Devicon, Codicons, Skill Icons, and Lucide.",
    packsSummary: "Devicon, Codicons, Skill Icons +6 more",
    packSlugs: ["devicon", "codicon", "skill-icons", "lucide", "tabler", "carbon"],
    fallbackCount: 8181,
    fallbackIcons: [FALLBACK_GLYPHS[9], FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[7]],
  },
  {
    slug: "ui-icons",
    group: "brands",
    titleLead: "Free UI SVG Icons",
    titleRest: " - Outline, Filled & Animated Interface Icons",
    description:
      "The most popular open-source UI icon packs in one place — Lucide, HeroIcons, Tabler Icons, Bootstrap Icons, Phosphor, Remix Icon, and more.",
    packsSummary: "Lucide, HeroIcons, Tabler Icons +13 more",
    packSlugs: [
      "lucide",
      "heroicons",
      "tabler",
      "bi",
      "phosphor",
      "ri",
      "iconoir",
      "feather",
      "fluent",
      "carbon",
      "radix-icons",
      "solar",
    ],
    fallbackCount: 57080,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[2]],
  },

  // ── For your stack (4) ─────────────────────────────────────────────────────
  {
    slug: "astro",
    group: "stack",
    titleLead: "Free SVG Icons for Astro",
    titleRest: " - Icon Components & Integration Guide",
    description:
      "Zero-runtime inline SVG icon packs ideal for Astro static sites and astro-icon integrations: Lucide, HeroIcons, Tabler Icons, and Phosphor.",
    packsSummary: "Lucide, HeroIcons, Tabler Icons +5 more",
    packSlugs: ["lucide", "heroicons", "tabler", "phosphor", "ri", "bi"],
    fallbackCount: 41893,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "nextjs",
    group: "stack",
    titleLead: "Free SVG Icons for Next.js",
    titleRest: " - React Server Components & App Router",
    description:
      "Copy-paste React JSX / TSX SVG icons ready for Next.js App Router and Server Components with zero client bundle bloat.",
    packsSummary: "Lucide, HeroIcons, Tabler Icons +5 more",
    packSlugs: ["lucide", "heroicons", "tabler", "radix-icons", "bi", "phosphor"],
    fallbackCount: 33046,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "vue",
    group: "stack",
    titleLead: "Free SVG Icons for Vue.js",
    titleRest: " - Vue Icon Components & Packs",
    description:
      "Tree-shakeable inline SVG icons for Vue 3 and Nuxt apps across Lucide, HeroIcons, Phosphor, and Remix Icon.",
    packsSummary: "Lucide, HeroIcons, Phosphor +5 more",
    packSlugs: ["lucide", "heroicons", "phosphor", "ri", "tabler", "iconoir"],
    fallbackCount: 34385,
    fallbackIcons: [FALLBACK_GLYPHS[1], FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[4]],
  },
  {
    slug: "figma",
    group: "stack",
    titleLead: "Free SVG Icons for Figma",
    titleRest: " - Import & Use in Figma Designs",
    description:
      "Clean vector SVG icon packs ready to copy-paste directly into Figma frames with preserved strokes and layers.",
    packsSummary: "Lucide, Material Symbols, HeroIcons +5 more",
    packSlugs: ["lucide", "material-symbols", "heroicons", "tabler", "phosphor", "fluent"],
    fallbackCount: 47360,
    fallbackIcons: [FALLBACK_GLYPHS[0], FALLBACK_GLYPHS[2], FALLBACK_GLYPHS[4]],
  },
];

export const BENTO_FEATURED_SLUG = "ui-icons";
export const BENTO_RIGHT_CARDS: Array<{ slug: string; label: string }> = [
  { slug: "brands", label: "Brand logos" },
  { slug: "emoji", label: "Emoji" },
  { slug: "flags", label: "Flags" },
  { slug: "animated", label: "Animated" },
];
