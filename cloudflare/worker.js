/**
 * Cloudflare Worker: 532,494+ SVG Icon Library — Remote HTTPS MCP (/mcp) + Live Studio UI (/)
 *
 * 100% Free Tier (Cloudflare Workers Free + GitHub Releases HTTP 206 Range + Cloudflare Edge Cache).
 * Zero D1 write limits, zero R2 credit card requirement, zero cold-start DB downloads.
 */

const SERVER_INFO = { name: "svg-icon-library-mcp", version: "2.0.0" };
const PROTOCOL_VERSION = "2025-03-26";
const DEFAULT_REPO = "nehalmahamuddev/svg-icon-library-mcp";
const DEFAULT_TAG = "latest";
const CACHE_NS = "https://svg-icon-cache.internal/v2/";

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
    headers: { "User-Agent": "svg-icon-library-cf-worker/2.0", ...headers },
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
  const bytes = await cachedFetchBytes(
    `dir:${base}`,
    `${base}/cf-dir.json`,
    {},
    1800,
    bypassCache
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function getShard(env, dir, key) {
  const entry = dir.entries[key];
  if (!entry) return null;
  const [off, len] = entry;
  const base = releaseBase(env);
  const ver = (dir.bin_sha256 || "v1").slice(0, 12);
  const bytes = await cachedFetchBytes(
    `shard:${ver}:${key}`,
    `${base}/cf-index.bin`,
    { Range: `bytes=${off}-${off + len - 1}` },
    86400
  );
  const jsonText = await inflateZlib(bytes);
  return JSON.parse(jsonText);
}

async function getCollectionsMap(env, dir) {
  const cols = (await getShard(env, dir, "collections")) || [];
  const map = new Map();
  for (const c of cols) {
    map.set(c[0], { collection_id: c[0], slug: c[1] || null, name: c[2], icon_count: c[3] });
  }
  return { list: cols, map };
}

function tupleToIcon(t, colMap) {
  // [id, title, slug, author, license, cid, style, vb, color_count, byte_size, off, slen]
  const cid = t[5] || null;
  const col = cid ? colMap.get(cid) : null;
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
    source_url: `https://www.svgviewer.dev/s/${t[0]}/${t[2]}`,
    _off: t[10],
    _len: t[11],
  };
}

function stripInternal(icon) {
  const { _off, _len, ...pub } = icon;
  return pub;
}

