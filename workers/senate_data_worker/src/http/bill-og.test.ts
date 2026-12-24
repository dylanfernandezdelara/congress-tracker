import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { SECURITY_HEADERS } from "../../../../shared/security-headers";
import { createMockEnv } from "./test-fixtures";
import {
  acceptPrefersHtml,
  BILL_OG_CACHE_CONTROL,
  escapeHtmlAttr,
  isBillOgDocumentRequest,
  ogFieldsFromItem,
  PRODUCTION_ORIGIN,
  rewriteShareMeta,
  tryRewriteBillOg,
} from "./bill-og";
import type { FeedItem } from "../../../../shared/feed-api-types";
import type { BillLookup } from "../storage/bill";

const lookupBill = vi.hoisted(() => vi.fn<() => Promise<BillLookup>>());
vi.mock("../storage/bill", () => ({ lookupBill }));

const SITE_HTML = readFileSync(
  path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../web/index.html"),
  "utf8"
);

function metaContent(html: string, kind: "property" | "name", key: string): string | null {
  const quoted = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(
    new RegExp(`${kind}="${quoted}"[\\s\\S]*?content="([^"]*)"`, "i")
  );
  return match?.[1] ?? null;
}

function feedItem(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    bill: { congress: 119, type: "HR", number: 4795, title: "A title-only intro" },
    policy_area: null,
    digest: {
      headline: "House passes a permitting package",
      what_it_does: "Speeds energy permits and production.",
      key_points: ["One"],
      terms_explained: [],
    },
    raw_summary_text: null,
    passage_votes: [],
    latest_passage_date: null,
    latest_activity_date: "",
    lifecycle: null,
    ...overrides,
  };
}

function found(item = feedItem(), status_checked = true): BillLookup {
  return { status: "found", item, status_checked };
}

function shellAssets() {
  return {
    fetch: vi.fn(
      async () => new Response(SITE_HTML, { headers: { "content-type": "text/html; charset=utf-8" } })
    ),
  };
}

