import { expect, test } from "./fixtures";
import { readFileSync } from "node:fs";
import { renderStaticShell, staticPageMetadata } from "../scripts/prerender-static-routes.mjs";

const shell = readFileSync("index.html", "utf8");

/**
 * Smoke coverage for public routes that had no end-to-end assertions: each
 * route must render with its expected document title and a main landmark.
 * Small sequential batches retain network settling between navigations without
 * charging every route against one cumulative test deadline.
 */
const publicRoutes: Array<{ path: string; titlePart: string }> = [
  { path: "/calendar", titlePart: "Team Calendar" },
  { path: "/videos", titlePart: "Video Hub" },
  { path: "/robots", titlePart: "Our Robots" },
  { path: "/sponsors", titlePart: "Our Sponsors" },
  { path: "/gallery", titlePart: "Photo Gallery" },
  { path: "/outreach", titlePart: "Community Outreach" },
  { path: "/seasons", titlePart: "Team Legacy" },
  { path: "/blog", titlePart: "Blog" },
  { path: "/academy", titlePart: "ARES Academy" },
  { path: "/buzzhex", titlePart: "BUZZHEX" },
  { path: "/arcade", titlePart: "ARES Arcade" },
  { path: "/buzzello", titlePart: "BUZZELLO" },
  { path: "/docs", titlePart: "ARESLib Documentation" },
  { path: "/finance", titlePart: "Financial Transparency Ledger" },
  { path: "/join", titlePart: "Join the Team" },
  { path: "/accessibility", titlePart: "Accessibility" },
];

for (let offset = 0; offset < publicRoutes.length; offset += 5) {
  const batch = publicRoutes.slice(offset, offset + 5);
  test(`public routes ${offset + 1}-${offset + batch.length} render with their titles and a main landmark`, async ({
    page,
    context,
  }) => {
    // Vite preview has no Firebase Hosting /api rewrite. Keep this rendering
    // smoke test deterministic and leave backend behavior to API integration
    // tests instead of allowing WebKit to reject preview-server requests.
    // Context-level routing also covers requests issued while WebKit replaces
    // the document during rapid sequential navigations. Page-level routing can
    // briefly detach with the old document and let a preview-only /api request
    // escape to Vite, where no Firebase Hosting rewrite exists.
    await context.route(/\/api\//, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          events: [],
          videos: [],
          robots: [],
          sponsors: [],
          photos: [],
          outreach: [],
          logs: [],
          seasons: [],
          awards: [],
          posts: [],
          documents: [],
          entries: [],
          transactions: [],
          nextCursor: null,
        }),
      });
    });
    await context.route("https://firestore.googleapis.com/**", (route) =>
      route.abort("blockedbyclient"),
    );
    await context.route(
      /^https:\/\/(?:www\.)?(?:youtube\.com|youtube-nocookie\.com)\//u,
      (route) => route.abort("blockedbyclient"),
    );
    for (const { path, titlePart } of batch) {
      // Let route effects and their stubbed API requests settle before replacing
      // the document. The YouTube embed is blocked above so third-party background
      // requests cannot make this local network-idle check nondeterministic.
      await page.goto(path, { waitUntil: "networkidle" });
      await expect(page).toHaveTitle(new RegExp(titlePart), {
        timeout: 15_000,
      });
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("main")).toBeVisible();
      const metadata = staticPageMetadata.find(([route]) => route === path);
      expect(metadata, path).toBeDefined();
      const raw = await page.evaluate(html => {
        const doc = new DOMParser().parseFromString(html, "text/html");
        return { title: doc.title, description: doc.querySelector<HTMLMetaElement>("meta[name=description]")!.content };
      }, renderStaticShell(shell, metadata as Parameters<typeof renderStaticShell>[1]));
      await expect(page).toHaveTitle(raw.title);
      await expect(page.locator("head meta[name=description]")).toHaveAttribute("content", raw.description);
      const canonical = page.locator('head link[rel="canonical"]');
      await expect(canonical).toHaveCount(1);
      await expect(canonical).toHaveAttribute("href", `https://aresfirst.org${path}`);
      if (path === "/academy" || path === "/docs") {
        await expect(
          page.getByRole("heading", { name: "No Lessons Yet" }),
        ).toBeVisible();
      }
    }
  });
}

