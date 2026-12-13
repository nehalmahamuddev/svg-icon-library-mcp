/**
 * Cloudflare Worker: 532,494+ SVG Icon Library — Remote HTTPS MCP (/mcp) + Live Studio UI (/)
 *
 * 100% Free Tier (Cloudflare Workers Free + GitHub Releases HTTP 206 Range + Cloudflare Edge Cache).
 * Zero D1 write limits, zero R2 credit card requirement, zero cold-start DB downloads.
 */

const SERVER_INFO = { name: "svg-icon-library-mcp", version: "2.5.0" };
const PROTOCOL_VERSION = "2025-03-26";
const DEFAULT_REPO = "nehalmahamuddev/svg-icon-library-mcp";
const DEFAULT_TAG = "latest";
const DEFAULT_PUBLIC_ORIGIN = "https://icons.arc.bd";
const CACHE_NS = "https://svg-icon-cache.internal/v5/";

// ── In-Isolate L1 Memory Cache (Zero-Latency Hot Path) ───────────────────────
let MEM_DIR = null; // { base, data, exp }
let MEM_COLLECTIONS = null; // { ver, value }
const MEM_SHARDS = new Map(); // `${ver}:${key}` -> parsed JSON
const MEM_ASSETS = new Map(); // `studio:${filename}` -> Uint8Array
const MEM_RESOLVED_URLS = new Map(); // `${base}/${asset}` -> { url, exp }

function setBoundedMap(map, key, value, max = 80) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

const TOOLS_SPEC = [
  {
    name: "search_icons",
    description:
      "Search 532,000+ SVG icons using instant inverted-index full-text search on Cloudflare Edge. Returns matches with id, title, collection, style, license, viewBox, and color_count. Use get_icon with an icon's id to retrieve its full SVG markup.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search keywords (e.g. 'shopping cart', 'analytics dashboard', 'rocket')",
        },
        style: {
          type: "string",
          enum: ["filled", "outline", "duotone", "multicolor"],
          description: "Optional visual style filter",
        },
        license: {
          type: "string",
          description: "Optional license filter (e.g. 'CC0', 'MIT', 'CC Attribution')",
        },
        collection: {
          type: "string",
          description: "Optional collection slug or name substring filter",
        },
        limit: {
          type: "integer",
          default: 15,
          minimum: 1,
          maximum: 50,
          description: "Max results to return (default 15, max 50)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_icon",
    description:
      "Retrieve the complete raw SVG markup and metadata for an icon by its numeric ID. Optionally override width, height, or recolor fills/strokes on the fly.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer", description: "Numeric icon ID" },
        width: { type: "string", description: "Optional SVG width attribute override (e.g. '24', '32px')" },
        height: { type: "string", description: "Optional SVG height attribute override (e.g. '24', '32px')" },
        current_color: {
          type: "boolean",
          default: false,
          description: "If true, convert all explicit hex fill/stroke colors to currentColor",
        },
        color: {
          type: "string",
          description: "Optional hex color (e.g. '#f97316') to replace all hex fills/strokes",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "list_collections",
    description: "Browse or search 6,980+ curated icon collections/packs for consistent UI design.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional collection name keyword" },
        limit: { type: "integer", default: 25, minimum: 1, maximum: 100 },
        offset: { type: "integer", default: 0, minimum: 0 },
      },
    },
  },
  {
    name: "get_collection_icons",
    description: "List icons belonging to a specific collection_id.",
    inputSchema: {
      type: "object",
      properties: {
        collection_id: { type: "integer", description: "Collection ID" },
        limit: { type: "integer", default: 40, minimum: 1, maximum: 100 },
        offset: { type: "integer", default: 0, minimum: 0 },
      },
      required: ["collection_id"],
    },
  },
  {
    name: "library_status",
    description: "Return icon library statistics (total icons, collections, release version).",
    inputSchema: {
      type: "object",
      properties: {
        sync_now: {
          type: "boolean",
          default: false,
          description: "If true, bypass edge cache and fetch fresh directory metadata from GitHub Releases",
        },
      },
    },
  },
];

// ── Utilities ─────────────────────────────────────────────────────────────────

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Accept, Authorization, Mcp-Session-Id, Last-Event-ID",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
    ...extra,
  };
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders({
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    }),
  });
}