async function fetchIconTuplesByIds(env, dir, ids) {
  const shardSize = dir.meta_shard_size || 1000;
  const neededShards = new Map();
  for (const id of ids) {
    const sid = Math.floor(id / shardSize);
    if (!neededShards.has(sid)) neededShards.set(sid, []);
    neededShards.get(sid).push(id);
  }

  const shardEntries = [...neededShards.keys()];
  const loaded = await Promise.all(
    shardEntries.map(async (sid) => [sid, (await getShard(env, dir, `m/${sid}`)) || []])
  );

  const byId = new Map();
  for (const [, rows] of loaded) {
    for (const r of rows) {
      byId.set(r[0], r);
    }
  }
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

async function fetchSvgsForIcons(env, dir, icons) {
  const base = releaseBase(env);
  const ver = (dir.bin_sha256 || "v1").slice(0, 12);
  const valid = icons.filter((ic) => ic._len > 0);
  if (valid.length === 0) return new Map();

  // Coalesce contiguous/nearby ranges (within 16 KB gap, max 512 KB chunk)
  const sorted = [...valid].sort((a, b) => a._off - b._off);
  const groups = [];
  let cur = [sorted[0]];
  let gStart = sorted[0]._off;
  let gEnd = sorted[0]._off + sorted[0]._len;

  for (let i = 1; i < sorted.length; i++) {
    const it = sorted[i];
    if (it._off - gEnd <= 16384 && it._off + it._len - gStart <= 524288) {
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

  const svgMap = new Map();
  await Promise.all(
    groups.map(async (grp) => {
      const buf = await cachedFetchBytes(
        `svg:${ver}:${grp.start}-${grp.end}`,
        `${base}/svgs.bin`,
        { Range: `bytes=${grp.start}-${grp.end}` },
        86400
      );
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
  { q = "", style = "", license = "", collection = "", collectionId = null, limit = 48, offset = 0, includeSvg = true }
) {
  const dir = await getDirectory(env);
  const { map: colMap, list: colList } = await getCollectionsMap(env, dir);
  const safeLimit = Math.min(Math.max(Number(limit) || 48, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);

  let candidateIds = null;

  // Collection filter
  if (collectionId != null) {
    const cBucket = await getShard(env, dir, `c/${collectionId % (dir.col_buckets || 256)}`);
    candidateIds = (cBucket && cBucket[String(collectionId)]) || [];
  } else if (collection) {
    const qCol = collection.toLowerCase();
    const matchedCols = colList
      .filter((c) => c[1].toLowerCase() === qCol || c[2].toLowerCase().includes(qCol))
      .slice(0, 8);
    const idSet = new Set();
    const buckets = await Promise.all(
      matchedCols.map((c) => getShard(env, dir, `c/${c[0] % (dir.col_buckets || 256)}`))
    );
    matchedCols.forEach((c, idx) => {
      for (const id of (buckets[idx] && buckets[idx][String(c[0])]) || []) {
        idSet.add(id);
      }
    });
    candidateIds = [...idSet];
  }

  // Full-text inverted index query
  const tokens = tokenize(q);
  if (tokens.length > 0) {
    const numBuckets = dir.token_buckets || 512;
    const bucketIds = [...new Set(tokens.map((t) => fnv1a32(t) % numBuckets))];
    const loadedBuckets = new Map();
    await Promise.all(
      bucketIds.map(async (b) => {
        loadedBuckets.set(b, (await getShard(env, dir, `t/${b}`)) || {});
      })
    );

    const postingsPerToken = tokens.map((tok) => {
      const bucket = loadedBuckets.get(fnv1a32(tok) % numBuckets) || {};
      if (bucket[tok]) return bucket[tok];
      // Prefix fallback inside bucket if exact word isn't found
      const prefixMatches = [];
      for (const [k, ids] of Object.entries(bucket)) {
        if (k.startsWith(tok)) {
          for (const id of ids) {
            prefixMatches.push(id);
            if (prefixMatches.length >= 600) break;
          }
        }
        if (prefixMatches.length >= 600) break;
      }
      return prefixMatches;
    });

    // Intersect posting lists (smallest first)
    const sortedLists = [...postingsPerToken].sort((a, b) => a.length - b.length);
    let matched = sortedLists[0] || [];
    for (let i = 1; i < sortedLists.length && matched.length > 0; i++) {
      const s = new Set(sortedLists[i]);
      matched = matched.filter((id) => s.has(id));
    }

    if (candidateIds !== null) {
      const cSet = new Set(candidateIds);
      candidateIds = matched.filter((id) => cSet.has(id));
    } else {
      candidateIds = matched;
    }
  }

  // Unfiltered browse: walk newest meta shards directly!
  const hasSecondaryFilter =
    (style && style.toLowerCase() !== "any") || (license && license.toLowerCase() !== "any");

  if (candidateIds === null && !hasSecondaryFilter) {
    const latestIds = (await getShard(env, dir, "latest_ids")) || [];
    let pageIds;
    if (safeOffset + safeLimit <= latestIds.length) {
      pageIds = latestIds.slice(safeOffset, safeOffset + safeLimit);
    } else {
      // Walk meta_shard_ids for deep pagination
      const shardIds = dir.meta_shard_ids || [];
      const approxIdx = Math.min(shardIds.length - 1, Math.floor(safeOffset / 1000));
      const shardRows = (await getShard(env, dir, `m/${shardIds[approxIdx]}`)) || [];
      const localOff = safeOffset % 1000;
      pageIds = shardRows.slice(localOff, localOff + safeLimit).map((r) => r[0]);
    }
    const tuples = await fetchIconTuplesByIds(env, dir, pageIds);
    const icons = tuples.map((t) => tupleToIcon(t, colMap));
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

  // If only style/license filter without query, sample newest shards
  if (candidateIds === null) {
    candidateIds = (await getShard(env, dir, "latest_ids")) || [];
  }

  // If secondary filters exist, scan up to 400 candidates; otherwise slice exact page
  const fetchWindow = hasSecondaryFilter
    ? candidateIds.slice(0, Math.min(candidateIds.length, 400))
    : candidateIds.slice(safeOffset, safeOffset + safeLimit);

  const tuples = await fetchIconTuplesByIds(env, dir, fetchWindow);
  let filtered = tuples.map((t) => tupleToIcon(t, colMap));

  if (style && style.toLowerCase() !== "any") {
    const sLow = style.toLowerCase();
    filtered = filtered.filter((ic) => (ic.style || "").toLowerCase() === sLow);
  }
  if (license && license.toLowerCase() !== "any") {
    const lLow = license.toLowerCase();
    filtered = filtered.filter((ic) => (ic.license || "").toLowerCase() === lLow);
  }

  const total = hasSecondaryFilter ? filtered.length : candidateIds.length;
  const pageIcons = hasSecondaryFilter
    ? filtered.slice(safeOffset, safeOffset + safeLimit)
    : filtered;

  if (includeSvg && pageIcons.length > 0) {
    const svgMap = await fetchSvgsForIcons(env, dir, pageIcons);
    for (const ic of pageIcons) ic.svg = svgMap.get(ic.id) || "";
  }

  return {
    icons: pageIcons.map(stripInternal),
    total,
    limit: safeLimit,
    offset: safeOffset,
    has_more: safeOffset + pageIcons.length < total,
  };
}

async function getIconById(env, id, opts = {}) {
  const dir = await getDirectory(env);
  const { map: colMap } = await getCollectionsMap(env, dir);
  const tuples = await fetchIconTuplesByIds(env, dir, [Number(id)]);
  if (!tuples.length) return null;
  const icon = tupleToIcon(tuples[0], colMap);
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
    const colBuckets = dir.col_buckets || 256;
    const uniqueBuckets = [...new Set(page.map((c) => c.collection_id % colBuckets))];
    const loaded = new Map();
    await Promise.all(
      uniqueBuckets.map(async (b) => loaded.set(b, (await getShard(env, dir, `c/${b}`)) || {}))
    );
    const sampleIds = [];
    const colToSample = new Map();
    for (const col of page) {
      const ids = loaded.get(col.collection_id % colBuckets)?.[String(col.collection_id)];
      if (ids && ids.length > 0) {
        sampleIds.push(ids[0]);
        colToSample.set(col.collection_id, ids[0]);
      }
    }
    if (sampleIds.length > 0) {
      const tuples = await fetchIconTuplesByIds(env, dir, sampleIds);
      const icons = tuples.map((t) => tupleToIcon(t, new Map()));
      const svgMap = await fetchSvgsForIcons(env, dir, icons);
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

async function dispatchMcp(env, msg) {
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
        });
        out = {
          query: String(args.query || ""),
          count: res.icons.length,
          total_matches: res.total,
          icons: res.icons,
        };
      } else if (name === "get_icon") {
        const icon = await getIconById(env, Number(args.id), {
          width: args.width,
          height: args.height,
          currentColor: Boolean(args.current_color),
          color: args.color,
        });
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

// ── Static Studio Asset Proxy (Edge Cached 24h) ───────────────────────────────

async function serveStudioAsset(env, filename, contentType, ttl = 86400) {
  const base = releaseBase(env);
  const bytes = await cachedFetchBytes(`studio:${filename}`, `${base}/${filename}`, {}, ttl);
  return new Response(bytes, {
    status: 200,
    headers: corsHeaders({
      "Content-Type": contentType,
      "Cache-Control": `public, max-age=${ttl}`,
    }),
  });
}

// ── Main Worker Fetch Handler ─────────────────────────────────────────────────

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method.toUpperCase();

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    try {
      // 1. Streamable HTTP MCP Endpoint (/mcp)
      if (path === "/mcp" || path === "/api/mcp") {
        if (method === "DELETE") {
          return new Response(null, { status: 204, headers: corsHeaders() });
        }
        if (method === "GET") {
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
            const results = (await Promise.all(payload.map((m) => dispatchMcp(env, m)))).filter(
              (r) => r !== null
            );
            if (results.length === 0) {
              return new Response(null, { status: 202, headers: corsHeaders(hdrs) });
            }
            return jsonResponse(results, 200, hdrs);
          }

          const result = await dispatchMcp(env, payload);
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

      // 3. Studio REST API
      if (path === "/api/stats") {
        const dir = await getDirectory(env);
        const stats = await getShard(env, dir, "stats");
        return jsonResponse(stats, 200, { "Cache-Control": "public, max-age=300" });
      }

      if (path === "/api/licenses") {
        const dir = await getDirectory(env);
        const licenses = (await getShard(env, dir, "licenses")) || [];
        return jsonResponse({ licenses }, 200, { "Cache-Control": "public, max-age=3600" });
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
        });
        return jsonResponse(res, 200, { "Cache-Control": "public, max-age=120" });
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
        const icon = await getIconById(env, picked[0]);
        return jsonResponse({ icon });
      }

      const mSvg = path.match(/^\/api\/icons\/(\d+)\/svg$/);
      if (mSvg) {
        const icon = await getIconById(env, Number(mSvg[1]));
        if (!icon) return new Response("Icon not found", { status: 404, headers: corsHeaders() });
        return new Response(icon.svg || "", {
          status: 200,
          headers: corsHeaders({
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": "public, max-age=86400",
          }),
        });
      }

      const mIcon = path.match(/^\/api\/icons\/(\d+)$/);
      if (mIcon) {
        if (method === "PUT") {
          return jsonResponse(
            { error: "Cloudflare hosted studio is read-only; download edited SVG locally." },
            403
          );
        }
        const icon = await getIconById(env, Number(mIcon[1]));
        if (!icon) return jsonResponse({ error: "Icon not found" }, 404);
        return jsonResponse({ icon }, 200, { "Cache-Control": "public, max-age=3600" });
      }

      if (path === "/api/collections") {
        const q = url.searchParams.get("q") || "";
        const limit = Number(url.searchParams.get("limit") || "40");
        const offset = Number(url.searchParams.get("offset") || "0");
        const res = await listCollections(env, q, limit, offset, true);
        return jsonResponse(res, 200, { "Cache-Control": "public, max-age=300" });
      }

      const mCol = path.match(/^\/api\/collections\/(\d+)$/);
      if (mCol) {
        const dir = await getDirectory(env);
        const { map: colMap } = await getCollectionsMap(env, dir);
        const col = colMap.get(Number(mCol[1]));
        if (!col) return jsonResponse({ error: "Collection not found" }, 404);
        return jsonResponse({ collection: col });
      }

      // 4. Built SVGViewer Studio Assets (/assets/*)
      const mAsset = path.match(/^\/assets\/([a-zA-Z0-9._-]+)$/);
      if (mAsset) {
        const fname = mAsset[1];
        const ct = fname.endsWith(".css")
          ? "text/css; charset=utf-8"
          : fname.endsWith(".js")
            ? "application/javascript; charset=utf-8"
            : "application/octet-stream";
        return await serveStudioAsset(env, fname, ct, 86400 * 7);
      }

      // 5. SPA Routes (/, /s/:id/:slug, etc.)
      if (method === "GET") {
        return await serveStudioAsset(env, "studio-index.html", "text/html; charset=utf-8", 3600);
      }

      return jsonResponse({ error: `Not found: ${path}` }, 404);
    } catch (err) {
      return jsonResponse({ error: String(err?.message || err) }, 500);
    }
  },
};