test("navigation replaces the raw fallback with one set of current SEO tags", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('head link[rel="canonical"]')).toHaveCount(1);
  await expect(page.locator('head [data-prerender-seo]')).toHaveCount(0);
  await page.getByRole("contentinfo").getByRole("link", { name: "Interactive Simulations", exact: true }).click();
  await expect(page).toHaveURL(/\/academy\/playground$/);
  await expect(page).toHaveTitle(/Simulation Playground/);
  await expect(page.locator('head link[rel="canonical"]')).toHaveCount(1);
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", "https://aresfirst.org/academy/playground");
  await expect(page.locator('head meta[name="description"]')).toHaveCount(1);
  await expect(page.locator('head meta[property="og:url"]')).toHaveAttribute("content", "https://aresfirst.org/academy/playground");
  await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
});

test("same-origin gallery media renders without direct Storage traffic", async ({
  page,
  context,
}) => {
  const onePixelPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  let gatewayRequests = 0;
  let directStorageRequests = 0;

  await context.route(
    /https:\/\/(?:firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//u,
    async (route) => {
      directStorageRequests += 1;
      await route.abort("blockedbyclient");
    },
  );
  await context.route(/\/api\/photos\/public(?:\?|\/)/u, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/media/")) {
      gatewayRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: onePixelPng,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        photos: [
          {
            id: "photo-1",
            caption: "Drive practice",
            altText: "Drive practice progress",
            category: "Practice",
            publicUrl: "/api/photos/public/media/photo-1/original",
            thumbnailUrl: "/api/photos/public/media/photo-1/thumbnail",
          },
        ],
        hasMore: false,
        nextCursor: null,
      }),
    });
  });

  await page.goto("/gallery", { waitUntil: "networkidle" });
  const thumbnail = page
    .getByRole("img", { name: "Drive practice progress" })
    .first();
  await expect(thumbnail).toBeVisible();
  await expect
    .poll(() =>
      thumbnail.evaluate(
        (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
      ),
    )
    .toBe(true);
  await thumbnail.click();
  const lightboxImage = page
    .getByRole("dialog")
    .getByRole("img", { name: "Drive practice progress" });
  await expect(lightboxImage).toBeVisible();
  await expect
    .poll(() =>
      lightboxImage.evaluate(
        (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
      ),
    )
    .toBe(true);
  expect(gatewayRequests).toBeGreaterThanOrEqual(2);
  expect(directStorageRequests).toBe(0);
});