function fnv1a32(str) {
  let h = 0x811c9dc5;
  const bytes = new TextEncoder().encode(str);
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function tokenize(text) {
  const matches = String(text || "")
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  if (!matches) return [];
  return [...new Set(matches.filter((t) => t.length >= 2))];
}

function singularCandidates(tok) {
  const out = [];
  if (tok.length > 4 && tok.endsWith("ies")) out.push(tok.slice(0, -3) + "y");
  if (tok.length > 4 && (tok.endsWith("ches") || tok.endsWith("shes") || tok.endsWith("xes") || tok.endsWith("zes"))) {
    out.push(tok.slice(0, -2));
  }
  if (tok.length > 3 && tok.endsWith("s") && !tok.endsWith("ss")) {
    out.push(tok.slice(0, -1));
  }
  return out;
}

async function inflateZlib(uint8) {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(uint8).then(() => writer.close());
  const textPromise = new Response(ds.readable).text();
  const [, text] = await Promise.all([writePromise, textPromise]);
  return text;
}

// ── Edge-Cached GitHub Releases Data Layer ────────────────────────────────────

function releaseBase(env) {
  const repo = env?.ICON_LIBRARY_REPO || DEFAULT_REPO;
  const tag = env?.ICON_LIBRARY_TAG || DEFAULT_TAG;
  return `https://github.com/${repo}/releases/download/${tag}`;
}

async function resolveReleaseAssetUrl(base, assetName) {
  const key = `${base}/${assetName}`;
  const now = Date.now();
  const cached = MEM_RESOLVED_URLS.get(key);
  if (cached && cached.exp > now) {
    return cached.url;
  }
  try {
    const resp = await fetch(key, {
      method: "HEAD",
      headers: { "User-Agent": "svg-icon-library-cf-worker/2.5" },
      redirect: "manual",
    });
    const loc = resp.headers.get("location");
    if (resp.status >= 300 && resp.status < 400 && loc) {
      MEM_RESOLVED_URLS.set(key, { url: loc, exp: now + 300_000 });
      return loc;
    }
  } catch {
    // Fall back to direct GitHub Releases URL
  }
  return key;
}

async function cachedFetchBytes(cacheKey, url, headers = {}, ttlSeconds = 3600, bypassCache = false) {
  const cache = caches.default;
  const reqKey = new Request(CACHE_NS + encodeURIComponent(cacheKey));

  if (!bypassCache) {
    const hit = await cache.match(reqKey);
    if (hit) {
      return new Uint8Array(await hit.arrayBuffer());
    }
  }

  const resp = await fetch(url, {
    headers: { "User-Agent": "svg-icon-library-cf-worker/2.1", ...headers },
    redirect: "follow",
  });
  if (!resp.ok && resp.status !== 206) {
    throw new Error(`Upstream fetch failed (${resp.status}) for ${url}`);
  }
  const buf = new Uint8Array(await resp.arrayBuffer());
  const toCache = new Response(buf, {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": `public, max-age=${ttlSeconds}`,
    },
  });
  await cache.put(reqKey, toCache);
  return buf;
}

async function getDirectory(env, bypassCache = false) {
  const base = releaseBase(env);
  const now = Date.now();
  if (bypassCache) {
    MEM_DIR = null;
    MEM_COLLECTIONS = null;
    MEM_SHARDS.clear();
    MEM_ASSETS.clear();
  } else if (MEM_DIR && MEM_DIR.base === base && MEM_DIR.exp > now) {
    return MEM_DIR.data;
  }
  const bytes = await cachedFetchBytes(
    `dir:${base}`,
    `${base}/cf-dir.json`,
    {},
    1800,
    bypassCache
  );
  const data = JSON.parse(new TextDecoder().decode(bytes));
  MEM_DIR = { base, data, exp: now + 300_000 };
  return data;
}

async function getShard(env, dir, key) {
  const entry = dir.entries[key];
  if (!entry) return null;
  const [off, len] = entry;
  const base = releaseBase(env);
  const ver = (dir.bin_sha256 || "v1").slice(0, 12);
  const memKey = `${ver}:${key}`;
  if (MEM_SHARDS.has(memKey)) {
    return MEM_SHARDS.get(memKey);
  }
  const bytes = await cachedFetchBytes(
    `shard:${ver}:${key}`,
    `${base}/cf-index.bin`,
    { Range: `bytes=${off}-${off + len - 1}` },
    86400
  );
  const parsed = JSON.parse(await inflateZlib(bytes));
  setBoundedMap(MEM_SHARDS, memKey, parsed, 80);
  return parsed;
}

/**
 * Fetch multiple cf-index.bin shards with Edge Cache check + HTTP Range coalescing
 * so adjacent shards (e.g. m/100, m/101, m/102) use ONLY 1 subrequest total!
 */
