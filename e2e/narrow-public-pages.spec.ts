import { expect, test } from "./fixtures";

for (const fallback of [false, true]) {
  test(`narrow public pages keep text and controls visible (${fallback ? "fallback" : "normal"} fonts)`, async ({
    page,
  }) => {
    test.setTimeout(90000);
    if (fallback)
      await page.route("https://fonts.**", (route) => route.abort());
    await page.setViewportSize({ width: 320, height: 800 });
    await page.route("**/api/calendar/events**", (route) =>
      route.fulfill({ json: { events: [], nextCursor: null } }),
    );
    await page.goto("/calendar");
    const next = page.getByRole("button", { name: "Next Month" });
    const prev = page.getByRole("button", { name: "Previous Month" });
    const today = page.getByRole("button", { name: "Jump to Today" });
    await expect(next).toBeVisible();
    const month = next.locator("../..").locator("h2");
    const initial = await month.innerText();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    for (let i = 0; i < 12; i++) {
      for (const button of [prev, today, next]) {
        expect(
          await button.evaluate((element) => {
            const target = element.getBoundingClientRect();
            for (
              let node = element.parentElement;
              node;
              node = node.parentElement
            ) {
              const bounds = node.getBoundingClientRect();
              if (
                getComputedStyle(node).overflowX !== "visible" &&
                (target.left < bounds.left || target.right > bounds.right)
              )
                return false;
            }
            return target.left >= 0 && target.right <= innerWidth;
          }),
        ).toBe(true);
      }
      const before = await month.innerText();
      if (i % 2) await next.press("Enter");
      else await next.click();
      await expect(month).not.toHaveText(before);
    }
    await prev.click();
    await today.press("Enter");
    await expect(month).toHaveText(initial, { ignoreCase: true });

    await page.goto("/sponsors");
    const email = page.locator('#sponsor-form-section a[href^="mailto:"]');
    await expect(email).toBeVisible();
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 800 });
      await email.focus();
      await expect(email).toBeFocused();
      expect(
        await email.evaluate((link) => {
          const section = link.closest("section")!.getBoundingClientRect();
          const box = link.getBoundingClientRect();
          return (
            box.left >= section.left + 4 &&
            box.right <= section.right - 4 &&
            link.scrollWidth <= link.clientWidth
          );
        }),
      ).toBe(true);
    }
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of [
      "/docs",
      "/accessibility",
      "/leaderboard",
      "/tech-stack",
    ]) {
      await page.goto(path);
      const heading =
        path === "/tech-stack"
          ? page.getByRole("heading", { name: /Core Infrastructure/i })
          : page.locator("main h1").first();
      await expect(heading).toBeVisible();
      expect(
        await heading.evaluate(async (el) => {
          await document.fonts.ready;
          const range = document.createRange();
          range.selectNodeContents(el);
          return (
            document.documentElement.scrollWidth <= innerWidth &&
            Array.from(range.getClientRects()).every(
              (rect) => rect.left >= 0 && rect.right <= innerWidth,
            )
          );
        }),
        path,
      ).toBe(true);
    }
  });
}