test("published blog post opens the Zero-Key Share Kit with Web Share Intents and a 1080x1080 Instagram PNG card", async ({
  page,
  context,
  loginAs,
}) => {
  await context.route("https://firestore.googleapis.com/**", (route) =>
    route.abort("blockedbyclient"),
  );
  await page.route("**/api/content/posts/state-finals-recap", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        post: {
          slug: "state-finals-recap",
          title: "State Finals Recap",
          date: "2026-11-10",
          snippet: "Autonomous odometry tuning and alliance strategy highlights.",
          thumbnail: "/favicon.svg",
          author: "CircuitFox",
          authorAvatar: "/favicon.svg",
          content: "# State Finals Recap\n\nFull match engineering breakdown.",
        },
      }),
    }),
  );

  await loginAs("coach");
  await page.goto("/blog/state-finals-recap");

  const shareKitButton = page.getByRole("button", { name: "Share Kit" });
  await expect(shareKitButton).toBeVisible();
  await shareKitButton.click();

  const dialog = page.getByRole("dialog", {
    name: /Share Kit: State Finals Recap/i,
  });
  await expect(dialog).toBeVisible();

  await expect(dialog.getByRole("link", { name: /Post on X/i })).toHaveAttribute(
    "href",
    /https:\/\/x\.com\/intent\/tweet\?/,
  );
  await expect(
    dialog.getByRole("link", { name: /Share on Facebook/i }),
  ).toHaveAttribute("href", /https:\/\/www\.facebook\.com\/sharer\/sharer\.php\?/);
  await expect(
    dialog.getByRole("link", { name: /Compose on Bluesky/i }),
  ).toHaveAttribute("href", /https:\/\/bsky\.app\/intent\/compose\?/);
  await expect(
    dialog.getByRole("link", { name: /Share on LinkedIn/i }),
  ).toHaveAttribute(
    "href",
    /https:\/\/www\.linkedin\.com\/sharing\/share-offsite\/\?/,
  );

  const downloadLink = dialog.getByRole("link", {
    name: /Download 1080×1080 Instagram PNG/i,
  });
  await expect(downloadLink).toBeVisible();
  await expect(downloadLink).toHaveAttribute("href", /^data:image\/png;base64,/);
  await expect(downloadLink).toHaveAttribute(
    "download",
    "ares-23247-state-finals-recap-instagram.png",
  );

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(shareKitButton).toBeFocused();
});