describe("bill OG rewrite", () => {
  it("treats HTML and empty Accept as document navigations", () => {
    expect(acceptPrefersHtml("text/html,application/xhtml+xml")).toBe(true);
    expect(acceptPrefersHtml("*/*")).toBe(true);
    expect(acceptPrefersHtml(null)).toBe(true);
    expect(acceptPrefersHtml("application/json")).toBe(false);
  });

  it("only rewrites GET SPA shell requests that include bill=", () => {
    const htmlGet = new Request("https://worker.example.com/?bill=119-hr-1", {
      headers: { Accept: "text/html" },
    });
    expect(isBillOgDocumentRequest(htmlGet, new URL(htmlGet.url))).toBe(true);

    const asset = new Request("https://worker.example.com/assets/index.js", {
      headers: { Accept: "text/html" },
    });
    expect(isBillOgDocumentRequest(asset, new URL(asset.url))).toBe(false);

    const home = new Request("https://worker.example.com/", {
      headers: { Accept: "text/html" },
    });
    expect(isBillOgDocumentRequest(home, new URL(home.url))).toBe(false);
  });

  it("escapes HTML attribute values", () => {
    expect(escapeHtmlAttr(`Energy & "jobs" <act>`)).toBe(
      "Energy &amp; &quot;jobs&quot; &lt;act&gt;"
    );
  });

  it("rewrites the production SPA shell including the document title", () => {
    const html = rewriteShareMeta(SITE_HTML, {
      title: 'Permitting & "jobs"',
      description: "Speeds energy permits.",
      url: `${PRODUCTION_ORIGIN}/?bill=119-hr-4795`,
    });
    expect(metaContent(html, "property", "og:title")).toBe("Permitting &amp; &quot;jobs&quot;");
    expect(metaContent(html, "property", "og:description")).toBe("Speeds energy permits.");
    expect(metaContent(html, "property", "og:url")).toBe(`${PRODUCTION_ORIGIN}/?bill=119-hr-4795`);
    expect(metaContent(html, "name", "twitter:title")).toBe("Permitting &amp; &quot;jobs&quot;");
    expect(metaContent(html, "name", "twitter:description")).toBe("Speeds energy permits.");
    expect(html).toContain('rel="canonical" href="https://trackcongress.org/?bill=119-hr-4795"');
    expect(html).toContain("<title>Permitting &amp; &quot;jobs&quot;</title>");
    expect(metaContent(html, "property", "og:image")).toBe("https://trackcongress.org/og-image.png");
    expect(metaContent(html, "property", "og:title")).not.toBe("Track Congress");
    expect(html).not.toContain("<title>Track Congress</title>");
  });

  it("keeps dollar amounts in rewritten meta content", () => {
    const html = rewriteShareMeta(SITE_HTML, {
      title: "Appropriates $10 million",
      description: 'Provides $1 billion and $2.5 million.',
      url: `${PRODUCTION_ORIGIN}/?bill=119-hr-4795`,
    });
    expect(metaContent(html, "property", "og:title")).toBe("Appropriates $10 million");
    expect(metaContent(html, "property", "og:description")).toBe(
      "Provides $1 billion and $2.5 million."
    );
    expect(html).toContain("<title>Appropriates $10 million</title>");
    expect(html).not.toContain('content="<meta');
  });

  it("throws when the shell is missing a share tag", () => {
    expect(() =>
      rewriteShareMeta("<html><head></head></html>", {
        title: "Energy",
        description: "Permits",
        url: `${PRODUCTION_ORIGIN}/?bill=119-hr-1`,
      })
    ).toThrow(/missed tags/);
  });

  it("builds OG fields from the summary, or from the title alone", () => {
    expect(ogFieldsFromItem(feedItem())).toEqual({
      title: "House passes a permitting package",
      description: "Speeds energy permits and production.",
      url: `${PRODUCTION_ORIGIN}/?bill=119-hr-4795`,
    });
    expect(ogFieldsFromItem(feedItem({ digest: null }))).toMatchObject({
      title: "A title-only intro",
      description: "A title-only intro",
    });
  });

  it("rewrites the SPA shell when the bill is found", async () => {
    lookupBill.mockResolvedValue(found());
    const ASSETS = {
      fetch: vi.fn(async () => new Response(SITE_HTML, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "X-Robots-Tag": "noindex",
        },
      })),
    };
    const env = createMockEnv({ ASSETS });
    const response = await tryRewriteBillOg(
      new Request("https://worker.example.com/?bill=119-hr-4795", {
        headers: { Accept: "text/html" },
      }),
      env as never
    );
    expect(response).not.toBeNull();
    const html = await response!.text();
    expect(metaContent(html, "property", "og:title")).toBe("House passes a permitting package");
    expect(metaContent(html, "property", "og:description")).toBe(
      "Speeds energy permits and production."
    );
    expect(response!.headers.get("cache-control")).toBe(BILL_OG_CACHE_CONTROL);
    expect(response!.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(response!.headers.get("Content-Security-Policy")).toBe(
      SECURITY_HEADERS["Content-Security-Policy"]
    );
    expect(response!.headers.get("X-Content-Type-Options")).toBe(
      SECURITY_HEADERS["X-Content-Type-Options"]
    );
    expect(ASSETS.fetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["no such bill", async (): Promise<BillLookup> => ({ status: "not_found" })],
    ["Congress.gov did not answer", async (): Promise<BillLookup> => ({ status: "unavailable" })],
    ["the lookup failed", async () => { throw new Error("D1 down"); }],
  ])("serves the static shell: %s", async (_name, lookup) => {
    lookupBill.mockImplementation(lookup);
    const response = await tryRewriteBillOg(
      new Request("https://worker.example.com/?bill=119-hr-9999", { headers: { Accept: "text/html" } }),
      createMockEnv({ ASSETS: shellAssets() }) as never
    );
    expect(response!.status).toBe(200);
    expect(await response!.text()).toContain('property="og:title" content="Track Congress"');
  });

  it("points og:image at the dynamic card, but keeps the static image when the status could not be checked", async () => {
    lookupBill.mockResolvedValue(found());
    const env = createMockEnv({ ASSETS: shellAssets() });
    const response = await tryRewriteBillOg(
      new Request("https://preview-congress-tracker-api.acct.workers.dev/?bill=119-hr-4795", {
        headers: { Accept: "text/html" },
      }),
      env as never
    );
    const html = await response!.text();
    const image = metaContent(html, "property", "og:image")!;
    expect(image).toMatch(
      /^https:\/\/preview-congress-tracker-api\.acct\.workers\.dev\/og\/bill\/119-hr-4795\.png\?v=[0-9a-f]{8}$/
    );
    expect(metaContent(html, "name", "twitter:image")).toBe(image);
    expect(metaContent(html, "property", "og:image:alt")).toContain("House passes a permitting package");

    lookupBill.mockResolvedValue(found(feedItem(), false));
    const unchecked = await tryRewriteBillOg(
      new Request("https://trackcongress.org/?bill=119-hr-4795", { headers: { Accept: "text/html" } }),
      env as never
    );
    const uncheckedHtml = await unchecked!.text();
    expect(metaContent(uncheckedHtml, "property", "og:title")).toBe("House passes a permitting package");
    expect(metaContent(uncheckedHtml, "property", "og:image")).toBe("https://trackcongress.org/og-image.png");
  });

  it("gives an old quote link the bill's own card and canonical URL", async () => {
    lookupBill.mockResolvedValue(found());
    const response = await tryRewriteBillOg(
      new Request("https://trackcongress.org/?bill=119-hr-4795&quote=abcdefabcdefabcd", {
        headers: { Accept: "text/html" },
      }),
      createMockEnv({ ASSETS: shellAssets() }) as never
    );
    const html = await response!.text();
    expect(metaContent(html, "property", "og:description")).toBe("Speeds energy permits and production.");
    expect(metaContent(html, "property", "og:url")).toBe(`${PRODUCTION_ORIGIN}/?bill=119-hr-4795`);
    expect(metaContent(html, "property", "og:image")).toMatch(
      /^https:\/\/trackcongress\.org\/og\/bill\/119-hr-4795\.png\?v=[0-9a-f]{8}$/
    );
    expect(html).not.toContain("quote=");
  });

  it("does not intercept non-document or non-bill requests", async () => {
    const env = createMockEnv({ ASSETS: { fetch: vi.fn() } });
    await expect(
      tryRewriteBillOg(new Request("https://worker.example.com/"), env as never)
    ).resolves.toBeNull();
    await expect(
      tryRewriteBillOg(
        new Request("https://worker.example.com/?bill=119-hr-1", {
          headers: { Accept: "application/json" },
        }),
        env as never
      )
    ).resolves.toBeNull();
  });
});