async function getShardsBatch(env, dir, keys, budget = { left: 32 }) {
  const uniqueKeys = [...new Set(keys)].filter((k) => Boolean(dir.entries[k]));
  const result = new Map();
  if (uniqueKeys.length === 0 || budget.left <= 2) return result;

  const cache = caches.default;
  const base = releaseBase(env);
  const ver = (dir.bin_sha256 || "v1").slice(0, 12);

  // Check Edge Cache only if we have plenty of subrequest budget; otherwise coalesce straight to 1 Range fetch
  const missing = [];
  if (uniqueKeys.length <= 6 && budget.left > uniqueKeys.length + 6) {
    await Promise.all(
      uniqueKeys.map(async (key) => {
        budget.left -= 1;
        const reqKey = new Request(CACHE_NS + encodeURIComponent(`shard:${ver}:${key}`));
        const hit = await cache.match(reqKey);
        if (hit) {
          const bytes = new Uint8Array(await hit.arrayBuffer());
          result.set(key, JSON.parse(await inflateZlib(bytes)));
        } else {
          const [off, len] = dir.entries[key];
          missing.push({ key, off, len });
        }
      })
    );
  } else {
    for (const key of uniqueKeys) {
      const [off, len] = dir.entries[key];
      missing.push({ key, off, len });
    }
  }

  if (missing.length === 0 || budget.left <= 2) return result;

  // Coalesce nearby byte ranges aggressively (within 128 KB gap, up to 1 MB chunk) to minimize subrequests
  missing.sort((a, b) => a.off - b.off);
  const groups = [];
  let cur = [missing[0]];
  let gStart = missing[0].off;
  let gEnd = missing[0].off + missing[0].len;

  for (let i = 1; i < missing.length; i++) {
    const it = missing[i];
    if (it.off - gEnd <= 131072 && it.off + it.len - gStart <= 1048576) {
      cur.push(it);
      gEnd = Math.max(gEnd, it.off + it.len);
    } else {
      groups.push({ items: cur, start: gStart, end: gEnd - 1 });
      cur = [it];
      gStart = it.off;
      gEnd = it.off + it.len;
    }
  }
  groups.push({ items: cur, start: gStart, end: gEnd - 1 });

  const targetUrl = await resolveReleaseAssetUrl(base, "cf-index.bin");

  // Each direct CDN Range fetch uses 1 subrequest
  const maxGroups = Math.max(1, budget.left - 2);
  const safeGroups = groups.slice(0, maxGroups);
  budget.left -= safeGroups.length;

  await Promise.all(
    safeGroups.map(async (grp) => {
      const resp = await fetch(targetUrl, {
        headers: {
          "User-Agent": "svg-icon-library-cf-worker/2.5",
          Range: `bytes=${grp.start}-${grp.end}`,
        },
        redirect: "follow",
      });
      if (!resp.ok && resp.status !== 206) {
        throw new Error(`Shard batch fetch failed (${resp.status})`);
      }
      const buf = new Uint8Array(await resp.arrayBuffer());
      await Promise.all(
        grp.items.map(async (it) => {
          const rel = it.off - grp.start;
          const slice = buf.subarray(rel, rel + it.len);
          if (budget.left > 8) {
            budget.left -= 1;
            const reqKey = new Request(CACHE_NS + encodeURIComponent(`shard:${ver}:${it.key}`));
            await cache.put(
              reqKey,
              new Response(slice, {
                status: 200,
                headers: {
                  "Content-Type": "application/octet-stream",
                  "Cache-Control": "public, max-age=86400",
                },
              })
            );
          }
          result.set(it.key, JSON.parse(await inflateZlib(slice)));
        })
      );
    })
  );

  return result;
}

async function getCollectionsMap(env, dir) {
  const ver = (dir.bin_sha256 || "v1").slice(0, 12);
  if (MEM_COLLECTIONS && MEM_COLLECTIONS.ver === ver) {
    return MEM_COLLECTIONS.value;
  }
  const cols = (await getShard(env, dir, "collections")) || [];
  const map = new Map();
  for (const c of cols) {
    map.set(c[0], { collection_id: c[0], slug: c[1] || null, name: c[2], icon_count: c[3] });
  }
  const value = { list: cols, map };
  MEM_COLLECTIONS = { ver, value };
  return value;
}

function tupleToIcon(t, colMap, publicOrigin = DEFAULT_PUBLIC_ORIGIN) {
  const cid = t[5] || null;
  const col = cid ? colMap.get(cid) : null;
  const origin = publicOrigin.replace(/\/+$/, "");
  return {
    id: t[0],
    title: t[1],
    slug: t[2],
    author: t[3] || null,
    license: t[4] || null,
    collection_id: cid,
    collection_slug: col?.slug || null,
    collection_name: col?.name || null,
    tags: [],
    style: t[6] || "unknown",
    view_box: t[7] || null,
    width: null,
    height: null,
    element_count: 0,
    colors: [],
    color_count: t[8] || 0,
    is_multicolor: (t[8] || 0) > 1,
    byte_size: t[9] || 0,
    preview_url: `${origin}/s/${t[0]}/${t[2]}`,
    svg_url: `${origin}/api/icons/${t[0]}/svg`,
    _off: t[10],
    _len: t[11],
  };
}

function stripInternal(icon) {
  const { _off, _len, ...pub } = icon;
  return pub;
}