test.describe("opaque simulation preview sandbox", () => {
  test.use({ serviceWorkers: "allow" });

  test("simulation playground serves ARESLib typings and runs its opaque preview sandbox cleanly", async ({
    page,
    request,
  }) => {
    const typingsResponse = await request.get("/types/areslib.d.ts");
    expect(typingsResponse.status()).toBe(200);
    const typingsBody = await typingsResponse.text();
    expect(typingsBody).toContain("declare namespace ARESLib");

    const pageErrors: string[] = [];
    const cspViolations: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && /content security policy/i.test(msg.text())) {
        cspViolations.push(msg.text());
      }
    });

    const typingsLoad = page.waitForResponse(
      (res) => res.url().endsWith("/types/areslib.d.ts") && res.status() === 200,
    );
    await page.goto("/academy/playground", { waitUntil: "domcontentloaded" });
    await typingsLoad;
    const simFrame = page.locator('iframe[src="/sandbox/simulation-preview.html"]');
    await expect(simFrame).toBeVisible({ timeout: 15_000 });
    await expect(simFrame).toHaveAttribute("sandbox", "allow-scripts");
    expect(cspViolations).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

test("bronze hover CTA maintains dark foreground contrast on hover", async ({
  page,
  browserName,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const supportsHover = await page.evaluate(
    () => window.matchMedia("(hover: hover)").matches,
  );
  if (!supportsHover) {
    return;
  }

  const bronzeHoverCta = page.locator('[class*="hover:bg-ares-bronze"]').first();
  await expect(bronzeHoverCta).toBeVisible();
  await bronzeHoverCta.hover();

  if (browserName === "webkit") {
    // Playwright headless WebKit on Windows does not always apply :hover styles via synthetic mouse moves.
    // Verify the compiled stylesheet enforces the unlayered dark foreground rule for hover:bg-ares-bronze.
    const ruleEnforcesDarkText = await page.evaluate(() => {
      const sheets = Array.from(document.styleSheets);
      const checkRules = (rules: CSSRuleList): boolean =>
        Array.from(rules).some((rule) => {
          if (rule instanceof CSSStyleRule) {
            return (
              rule.selectorText.includes("hover\\:bg-ares-bronze:hover") &&
              rule.style.color.length > 0
            );
          }
          if ("cssRules" in rule && rule.cssRules) {
            return checkRules(rule.cssRules as CSSRuleList);
          }
          return false;
        });
      return sheets.some((sheet) => {
        try {
          return checkRules(sheet.cssRules);
        } catch {
          return false;
        }
      });
    });
    expect(ruleEnforcesDarkText).toBe(true);
    return;
  }

  await expect
    .poll(async () => {
      await bronzeHoverCta.hover();
      return bronzeHoverCta.evaluate((el) => {
        const style = window.getComputedStyle(el);
        return { color: style.color, backgroundColor: style.backgroundColor };
      });
    })
    .toEqual({
      color: "rgb(5, 7, 10)",
      backgroundColor: "rgb(205, 127, 50)",
    });
});

test("FA-04/FA-18/FA-24: clipped-button hover preserves contrast, public headings are ordered, waggle-way h1 has accessible name, and print sheet clears top offset", async ({
  page,
  browserName,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });

  // FA-04: verify unlayered .clipped-button:hover rule exists and does not turn white-on-white
  const hasUnlayeredClippedHover = await page.evaluate(() => {
    const sheets = Array.from(document.styleSheets);
    const hasRule = (rules: CSSRuleList): boolean =>
      Array.from(rules).some((rule) => {
        if (rule instanceof CSSStyleRule) {
          return (
            rule.selectorText.includes(".clipped-button:hover") &&
            (rule.style.background.length > 0 ||
              rule.style.backgroundColor.length > 0)
          );
        }
        if ("cssRules" in rule && rule.cssRules) {
          return hasRule(rule.cssRules as CSSRuleList);
        }
        return false;
      });
    return sheets.some((sheet) => {
      try {
        return hasRule(sheet.cssRules);
      } catch {
        return false;
      }
    });
  });
  expect(hasUnlayeredClippedHover).toBe(true);

  const supportsHover = await page.evaluate(
    () => window.matchMedia("(hover: hover)").matches,
  );
  if (supportsHover && browserName !== "webkit") {
    const plainClippedCta = page
      .locator('.clipped-button:not([class*="hover:bg-"])')
      .first();
    if (await plainClippedCta.count()) {
      await plainClippedCta.hover();
      const colors = await plainClippedCta.evaluate((el) => {
        const s = window.getComputedStyle(el);
        return { bg: s.backgroundColor, fg: s.color };
      });
      expect(colors.bg).not.toBe("rgb(255, 255, 255)");
    }
  }

  // FA-18: heading hierarchy across core public routes
  for (const route of ["/", "/academy", "/sponsors", "/calendar"]) {
    await page.goto(route, { waitUntil: "networkidle" });
    const levels = await page.evaluate(() => {
      const main = document.querySelector("main") ?? document.body;
      return Array.from(main.querySelectorAll("h1, h2, h3, h4, h5, h6"))
        .filter((el) => {
          const style = window.getComputedStyle(el);
          return style.display !== "none" && style.visibility !== "hidden";
        })
        .map((el) => Number(el.tagName.slice(1)));
    });
    expect(levels.length, `${route} should render at least one heading`).toBeGreaterThan(0);
    expect(levels[0], `${route} first heading in <main> must be h1`).toBe(1);
    for (let i = 1; i < levels.length; i += 1) {
      expect(
        levels[i]!,
        `${route} heading jump at index ${i} (${levels[i - 1]} -> ${levels[i]})`,
      ).toBeLessThanOrEqual(levels[i - 1]! + 1);
    }
  }

  // FA-24: /sponsors print-media emulation clears navbar top padding on .ares-print-sheet
  await page.goto("/sponsors", { waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: /Printable Team & Sponsor Fact Sheet/i })
    .click();
  await page.emulateMedia({ media: "print" });
  const printSheet = page.locator(".ares-print-sheet").first();
  await expect(printSheet).toBeVisible();
  const printBox = await printSheet.boundingBox();
  expect(printBox).not.toBeNull();
  expect(printBox!.y).toBeLessThanOrEqual(48);
  await page.emulateMedia({ media: "screen" });

  // FA-24: /waggle-way H1 exposes accessible name "Waggle Way"
  await page.goto("/waggle-way", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { level: 1, name: "Waggle Way" }),
  ).toBeVisible();
});
