import { parseBillQueryParam } from "../../../../shared/bill-id";
import { ogCardImagePath, ogCardVersion } from "../../../../shared/og-card";
import type { Env } from "../config";
import { buildOgCardHtml } from "./og-card-html";
import { edgeCache, lookupBill } from "../storage/bill";
import { ogCardModelFromItem } from "./og-card-model";
import type { OgRenderer } from "./og-render";

export const OG_IMAGE_CACHE_CONTROL = "public, max-age=86400, s-maxage=604800, immutable";
export const OG_IMAGE_FALLBACK_CACHE_CONTROL = "public, max-age=300";

const OG_IMAGE_LIVE_TIMEOUT_MS = 8_000;

const OG_PATH_RE = /^\/og\/bill\/([^/]+)\.png$/;

/** 1×1 transparent PNG so crawlers never receive HTML when assets are missing. */
const TRANSPARENT_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

export type OgImageRouteDeps = {
  render?: OgRenderer;
  lookup?: typeof lookupBill;
  cache?: Cache;
};

function plainText(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function fallbackHeaders(): Headers {
  const headers = new Headers();
  headers.set("content-type", "image/png");
  headers.set("cache-control", OG_IMAGE_FALLBACK_CACHE_CONTROL);
  headers.set("x-og-card", "fallback");
  return headers;
}

function transparentPngResponse(): Response {
  return new Response(decodeBase64Bytes(TRANSPARENT_PNG_BASE64), {
    status: 200,
    headers: fallbackHeaders(),
  });
}

async function staticFallbackResponse(env: Env, url: URL): Promise<Response> {
  try {
    const asset = await env.ASSETS?.fetch(new Request(new URL("/og-image.png", url.origin)));
    if (asset?.ok) {
      return new Response(asset.body, { status: 200, headers: fallbackHeaders() });
    }
  } catch {
    // Fall through to the hardcoded pixel — crawlers must still get a PNG.
  }
  return transparentPngResponse();
}

async function defaultRender(html: string): Promise<Response> {
  const { renderOgCardPng } = await import("./og-render");
  return renderOgCardPng(html);
}

/** `/og/bill/<billParam>.png` → billParam (`119-hr-1`), or null. */
export function parseOgImagePath(pathname: string): string | null {
  const match = OG_PATH_RE.exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/**
 * Cache key built from what the card actually depends on — the bill and the
 * server-computed content version — never from the request's own query
 * string. Junk or attacker-varied params therefore collapse onto one cached
 * render instead of forcing a fresh satori pass each time.
 */
export function ogImageCacheKey(
  origin: string,
  bill: { congress: number; type: string; number: number },
  version: string
): Request {
  return new Request(new URL(ogCardImagePath(bill, { version }), origin), { method: "GET" });
}

/**
 * GET `/og/bill/:bill.png` — rendered tally card, Cache API, static PNG fallback.
 * The bill is looked up before the cache lookup so the key can
 * carry the real content version; only the WASM render is behind the cache.
 */
export async function handleOgImageRoute(params: {
  request: Request;
  env: Env;
  url: URL;
  ctx?: Pick<ExecutionContext, "waitUntil">;
  deps?: OgImageRouteDeps;
}): Promise<Response> {
  const { request, env, url, ctx, deps } = params;
  if (request.method !== "GET") {
    return plainText(405, "Method Not Allowed");
  }

  const billParam = parseOgImagePath(url.pathname);
  const bill = billParam ? parseBillQueryParam(billParam) : null;
  if (!bill) {
    return plainText(404, "Not Found");
  }

  const lookup = deps?.lookup ?? lookupBill;
  const render = deps?.render ?? defaultRender;

  try {
    const found = await lookup(env, bill, { origin: url.origin, liveTimeoutMs: OG_IMAGE_LIVE_TIMEOUT_MS, ctx });
    // Cards are cached for a week, so one that might show an old status is not drawn.
    if (found.status !== "found" || !found.status_checked) {
      return staticFallbackResponse(env, url);
    }
    const model = ogCardModelFromItem(found.item);

    const cache = deps?.cache ?? edgeCache();
    const cacheKey = ogImageCacheKey(url.origin, bill, ogCardVersion(model));
    const cached = cache ? await cache.match(cacheKey) : undefined;
    if (cached) return cached;

    const rendered = await render(buildOgCardHtml(model));
    const response = new Response(rendered.body, {
      status: 200,
      headers: {
        "content-type": "image/png",
        "cache-control": OG_IMAGE_CACHE_CONTROL,
        "x-og-card": "rendered",
      },
    });
    if (cache) {
      const put = cache.put(cacheKey, response.clone());
      if (ctx?.waitUntil) ctx.waitUntil(put);
      else await put;
    }
    return response;
  } catch (err: unknown) {
    console.error("og_image_render_failed", err);
    return staticFallbackResponse(env, url);
  }
}