async function fetchIconTuplesByIds(env, dir, ids, budget = { left: 32 }) {
  const shardSize = dir.meta_shard_size || 1000;
  const keys = [...new Set(ids.map((id) => `m/${Math.floor(id / shardSize)}`))];
  const shardMap = await getShardsBatch(env, dir, keys, budget);

  const byId = new Map();
  for (const rows of shardMap.values()) {
    for (const r of rows) {
      byId.set(r[0], r);
    }
  }
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

async function fetchSvgsForIcons(env, dir, icons, maxGroups = 16) {
  const base = releaseBase(env);
  const valid = icons.filter((ic) => ic._len > 0);
  if (valid.length === 0) return new Map();

  const sorted = [...valid].sort((a, b) => a._off - b._off);
  const groups = [];
  let cur = [sorted[0]];
  let gStart = sorted[0]._off;
  let gEnd = sorted[0]._off + sorted[0]._len;

  for (let i = 1; i < sorted.length; i++) {
    const it = sorted[i];
    if (it._off - gEnd <= 262144 && it._off + it._len - gStart <= 1048576) {
      cur.push(it);
      gEnd = Math.max(gEnd, it._off + it._len);
    } else {
      groups.push({ items: cur, start: gStart, end: gEnd - 1 });
      cur = [it];
      gStart = it._off;
      gEnd = it._off + it._len;
    }
  }
  groups.push({ items: cur, start: gStart, end: gEnd - 1 });

  const svgsUrl = await resolveReleaseAssetUrl(base, "svgs.bin");
  const svgMap = new Map();
  await Promise.all(
    groups.slice(0, maxGroups).map(async (grp) => {
      const resp = await fetch(svgsUrl, {
        headers: {
          "User-Agent": "svg-icon-library-cf-worker/2.5",
          Range: `bytes=${grp.start}-${grp.end}`,
        },
        redirect: "follow",
      });
      if (!resp.ok && resp.status !== 206) {
        throw new Error(`SVG batch fetch failed (${resp.status})`);
      }
      const buf = new Uint8Array(await resp.arrayBuffer());
      await Promise.all(
        grp.items.map(async (it) => {
          const rel = it._off - grp.start;
          const slice = buf.subarray(rel, rel + it._len);
          const text = await inflateZlib(slice);
          svgMap.set(it.id, text);
        })
      );
    })
  );
  return svgMap;
}

function applySvgTransforms(svgText, { width, height, currentColor, color }) {
  let out = svgText;
  if (currentColor) {
    out = out.replace(
      /((?:fill|stroke|stop-color)\s*(?:=\s*["']|:\s*))(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))\b/gi,
      "$1currentColor"
    );
  } else if (color) {
    out = out.replace(
      /((?:fill|stroke|stop-color)\s*(?:=\s*["']|:\s*))(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))\b/gi,
      `$1${color}`
    );
  }
  if (width || height) {
    out = out.replace(/<svg\b([^>]*)>/i, (_, attrs) => {
      let a = attrs;
      // Remove conflicting inline style width/height (e.g. style="width: 1em;height: 1em;")
      a = a.replace(/\bstyle\s*=\s*(["'])([^"']*)\1/i, (_m, q, styleBody) => {
        const cleaned = styleBody
          .split(";")
          .map((s) => s.trim())
          .filter((s) => {
            if (!s) return false;
            if (width && /^width\s*:/i.test(s)) return false;
            if (height && /^height\s*:/i.test(s)) return false;
            return true;
          })
          .join("; ");
        return cleaned ? `style=${q}${cleaned}${q}` : "";
      });
      if (width) {
        if (/\bwidth\s*=/i.test(a)) {
          a = a.replace(/\bwidth\s*=\s*["'][^"']*["']/i, `width="${width}"`);
        } else {
          a += ` width="${width}"`;
        }
      }
      if (height) {
        if (/\bheight\s*=/i.test(a)) {
          a = a.replace(/\bheight\s*=\s*["'][^"']*["']/i, `height="${height}"`);
        } else {
          a += ` height="${height}"`;
        }
      }
      return `<svg${a}>`;
    });
  }
  return out;
}

// ── Search & Query Engine ─────────────────────────────────────────────────────

async function searchIcons(
  env,
  {
    q = "",
    style = "",
    license = "",
    collection = "",
    collectionId = null,
    limit = 48,
    offset = 0,
    includeSvg = true,
    publicOrigin = DEFAULT_PUBLIC_ORIGIN,
  }
) {
  const dir = await getDirectory(env);
  const { map: colMap, list: colList } = await getCollectionsMap(env, dir);
  const safeLimit = Math.min(Math.max(Number(limit) || 48, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const budget = { left: 30 };

  let candidateIds = null;
  let isCollectionScoped = false;

  // Collection filter
  if (collectionId != null) {
    isCollectionScoped = true;
    const cBucket = await getShard(env, dir, `c/${collectionId % (dir.col_buckets || 256)}`);
    candidateIds = (cBucket && cBucket[String(collectionId)]) || [];
  } else if (collection) {
    isCollectionScoped = true;
    const qCol = collection.toLowerCase();
    const matchedCols = colList
      .filter((c) => c[1].toLowerCase() === qCol || c[2].toLowerCase().includes(qCol))
      .slice(0, 6);
    const idSet = new Set();
    const bucketKeys = matchedCols.map((c) => `c/${c[0] % (dir.col_buckets || 256)}`);
    const bMap = await getShardsBatch(env, dir, bucketKeys, budget);
    for (const c of matchedCols) {
      const b = bMap.get(`c/${c[0] % (dir.col_buckets || 256)}`);
      for (const id of (b && b[String(c[0])]) || []) {
        idSet.add(id);
      }
    }
    candidateIds = [...idSet];
  }

  // Full-text inverted index query (skip global truncated postings when scoped to a collection -> direct match!)
  const tokens = tokenize(q);
  const hasStyle = Boolean(style && style.toLowerCase() !== "any");
  const hasLicense = Boolean(license && license.toLowerCase() !== "any");
  const hasCollectionTextQuery = isCollectionScoped && tokens.length > 0;

  if (tokens.length > 0 && !isCollectionScoped) {
    const numBuckets = dir.token_buckets || 512;
    const allLookupTerms = new Set();
    for (const tok of tokens) {
      allLookupTerms.add(tok);
      for (const s of singularCandidates(tok)) allLookupTerms.add(s);
    }
    const bucketKeys = [...new Set([...allLookupTerms].map((t) => `t/${fnv1a32(t) % numBuckets}`))];
    const loadedBuckets = await getShardsBatch(env, dir, bucketKeys, budget);

    const postingsPerToken = tokens.map((tok) => {
      const exactBucket = loadedBuckets.get(`t/${fnv1a32(tok) % numBuckets}`) || {};
      const merged = [];
      const seen = new Set();
      const addAll = (arr) => {
        if (!arr) return;
        for (const id of arr) {
          if (!seen.has(id)) {
            seen.add(id);
            merged.push(id);
          }
        }
      };

      addAll(exactBucket[tok]);

      if (merged.length < 100) {
        for (const sg of singularCandidates(tok)) {
          const sgBucket = loadedBuckets.get(`t/${fnv1a32(sg) % numBuckets}`) || {};
          addAll(sgBucket[sg]);
        }
      }

      if (merged.length === 0) {
        for (const [k, ids] of Object.entries(exactBucket)) {
          if (k.startsWith(tok)) {
            addAll(ids);
            if (merged.length >= 600) break;
          }
        }
      }
      return merged;
    });

    const sortedLists = [...postingsPerToken].sort((a, b) => a.length - b.length);
    let matched = sortedLists[0] || [];
    for (let i = 1; i < sortedLists.length && matched.length > 0; i++) {
      const s = new Set(sortedLists[i]);
      matched = matched.filter((id) => s.has(id));
    }
    candidateIds = matched;
  }

  const hasSecondaryFilter = hasStyle || hasLicense || hasCollectionTextQuery;

  // Unfiltered browse
  if (candidateIds === null && !hasSecondaryFilter) {
    const latestIds = (await getShard(env, dir, "latest_ids")) || [];
    let pageIds;
    if (safeOffset + safeLimit <= latestIds.length) {
      pageIds = latestIds.slice(safeOffset, safeOffset + safeLimit);
    } else {
      const shardIds = dir.meta_shard_ids || [];
      const approxIdx = Math.min(shardIds.length - 1, Math.floor(safeOffset / 1000));
      const shardRows = (await getShard(env, dir, `m/${shardIds[approxIdx]}`)) || [];
      const localOff = safeOffset % 1000;
      pageIds = shardRows.slice(localOff, localOff + safeLimit).map((r) => r[0]);
    }
    const tuples = await fetchIconTuplesByIds(env, dir, pageIds);
    const icons = tuples.map((t) => tupleToIcon(t, colMap, publicOrigin));
    if (includeSvg && icons.length > 0) {
      const svgMap = await fetchSvgsForIcons(env, dir, icons);
      for (const ic of icons) ic.svg = svgMap.get(ic.id) || "";
    }
    return {
      icons: icons.map(stripInternal),
      total: dir.total_icons,
      limit: safeLimit,
      offset: safeOffset,
      has_more: safeOffset + icons.length < dir.total_icons,
    };
  }

  if (candidateIds === null) {
    candidateIds = (await getShard(env, dir, "latest_ids")) || [];
  }

  // Fast path without secondary filter: fetch exact page IDs only (uses Range coalescing)
  if (!hasSecondaryFilter) {
    const pageIds = candidateIds.slice(safeOffset, safeOffset + safeLimit);
    const tuples = await fetchIconTuplesByIds(env, dir, pageIds);
    const icons = tuples.map((t) => tupleToIcon(t, colMap, publicOrigin));
    if (includeSvg && icons.length > 0) {
      const svgMap = await fetchSvgsForIcons(env, dir, icons);
      for (const ic of icons) ic.svg = svgMap.get(ic.id) || "";
    }
    return {
      icons: icons.map(stripInternal),
      total: candidateIds.length,
      limit: safeLimit,
      offset: safeOffset,
      has_more: safeOffset + icons.length < candidateIds.length,
    };
  }

  // Subrequest-safe secondary filtering (style / license / collection text search)
  const shardSize = dir.meta_shard_size || 1000;
  const byShard = new Map();
  for (const id of candidateIds) {
    const sid = Math.floor(id / shardSize);
    if (!byShard.has(sid)) byShard.set(sid, []);
    byShard.get(sid).push(id);
  }
  const byDensity = [...byShard.entries()].sort((a, b) => b[1].length - a[1].length);
  const byNewest = [...byShard.entries()].sort((a, b) => b[0] - a[0]);
  const rankedShards = [];
  const pickedShardIds = new Set();
  const maxLen = Math.max(byDensity.length, byNewest.length);
  for (let i = 0; i < maxLen && rankedShards.length < 18; i++) {
    if (i < byNewest.length && !pickedShardIds.has(byNewest[i][0])) {
      pickedShardIds.add(byNewest[i][0]);
      rankedShards.push(byNewest[i]);
    }
    if (rankedShards.length < 18 && i < byDensity.length && !pickedShardIds.has(byDensity[i][0])) {
      pickedShardIds.add(byDensity[i][0]);
      rankedShards.push(byDensity[i]);
    }
  }

  const sLow = style.toLowerCase();
  const lLow = license.toLowerCase();
  const matchedIcons = [];
  const targetCount = safeOffset + safeLimit;

  for (let i = 0; i < rankedShards.length && matchedIcons.length < targetCount && budget.left > 4; i += 6) {
    const chunk = rankedShards.slice(i, i + 6);
    const shardKeys = chunk.map(([sid]) => `m/${sid}`);
    const loaded = await getShardsBatch(env, dir, shardKeys, budget);

    for (const [sid, wantedIds] of chunk) {
      const rows = loaded.get(`m/${sid}`);
      if (!rows) continue;
      const wantedSet = new Set(wantedIds);
      for (const r of rows) {
        if (!wantedSet.has(r[0])) continue;
        if (hasCollectionTextQuery) {
          const hay = `${r[1]} ${r[2]}`.toLowerCase();
          if (!tokens.every((t) => hay.includes(t) || singularCandidates(t).some((sg) => hay.includes(sg)))) {
            continue;
          }
        }
        if (hasStyle && (r[6] || "").toLowerCase() !== sLow) continue;
        if (hasLicense && (r[4] || "").toLowerCase() !== lLow) continue;
        matchedIcons.push(tupleToIcon(r, colMap, publicOrigin));
      }
    }
  }

  const pageIcons = matchedIcons.slice(safeOffset, safeOffset + safeLimit);
  if (includeSvg && pageIcons.length > 0) {
    const svgMap = await fetchSvgsForIcons(env, dir, pageIcons);
    for (const ic of pageIcons) ic.svg = svgMap.get(ic.id) || "";
  }

  return {
    icons: pageIcons.map(stripInternal),
    total: matchedIcons.length,
    limit: safeLimit,
    offset: safeOffset,
    has_more: safeOffset + pageIcons.length < matchedIcons.length,
  };
}

async function getIconById(env, id, opts = {}, publicOrigin = DEFAULT_PUBLIC_ORIGIN) {
  const dir = await getDirectory(env);
  const { map: colMap } = await getCollectionsMap(env, dir);
  const tuples = await fetchIconTuplesByIds(env, dir, [Number(id)]);
  if (!tuples.length) return null;
  const icon = tupleToIcon(tuples[0], colMap, publicOrigin);
  const svgMap = await fetchSvgsForIcons(env, dir, [icon]);
  const rawSvg = svgMap.get(icon.id) || "";
  icon.svg = applySvgTransforms(rawSvg, opts);
  return stripInternal(icon);
}

async function listCollections(env, q = "", limit = 40, offset = 0, includeSampleSvg = false) {
  const dir = await getDirectory(env);
  const { list } = await getCollectionsMap(env, dir);
  const qLow = q.trim().toLowerCase();
  const filtered = qLow
    ? list.filter((c) => c[2].toLowerCase().includes(qLow) || c[1].toLowerCase().includes(qLow))
    : list;
  const safeLimit = Math.min(Math.max(Number(limit) || 40, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const page = filtered.slice(safeOffset, safeOffset + safeLimit).map((c) => ({
    collection_id: c[0],
    slug: c[1] || null,
    name: c[2],
    icon_count: c[3],
  }));

  if (includeSampleSvg && page.length > 0) {
    const budget = { left: 36 };
    const colBuckets = dir.col_buckets || 256;
    const uniqueKeys = [...new Set(page.map((c) => `c/${c.collection_id % colBuckets}`))];
    const loaded = await getShardsBatch(env, dir, uniqueKeys, budget);
    const sampleIds = [];
    const colToSample = new Map();
    for (const col of page) {
      const ids = loaded.get(`c/${col.collection_id % colBuckets}`)?.[String(col.collection_id)];
      if (ids && ids.length > 0) {
        sampleIds.push(ids[0]);
        colToSample.set(col.collection_id, ids[0]);
      }
    }
    if (sampleIds.length > 0 && budget.left > 4) {
      const tuples = await fetchIconTuplesByIds(env, dir, sampleIds, budget);
      const icons = tuples.map((t) => tupleToIcon(t, new Map()));
      const maxSvgGroups = Math.max(1, Math.min(16, budget.left - 2));
      const svgMap = budget.left > 3 ? await fetchSvgsForIcons(env, dir, icons, maxSvgGroups) : new Map();
      for (const col of page) {
        const sid = colToSample.get(col.collection_id);
        col.sample_svg = sid ? svgMap.get(sid) || "" : "";
      }
    }
  }

  return {
    collections: page,
    total: filtered.length,
    limit: safeLimit,
    offset: safeOffset,
    has_more: safeOffset + page.length < filtered.length,
  };
}

// ── MCP JSON-RPC 2.0 Dispatcher ───────────────────────────────────────────────

async function dispatchMcp(env, msg, publicOrigin = DEFAULT_PUBLIC_ORIGIN) {
  const method = msg?.method;
  const reqId = msg?.id;
  const params = msg?.params || {};
  if (reqId === undefined || reqId === null) return null;

  try {
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id: reqId,
        result: {
          protocolVersion: params.protocolVersion || PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      };
    }
    if (method === "ping") {
      return { jsonrpc: "2.0", id: reqId, result: {} };
    }
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id: reqId, result: { tools: TOOLS_SPEC } };
    }
    if (method === "tools/call") {
      const name = params.name;
      const args = params.arguments || {};
      let out;

      if (name === "search_icons") {
        const res = await searchIcons(env, {
          q: String(args.query || ""),
          style: String(args.style || ""),
          license: String(args.license || ""),
          collection: String(args.collection || ""),
          limit: Math.min(Math.max(Number(args.limit) || 15, 1), 50),
          offset: 0,
          includeSvg: false,
          publicOrigin,
        });
        out = {
          query: String(args.query || ""),
          count: res.icons.length,
          total_matches: res.total,
          icons: res.icons,
        };
      } else if (name === "get_icon") {
        const icon = await getIconById(
          env,
          Number(args.id),
          {
            width: args.width,
            height: args.height,
            currentColor: Boolean(args.current_color),
            color: args.color,
          },
          publicOrigin
        );
        out = icon || { error: `Icon #${args.id} not found` };
      } else if (name === "list_collections") {
        out = await listCollections(
          env,
          String(args.query || ""),
          Number(args.limit) || 25,
          Number(args.offset) || 0,
          false
        );
      } else if (name === "get_collection_icons") {
        const cid = Number(args.collection_id);
        const dir = await getDirectory(env);
        const { map: colMap } = await getCollectionsMap(env, dir);
        const col = colMap.get(cid);
        if (!col) {
          out = { error: `Collection #${cid} not found` };
        } else {
          const res = await searchIcons(env, {
            collectionId: cid,
            limit: Math.min(Math.max(Number(args.limit) || 40, 1), 100),
            offset: Number(args.offset) || 0,
            includeSvg: false,
            publicOrigin,
          });
          out = { collection: col, offset: res.offset, icons: res.icons };
        }
      } else if (name === "library_status") {
        const dir = await getDirectory(env, Boolean(args.sync_now));
        const stats = await getShard(env, dir, "stats");
        out = {
          ...stats,
          hosting: "cloudflare-workers",
          synced_now: Boolean(args.sync_now),
        };
      } else {
        return {
          jsonrpc: "2.0",
          id: reqId,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        };
      }

      return {
        jsonrpc: "2.0",
        id: reqId,
        result: {
          content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
          isError: Boolean(out && typeof out === "object" && "error" in out && Object.keys(out).length === 1),
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id: reqId,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id: reqId,
      result: {
        content: [{ type: "text", text: JSON.stringify({ error: String(err?.message || err) }) }],
        isError: true,
      },
    };
  }
}

// ── Static Studio Asset Proxy (Edge Cached) ───────────────────────────────────

async function serveStudioAsset(env, filename, contentType, ttl = 86400, immutable = false) {
  const memKey = `studio:${filename}`;
  let bytes = immutable ? MEM_ASSETS.get(memKey) : null;
  if (!bytes) {
    const base = releaseBase(env);
    bytes = await cachedFetchBytes(memKey, `${base}/${filename}`, {}, ttl);
    if (immutable && bytes.byteLength <= 2_000_000) {
      setBoundedMap(MEM_ASSETS, memKey, bytes, 12);
    }
  }
  const cc = immutable
    ? `public, max-age=${ttl}, immutable`
    : `public, max-age=${ttl}, stale-while-revalidate=3600`;
  return new Response(bytes, {
    status: 200,
    headers: corsHeaders({
      "Content-Type": contentType,
      "Cache-Control": cc,
    }),
  });
}

// ── Main Worker Fetch Handler ─────────────────────────────────────────────────

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();
    const publicOrigin = url.origin || DEFAULT_PUBLIC_ORIGIN;

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    try {
      // 1. Streamable HTTP MCP Endpoint (/mcp) — strict MCP 2025-03-26 compliance
      if (path === "/mcp" || path === "/api/mcp") {
        if (method === "DELETE") {
          return new Response(null, { status: 204, headers: corsHeaders() });
        }
        if (method === "GET") {
          const accept = request.headers.get("Accept") || "";
          // Per MCP 2025-03-26 Streamable HTTP spec: return 405 if server doesn't offer SSE on GET /mcp
          if (accept.includes("text/event-stream")) {
            return new Response(null, {
              status: 405,
              headers: corsHeaders({ Allow: "POST, DELETE, OPTIONS" }),
            });
          }
          return jsonResponse({
            name: SERVER_INFO.name,
            version: SERVER_INFO.version,
            hosting: "cloudflare-workers",
            transport: "streamable-http",
            endpoint: "/mcp",
            tools: TOOLS_SPEC.map((t) => t.name),
          });
        }
        if (method === "POST") {
          let payload;
          try {
            payload = await request.json();
          } catch {
            return jsonResponse(
              { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
              400
            );
          }
          const sid = request.headers.get("Mcp-Session-Id") || crypto.randomUUID();
          const hdrs = { "Mcp-Session-Id": sid };

          if (Array.isArray(payload)) {
            const results = (
              await Promise.all(payload.map((m) => dispatchMcp(env, m, publicOrigin)))
            ).filter((r) => r !== null);
            if (results.length === 0) {
              return new Response(null, { status: 202, headers: corsHeaders(hdrs) });
            }
            return jsonResponse(results, 200, hdrs);
          }

          const result = await dispatchMcp(env, payload, publicOrigin);
          if (result === null) {
            return new Response(null, { status: 202, headers: corsHeaders(hdrs) });
          }
          return jsonResponse(result, 200, hdrs);
        }
      }

      // 2. Health Check
      if (path === "/health" || path === "/api/health") {
        const dir = await getDirectory(env);
        const stats = await getShard(env, dir, "stats");
        return jsonResponse({ status: "ready", hosting: "cloudflare-workers", ...stats });
      }

      // Edge HTTP Response Cache for cacheable GET endpoints & CDN assets
      const isCacheableGet =
        method === "GET" &&
        path !== "/api/icons/random";
      const edgeCache = caches.default;
      const edgeReqKey = isCacheableGet
        ? new Request(CACHE_NS + "http:" + url.origin + path + url.search)
        : null;
      if (edgeReqKey) {
        const cachedResp = await edgeCache.match(edgeReqKey);
        if (cachedResp) {
          return cachedResp;
        }
      }
      const cacheAndReturn = (resp) => {
        if (edgeReqKey && resp.status === 200) {
          ctx?.waitUntil?.(edgeCache.put(edgeReqKey, resp.clone()));
        }
        return resp;
      };

      // 3. Studio REST API
      if (path === "/api/stats") {
        const dir = await getDirectory(env);
        const stats = await getShard(env, dir, "stats");
        return cacheAndReturn(
          jsonResponse(stats, 200, { "Cache-Control": "public, max-age=300, stale-while-revalidate=3600" })
        );
      }

      if (path === "/api/licenses") {
        const dir = await getDirectory(env);
        const licenses = (await getShard(env, dir, "licenses")) || [];
        return cacheAndReturn(
          jsonResponse({ licenses }, 200, { "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" })
        );
      }

      if (path === "/api/icons") {
        const q = url.searchParams.get("q") || "";
        const license = url.searchParams.get("license") || "";
        const style = url.searchParams.get("style") || "";
        const cidRaw = url.searchParams.get("collection_id") || "";
        const includeSvg = url.searchParams.get("include_svg") !== "0";
        const limit = Number(url.searchParams.get("limit") || "48");
        const offset = Number(url.searchParams.get("offset") || "0");
        const collectionId = /^\d+$/.test(cidRaw) ? Number(cidRaw) : null;
        const res = await searchIcons(env, {
          q,
          style,
          license,
          collectionId,
          limit,
          offset,
          includeSvg,
          publicOrigin,
        });
        return cacheAndReturn(
          jsonResponse(res, 200, { "Cache-Control": "public, max-age=300, stale-while-revalidate=3600" })
        );
      }

      if (path === "/api/icons/random") {
        const dir = await getDirectory(env);
        const shardIds = dir.meta_shard_ids || [];
        const randBytes = new Uint32Array(2);
        crypto.getRandomValues(randBytes);
        const pickedShard = shardIds[randBytes[0] % shardIds.length];
        const rows = (await getShard(env, dir, `m/${pickedShard}`)) || [];
        if (!rows.length) return jsonResponse({ error: "No icons" }, 404);
        const picked = rows[randBytes[1] % rows.length];
        const icon = await getIconById(env, picked[0], {}, publicOrigin);
        return jsonResponse({ icon });
      }

      const mSvg = path.match(/^\/api\/icons\/(\d+)\/svg$/);
      if (mSvg) {
        const icon = await getIconById(env, Number(mSvg[1]), {}, publicOrigin);
        if (!icon) return new Response("Icon not found", { status: 404, headers: corsHeaders() });
        return cacheAndReturn(
          new Response(icon.svg || "", {
            status: 200,
            headers: corsHeaders({
              "Content-Type": "image/svg+xml; charset=utf-8",
              "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
            }),
          })
        );
      }

      const mIcon = path.match(/^\/api\/icons\/(\d+)$/);
      if (mIcon) {
        if (method === "PUT") {
          return jsonResponse(
            { error: "Cloudflare hosted studio is read-only; download edited SVG locally." },
            403
          );
        }
        const icon = await getIconById(env, Number(mIcon[1]), {}, publicOrigin);
        if (!icon) return jsonResponse({ error: "Icon not found" }, 404);
        return cacheAndReturn(
          jsonResponse({ icon }, 200, { "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" })
        );
      }

      if (path === "/api/collections") {
        const q = url.searchParams.get("q") || "";
        const limit = Number(url.searchParams.get("limit") || "40");
        const offset = Number(url.searchParams.get("offset") || "0");
        const includeSvg = url.searchParams.get("include_svg") !== "0";
        const res = await listCollections(env, q, limit, offset, includeSvg);
        return cacheAndReturn(
          jsonResponse(res, 200, { "Cache-Control": "public, max-age=300, stale-while-revalidate=3600" })
        );
      }

      const mCol = path.match(/^\/api\/collections\/(\d+)$/);
      if (mCol) {
        const dir = await getDirectory(env);
        const { map: colMap } = await getCollectionsMap(env, dir);
        const col = colMap.get(Number(mCol[1]));
        if (!col) return jsonResponse({ error: "Collection not found" }, 404);
        return cacheAndReturn(
          jsonResponse({ collection: col }, 200, {
            "Cache-Control": "public, max-age=600, stale-while-revalidate=3600",
          })
        );
      }

      // 4. Built SVGViewer Studio Assets (/assets/*)
      const mAsset = path.match(/^\/assets\/([a-zA-Z0-9._-]+)$/);
      if (mAsset) {
        const fname = mAsset[1];
        const ct = fname.endsWith(".css")
          ? "text/css; charset=utf-8"
          : fname.endsWith(".js")
            ? "application/javascript; charset=utf-8"
            : fname.endsWith(".svg")
              ? "image/svg+xml; charset=utf-8"
              : "application/octet-stream";
        return cacheAndReturn(await serveStudioAsset(env, fname, ct, 31536000, true));
      }

      // 5. SPA Routes (/, /s/:id/:slug, etc.)
      if (method === "GET") {
        return cacheAndReturn(
          await serveStudioAsset(env, "studio-index.html", "text/html; charset=utf-8", 60, false)
        );
      }

      return jsonResponse({ error: `Not found: ${path}` }, 404);
    } catch (err) {
      return jsonResponse({ error: String(err?.message || err) }, 500);
    }
  },
};
