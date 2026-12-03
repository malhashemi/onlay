// The landing page, as a visitor without the extension uses it. The page
// says "Simulated in your browser. Nothing is sent or stored.": its demo runs
// in memory only, so it must keep nothing in the browser and ask nothing of
// another origin. The site build's own check (packages/site/scripts/scan.ts)
// matches names in its scripts; this is what a browser actually saw.
import { expect, test } from "../harness/fixtures";

test("the landing page's demo keeps nothing in the browser and asks no other origin", async ({
  origin,
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const elsewhere: string[] = [];
  context.on("request", (r) => {
    const url = r.url();
    if (!url.startsWith("data:") && new URL(url).origin !== origin) elsewhere.push(url);
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  // Signed out, one origin: `/` is the landing page.
  await page.goto(`${origin}/`);
  await expect(page.locator("#headline")).toBeVisible();

  // The page's own first step, "Pick a block", starts a block pick: pick the
  // headline and post a Comment with a fenced block (the highlighter is
  // fetched for it).
  await page.locator("[data-steps] [data-pick-step]").click();
  await page.locator("#headline").click();
  const box = page.getByPlaceholder("Comment on this spot… @mention to notify");
  await box.fill("Shorter, please:\n```js\nconst headline = 'Comments and Edits';\n```");
  await page
    .locator('[aria-label="Comment"]')
    .filter({ has: box })
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  // Posted: the composer closes and the thread opens on it.
  await expect(box).toBeHidden();
  await expect(page.locator(".thread-panel .msg").getByText("Shorter, please:")).toBeVisible();

  const kept = await page.evaluate(async () => ({
    localStorage: localStorage.length,
    sessionStorage: sessionStorage.length,
    indexedDB: (await indexedDB.databases()).map((d) => d.name),
    caches: await caches.keys(),
    cookie: document.cookie,
    serviceWorkers: (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope),
  }));
  expect(kept).toEqual({
    localStorage: 0,
    sessionStorage: 0,
    indexedDB: [],
    caches: [],
    cookie: "",
    serviceWorkers: [],
  });
  expect(await context.cookies()).toEqual([]);
  expect(elsewhere).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test("on a short window the demo's Edit keeps Generate variants and Cancel within reach", async ({
  origin,
  browser,
}) => {
  const height = 320;
  const context = await browser.newContext({ viewport: { width: 420, height } });
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  await expect(page.locator("#headline")).toBeVisible();
  // The simulation starts once the page is idle: keys before that reach nothing.
  await expect(page.locator("html[data-demo='sim']")).toBeAttached();
  // "ee": Edit block, then pick the headline.
  await page.keyboard.press("e");
  await page.keyboard.press("e");
  await page.locator("#headline").click();
  const card = page.locator('.composer-window[role="dialog"][aria-label="Edit"]');
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Variants", exact: true }).click();
  for (const name of ["Generate variants", "Cancel"]) {
    const button = card.getByRole("button", { name, exact: true });
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    expect(box, name).not.toBeNull();
    expect(box?.y ?? -1, name).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? height) + (box?.height ?? 0), name).toBeLessThanOrEqual(height);
  }
  const cardBox = await card.boundingBox();
  expect((cardBox?.y ?? height) + (cardBox?.height ?? 0)).toBeLessThanOrEqual(height);
  await context.close();
});

test("the demo agent's answer rises as an arrival card when its thread is not in front of the visitor", async ({
  origin,
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  await expect(page.locator("html[data-demo='sim']")).toBeAttached();
  // An Edit with Variants on the headline: the thread opens on it; the visitor closes it.
  await page.keyboard.press("e");
  await page.keyboard.press("e");
  await page.locator("#headline").click();
  const composer = page.locator('.composer-window[role="dialog"][aria-label="Edit"]');
  await composer.getByRole("button", { name: "Variants", exact: true }).click();
  await composer.getByPlaceholder("Describe the edit for the agent…").fill("Plainer, please");
  await composer.getByRole("button", { name: "Generate variants", exact: true }).click();
  const panel = page.locator("[data-onlay-demo] .thread-panel");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel).toBeHidden();

  // The agent answers: the card rises from the launcher, in the product's words.
  const card = page.locator("[data-onlay-demo] .arrival-card");
  await expect(card).toBeVisible();
  await expect(card.locator(".arrival-title")).toHaveText("Your agent answered");
  // It quotes the agent's message, not the Edit's intent.
  await expect(card.locator(".arrival-line")).toHaveText(/^Posted Variants for this headline\./);
  await expect(card.locator(".reason-icon")).toHaveAttribute("aria-label", "agent answered");
  await expect(page.locator("[data-onlay-demo] .arrival-live")).toHaveText(
    /^Onlay: Your agent answered\./,
  );
  // Risen above the launcher, and it never took focus.
  const orb = await page.locator("[data-onlay-demo] .orb").boundingBox();
  const box = await card.boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(orb?.y ?? 0);
  expect(
    await card.evaluate((n) => n.contains((n.getRootNode() as ShadowRoot).activeElement)),
  ).toBe(false);
  // Open opens the thread, where the answer is.
  await card.getByRole("button", { name: "Open", exact: true }).click();
  await expect(card).toBeHidden();
  await expect(panel).toBeVisible();
  await expect(panel.locator(".msg").getByText("Posted Variants for this headline.")).toBeVisible();
  await context.close();
});

test("the demo says nothing when the visitor is looking at the thread the agent answers", async ({
  origin,
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  await expect(page.locator("html[data-demo='sim']")).toBeAttached();
  await page.keyboard.press("e");
  await page.keyboard.press("e");
  await page.locator("#headline").click();
  const composer = page.locator('.composer-window[role="dialog"][aria-label="Edit"]');
  await composer.getByRole("button", { name: "Variants", exact: true }).click();
  await composer.getByPlaceholder("Describe the edit for the agent…").fill("Plainer, please");
  await composer.getByRole("button", { name: "Generate variants", exact: true }).click();
  const panel = page.locator("[data-onlay-demo] .thread-panel");
  await expect(panel.locator(".msg").getByText("Posted Variants for this headline.")).toBeVisible();
  await expect(page.locator("[data-onlay-demo] .arrival-card")).toBeHidden();
  await context.close();
});

for (const width of [1280, 390]) {
  test(`at ${width}px, "Your agent" lands on step 2, whose tabs work`, async ({
    origin,
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    await page.goto(`${origin}/`);
    await page
      .locator("#agents")
      .getByRole("link", { name: "Connect your agent in step 2" })
      .click();
    await expect(page).toHaveURL(/#install-agent$/);
    const step = page.locator("#install-agent");
    await expect(step).toBeInViewport();
    await expect(step.getByRole("heading", { name: "Connect your coding agent" })).toBeVisible();
    // Each tab shows its own commands.
    for (const [tab, text] of [
      ["Codex", "codex plugin add onlay@onlay"],
      ["Other agents", "npx skills add malhashemi/onlay --skill onlay"],
      ["MCP URL", `${origin}/mcp`],
      ["Claude Code", "claude plugin install onlay@onlay"],
    ] as const) {
      await step.locator("label.tab", { hasText: tab }).click();
      await expect(step.locator(".tab-panel:visible")).toContainText(text);
    }
    // The steps keep their order and weight: side by side, or 1 above 2.
    const one = await page.locator("#install-extension").boundingBox();
    const two = await step.boundingBox();
    if (width >= 900) {
      expect(one?.width).toBeCloseTo(two?.width ?? 0, 0);
      expect(one?.y).toBeCloseTo(two?.y ?? 0, 0);
    } else expect((one?.y ?? 0) + (one?.height ?? 0)).toBeLessThan(two?.y ?? 0);
    await context.close();
  });
}
