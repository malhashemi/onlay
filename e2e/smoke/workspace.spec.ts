// Journey 2: three people in one workspace. Ada makes the workspace and
// invites Bea and Carl from the web app's settings; Ada comments on a block
// from the extension and mentions Bea; Bea's extension shows the pin and the
// thread on that page, her badge and her web app Inbox show it; Bea replies
// from the web app and Ada sees the reply arrive in the thread she has open.
// Then following: Carl answers without a mention, and Ada writes again: Bea
// and Carl each get the arrival card and the amber ring; opening the thread
// clears it; Carl stops following and is not told about the next message.
import { expect, test } from "../harness/fixtures";
import {
  arrivalCard,
  commentOnBlock,
  expectConnected,
  orb,
  pins,
  threadMessages,
  threadView,
} from "../harness/overlay";
import { createWorkspace, inboxRow, invite, replyInThread, workspaceName } from "../harness/web";

/** Replies in the thread open in the overlay (the modal or the side panel). */
async function replyInOverlay(page: import("@playwright/test").Page, text: string): Promise<void> {
  const view = threadView(page);
  const count = await view.locator(".msg").count();
  await view.getByRole("textbox").last().click();
  await page.keyboard.type(text);
  await view.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(view.locator(".msg")).toHaveCount(count + 1);
}

test("a mention travels between people in a workspace, the reply comes back live, and every follower hears what is new", async ({
  origin,
  article,
  extensionPerson,
}) => {
  test.setTimeout(240_000);
  const ada = await extensionPerson("ada");
  const bea = await extensionPerson("bea");
  const carl = await extensionPerson("carl");

  const adaWeb = await ada.newPage();
  const space = workspaceName("acme");
  await createWorkspace(adaWeb, origin, space);
  await invite(adaWeb, bea.person.email);
  await expect(adaWeb.getByText(`${bea.person.email} · member`)).toBeVisible();
  await invite(adaWeb, carl.person.email);
  await expect(adaWeb.getByText(`${carl.person.email} · member`)).toBeVisible();

  const adaPage = await ada.newPage();
  await adaPage.goto(article);
  await expectConnected(adaPage);
  await commentOnBlock(adaPage, "#price", space, [
    { mention: "bea" },
    " is this the right yearly price?",
  ]);
  await expect(pins(adaPage)).toHaveCount(1);
  await pins(adaPage).click();
  await expect(threadMessages(adaPage)).toHaveCount(1);

  // Bea's extension: the pin and the thread on the page, and the badge.
  const beaPage = await bea.newPage();
  await beaPage.goto(article);
  await expectConnected(beaPage);
  await expect(pins(beaPage)).toHaveCount(1);
  await pins(beaPage).click();
  await expect(threadMessages(beaPage).first()).toContainText("is this the right yearly price?");
  await expect(threadMessages(beaPage).first().locator(".msg-author")).toHaveText("ada");
  // Her face is named by her name (initials here: she chose no picture).
  await expect(threadMessages(beaPage).first().getByRole("img", { name: "ada" })).toHaveText("A");
  await expect.poll(() => bea.badge()).toBe("1");

  // Bea's web app Inbox, then the thread, then her reply.
  const beaWeb = await bea.newPage();
  await beaWeb.goto(`${origin}/app/`);
  const row = inboxRow(beaWeb, "is this the right yearly price?");
  await expect(row).toBeVisible();
  // On the narrowest phone the row fits the screen and its text gets the
  // width: nothing scrolls sideways, and the title is not squeezed beside the chips.
  await beaWeb.setViewportSize({ width: 320, height: 800 });
  await expect
    .poll(() =>
      beaWeb.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBe(0);
  // Polled: the Inbox may build its rows again between the two measurements,
  // and a row taken out of the page has no box.
  await expect
    .poll(async () => {
      const rowBox = await row.boundingBox();
      const titleBox = await row.locator(".row-title").boundingBox();
      return titleBox && rowBox ? titleBox.width / rowBox.width : 0;
    })
    .toBeGreaterThan(0.6);
  await beaWeb.setViewportSize({ width: 1280, height: 1000 });
  await row.click();
  await replyInThread(beaWeb, "Yes, twelve is right.");

  // Ada sees it arrive in the thread she has open.
  await expect(threadMessages(adaPage)).toHaveCount(2);
  await expect(threadMessages(adaPage).nth(1)).toContainText("Yes, twelve is right.");
  await expect(threadMessages(adaPage).nth(1).locator(".msg-author")).toHaveText("bea");

  // Bea's web app tab has the thread open: it would count as her seeing every
  // new message (a headless browser calls every tab visible). She closes it.
  await beaWeb.close();

  // ── Following: Carl, who was never mentioned, answers in the thread. ──
  const carlPage = await carl.newPage();
  await carlPage.goto(article);
  await expectConnected(carlPage);
  await expect(pins(carlPage)).toHaveCount(1);
  await pins(carlPage).click();
  await replyInOverlay(carlPage, "Twelve works for me too.");
  await carlPage.keyboard.press("Escape");
  await expect(threadView(carlPage)).toHaveCount(0);

  // Bea reads on the page, thread closed; each person looks at their page.
  await beaPage.keyboard.press("Escape");
  await expect(threadView(beaPage)).toHaveCount(0);
  await beaPage.bringToFront();
  await carlPage.bringToFront();
  await expect(orb(beaPage)).not.toHaveClass(/has-needs/);

  // Ada writes again in the thread she has open: both followers hear of it.
  await replyInOverlay(adaPage, "Last call: twelve it is.");
  for (const page of [beaPage, carlPage]) {
    const card = arrivalCard(page);
    await expect(card).toBeVisible();
    await expect(card.locator(".arrival-title")).toHaveText("ada replied");
    await expect(card.locator(".arrival-line")).toHaveText("Last call: twelve it is.");
    await expect(card.getByRole("img", { name: "new reply" })).toBeVisible();
    await expect(orb(page)).toHaveClass(/has-needs/);
  }
  // The card never took focus from the page.
  expect(await beaPage.evaluate(() => document.activeElement === document.body)).toBe(true);

  // Opening it from the card is seeing it: the ring goes, for that person alone.
  await arrivalCard(beaPage).getByRole("button", { name: "Open" }).click();
  await expect(threadMessages(beaPage).last()).toContainText("Last call: twelve it is.");
  await expect(orb(beaPage)).not.toHaveClass(/has-needs/);
  await expect(orb(carlPage)).toHaveClass(/has-needs/);
  await beaPage.keyboard.press("Escape");

  // Carl opens it too, then stops following it.
  await arrivalCard(carlPage).getByRole("button", { name: "Open" }).click();
  await expect(orb(carlPage)).not.toHaveClass(/has-needs/);
  const unfollow = threadView(carlPage).getByRole("button", { name: "Unfollow" });
  await unfollow.click();
  await expect(threadView(carlPage).getByRole("button", { name: "Follow" })).toBeVisible();
  await carlPage.keyboard.press("Escape");

  // Ada's next message reaches Bea, and not Carl.
  await replyInOverlay(adaPage, "Shipping it now.");
  await expect(arrivalCard(beaPage)).toBeVisible();
  await expect(arrivalCard(beaPage).locator(".arrival-line")).toHaveText("Shipping it now.");
  await expect(orb(beaPage)).toHaveClass(/has-needs/);
  // Given the time Bea's took, and more: nothing for Carl.
  await carlPage.waitForTimeout(2_000);
  await expect(arrivalCard(carlPage)).toBeHidden();
  await expect(orb(carlPage)).not.toHaveClass(/has-needs/);
});
