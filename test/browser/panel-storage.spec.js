// End-to-end notes-shell checks in a fresh Chromium profile. This deliberately
// uses two real extension pages so chrome.storage.local locking is exercised
// across renderer contexts instead of through a mocked storage implementation.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test } from "@playwright/test";

const extensionRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const channel = process.env.PROOFLY_BROWSER_CHANNEL || "chrome-beta";

let context;
let extensionId;

test.setTimeout(60_000);

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext("", {
    channel,
    headless: true,
    ignoreDefaultArgs: [
      "--disable-extensions",
      "--disable-component-extensions-with-background-pages",
      "--use-mock-keychain",
    ],
  });
  const cdp = await context.browser().newBrowserCDPSession();
  ({ id: extensionId } = await cdp.send("Extensions.loadUnpacked", { path: extensionRoot }));
  expect(extensionId).toMatch(/^[a-p]{32}$/);
});

test.afterAll(async () => {
  await context?.close();
});

async function openPanel() {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.locator("#statusText")).toHaveText("Ready", { timeout: 10_000 });
  return page;
}

async function seedNotes(page, notes) {
  const index = notes.map(({ id, body, updatedAt }) => ({
    id,
    title: body.split(/\r?\n/, 1)[0],
    snippet: "",
    updatedAt,
  }));
  await page.evaluate(async ({ notes: records, index: noteIndex }) => {
    const values = Object.fromEntries(records.map((note) => [`note:${note.id}`, note]));
    await chrome.storage.local.set({ ...values, noteIndex, schemaVersion: 1 });
  }, { notes, index });
}

test("full-text search, Trash restore, reload, and cross-tab writes survive", async () => {
  const first = await openPanel();
  const now = Date.now();
  await seedNotes(first, [
    { id: "deep", body: `Deep title\n${"ordinary ".repeat(30)}needle-in-the-body`, createdAt: now - 3, updatedAt: now - 3 },
    { id: "alpha", body: "Alpha title\nfirst body", createdAt: now - 2, updatedAt: now - 2 },
    { id: "beta", body: "Beta title\nsecond body", createdAt: now - 1, updatedAt: now - 1 },
  ]);
  await first.reload();
  await expect(first.locator(".doc-card")).toHaveCount(3);

  // The search term is outside the derived title and short index snippet.
  await first.locator("#docSearch").fill("needle-in-the-body");
  await expect(first.locator(".doc-card")).toHaveCount(1);
  await expect(first.locator(".doc-card[data-id='deep']")).toContainText("needle-in-the-body");

  // Enable optional Trash, delete one note through the real menu, then restore
  // it from the same profile.
  await first.locator("#docSearch").fill("");
  await first.locator("#trash").locator("summary").click();
  await expect(first.locator("#keepDeleted")).toBeEnabled();
  await first.locator("#keepDeleted").check();
  const alpha = first.locator(".doc-card[data-id='alpha']");
  await alpha.getByRole("button", { name: "Note actions" }).click();
  const deleteButton = alpha.getByRole("menuitem", { name: "Delete" });
  await deleteButton.click();
  await deleteButton.click();
  await expect(first.locator(".doc-card[data-id='alpha']")).toHaveCount(0);
  await expect(first.locator(".trash__row")).toHaveCount(1);
  await first.locator(".trash__row").getByRole("button", { name: "Restore" }).click();
  await expect(first.locator(".trash__row")).toHaveCount(0);
  await expect(first.locator(".doc-card")).toHaveCount(3);

  // A fresh panel sees the restored library from the same on-disk profile.
  await first.reload();
  await expect(first.locator(".doc-card")).toHaveCount(3);

  // Two independent panel documents save concurrently. The final index must
  // retain both bodies, which verifies the storage lock across renderers.
  const second = await openPanel();
  // Restore intentionally creates a new ID, so select it by its title.
  const alphaCard = first.locator(".doc-card").filter({ hasText: "Alpha title" });
  const alphaId = await alphaCard.getAttribute("data-id");
  await alphaCard.click();
  await second.locator(".doc-card[data-id='beta']").click();
  await expect(first.locator("#editor")).toHaveValue("Alpha title\nfirst body");
  await expect(second.locator("#editor")).toHaveValue("Beta title\nsecond body");
  await Promise.all([
    first.locator("#editor").fill("Alpha title\nupdated from first panel"),
    second.locator("#editor").fill("Beta title\nupdated from second panel"),
  ]);
  const readBodies = () => first.evaluate(async (id) => {
    const data = await chrome.storage.local.get([`note:${id}`, "note:beta"]);
    return [data[`note:${id}`]?.body, data["note:beta"]?.body];
  }, alphaId);
  await expect.poll(readBodies, { timeout: 10_000 }).toEqual([
    "Alpha title\nupdated from first panel",
    "Beta title\nupdated from second panel",
  ]);
  const snippets = () => first.evaluate(async () => {
    const { noteIndex } = await chrome.storage.local.get("noteIndex");
    return noteIndex.map((entry) => entry.snippet);
  });
  await expect.poll(snippets).toEqual(expect.arrayContaining(["updated from first panel", "updated from second panel"]));
  await second.close();
  await first.close();
});

test("preview highlights changes, Escape discards and Accept is undoable", async () => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => {
    Object.defineProperty(window, "Rewriter", { value: {
      availability: async () => "available",
      create: async () => ({
        rewrite: async () => "The cat sat.",
        destroy() {},
      }),
    } });
  });
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.locator("#statusText")).toHaveText("Ready");
  if (await page.locator("#library").isVisible()) await page.locator("#newDocBtn").click();
  const editor = page.locator("#editor");
  await editor.fill("The dog sat.");
  const open = page.locator("#rewriteDrop summary");
  await open.click();
  await page.locator("#rewritePreviewToggle").check();
  await page.locator('[data-rewrite="shorter"]').click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("del")).toHaveText("dog");
  await expect(page.locator("ins")).toHaveText("cat");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(editor).toHaveValue("The dog sat.");
  await open.click();
  await page.locator('[data-rewrite="shorter"]').click();
  await page.getByRole("button", { name: "Accept rewrite" }).click();
  await expect(editor).toHaveValue("The cat sat.");
  await page.locator("#toastUndo").click();
  await expect(editor).toHaveValue("The dog sat.");
  await page.close();
});

test("Developer mode protects code through real Harper Apply all and Undo", async () => {
  const page = await openPanel();
  if (await page.locator("#library").isVisible()) await page.locator("#newDocBtn").click();
  await page.locator(".options summary").click();
  await page.locator("#developerMode").check();
  const text = "😀 `wierd` See [wierd](https://wierd.test/a(b)).\n```js\nconst wierd = 1;\n```\nThis is wierd.";
  const editor = page.locator("#editor");
  await editor.fill(text);
  await expect(page.locator("#summary")).toHaveText("2 corrections suggested.", { timeout: 10_000 });
  await page.locator("#summary").click();
  await page.locator("#applyBtn").click();
  await expect(editor).toHaveValue(text.replace("[wierd]", "[weird]").replace("is wierd.", "is weird."));
  await page.locator("#toastUndo").click();
  await expect(editor).toHaveValue(text);
  await page.reload();
  await expect(page.locator("#developerMode")).toBeChecked();
  await page.close();
});

test("custom replacements persist and work with Harper, Apply all and Undo", async () => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options/options.html`);
  const add = async (from, to) => {
    await options.locator("#replacementFind").fill(from);
    await options.locator("#replacementSuggest").fill(to);
    await options.locator("#replacementSave").click();
    await expect(options.locator("#replacementFind")).toHaveValue("");
  };
  await add("Github", "GitHub");
  await add("alot", "often");
  await options.reload();
  await expect(options.locator(".replacement-row")).toHaveCount(2);
  const page = await openPanel();
  if (await page.locator("#library").isVisible()) await page.locator("#newDocBtn").click();
  const editor = page.locator("#editor");
  const original = "I use Github alot. This is wierd.";
  await editor.fill(original);
  await expect(page.locator("#summary")).toHaveText("3 corrections suggested.", { timeout: 10000 });
  await page.locator("#summary").click();
  await expect(page.locator(".badge--customreplacement")).toHaveCount(2);
  await page.locator("#applyBtn").click();
  await expect(editor).toHaveValue("I use GitHub often. This is weird.");
  await page.locator("#toastUndo").click();
  await expect(editor).toHaveValue(original);
  const list = options.locator("#replacementList");
  await list.getByRole("button", { name: "Edit replacement for alot" }).click();
  await options.locator("#replacementSuggest").fill("a lot");
  await options.locator("#replacementSave").click();
  await expect(page.locator("#correctionsList")).toContainText("a lot");
  await list.getByRole("button", { name: "Remove replacement for alot" }).click();
  await list.getByRole("button", { name: "Confirm removal of alot" }).click();
  await expect(list.locator("li")).toHaveCount(1);
  await expect(page.locator(".badge--customreplacement")).toHaveCount(1);
  await expect(editor).toHaveValue(original);
  await page.close();
  await options.close();
});

test("local replacement rules preview, round-trip through JSON and reject loops", async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options/options.html`);
  const sync = page.locator("#replacementSync");
  const list = page.locator("#replacementList");
  const row = list.locator("li").filter({ hasText: "teamwiki" });
  const status = page.locator("#replacementStatus");
  await expect(sync).toBeEnabled();
  await sync.uncheck();
  await expect(status).toContainText("local copy");
  await page.locator("#replacementFind").fill("teamwiki");
  await page.locator("#replacementSuggest").fill("team wiki");
  await expect(page.locator("#replacementPreview ins")).toHaveText("team wiki");
  await page.locator("#replacementSave").click();
  await expect(row).toHaveCount(1);
  await page.reload();
  await expect(row).toHaveCount(1);
  await expect(sync).not.toBeChecked();
  expect(await page.evaluate(() => chrome.storage.sync.get("customReplacement:teamwiki"))).toEqual({});

  const downloaded = page.waitForEvent("download");
  await page.locator("#replacementExport").click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("proofly-replacements.json");
  await row.getByRole("button", { name: /Remove replacement/ }).click();
  await row.getByRole("button", { name: /Confirm removal/ }).click();
  await expect(row).toHaveCount(0);
  await page.locator("#replacementFile").setInputFiles(await file.path());
  await expect(row).toHaveCount(1);
  await page.locator("#replacementFind").fill("team wiki");
  await page.locator("#replacementSuggest").fill("teamwiki");
  await page.locator("#replacementSave").click();
  await expect(status).toContainText("loop");
  await sync.check();
  await expect(status).toContainText("merged");
  expect(await page.evaluate(() => chrome.storage.sync.get("customReplacement:teamwiki")))
    .toEqual({ "customReplacement:teamwiki": "team wiki" });
  await page.close();
});

test("a synced phrase reversal pauses in Settings and cannot reverse Apply all", async () => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options/options.html`);
  const keys = ["customReplacement:email", "customReplacement:e-mail address"];
  const page = await openPanel();
  try {
    if (await page.locator("#library").isVisible()) await page.locator("#newDocBtn").click();
    await options.evaluate(([word]) => chrome.storage.sync.set({ [word]: "e-mail" }), keys);
    await expect(options.locator(".replacement-row").filter({ hasText: "e-mail" })).toHaveCount(1);
    await options.locator("#replacementFind").fill("e-mail address");
    await options.locator("#replacementSuggest").fill("email address");
    await expect(options.locator("#replacementPreview")).toContainText("loop");
    await options.locator("#replacementSave").click();
    await expect(options.locator("#replacementStatus")).toContainText("loop");

    // Simulate a pair created by an older build on a second browser.
    await options.evaluate(([, phrase]) => chrome.storage.sync.set({ [phrase]: "email address" }), keys);
    await expect(options.locator(".replacement-paused")).toHaveCount(2);
    await page.bringToFront();
    const editor = page.locator("#editor");
    await editor.fill("My email address is new. This is wierd.");
    await expect(page.locator("#summary")).toHaveText("1 correction suggested.", { timeout: 10_000 });
    await page.locator("#summary").click();
    await page.locator("#applyBtn").click();
    await expect(editor).toHaveValue("My email address is new. This is weird.");
    await expect(page.locator("#applyBtn")).toBeDisabled();

    await options.evaluate(([, phrase]) => chrome.storage.sync.remove(phrase), keys);
    await expect(options.locator(".replacement-paused")).toHaveCount(0);
    await expect(page.locator(".badge--customreplacement")).toHaveCount(1);
    await expect(editor).toHaveValue("My email address is new. This is weird.");
  } finally {
    await options.evaluate((rules) => chrome.storage.sync.remove(rules), keys);
    await page.close();
    await options.close();
  }
});

test("pinned notes and find and replace survive real edits and native undo", async () => {
  const testInfo = test.info();
  const page = await openPanel();
  await page.setViewportSize({ width: 340, height: 650 });
  const note = "Project plan\nMorning review.\n" + "Work through the list.\n".repeat(50) + "Evening review.";
  const now = Date.now();
  await seedNotes(page, [
    { id: "work", body: note, createdAt: now - 1, updatedAt: now - 1 },
    { id: "other", body: "Shopping list", createdAt: now, updatedAt: now },
  ]);
  await page.reload();
  const card = page.locator('.doc-card[data-id="work"]');
  await card.getByRole("button", { name: "Pin note" }).click();
  await expect(page.locator(".group-heading").first()).toHaveText("Pinned");
  await page.reload();
  await expect(page.locator(".doc-card__title").first()).toHaveText("Project plan");
  await page.screenshot({ path: testInfo.outputPath("pinned.png") });
  await card.click();
  const editor = page.locator("#editor");
  await expect(editor).toHaveValue(note);
  await editor.press("Control+f");
  const query = page.getByRole("textbox", { name: "Find in note" });
  await expect(query).toBeFocused();
  await query.fill("review");
  await expect(page.locator("#findCount")).toHaveText("1 of 2");
  await query.press("Enter");
  await expect(page.locator("#findCount")).toHaveText("2 of 2");
  expect(await editor.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(page.locator("#findHighlights .current")).toBeInViewport();
  await page.locator("#replaceText").fill("meeting");
  await page.screenshot({ path: testInfo.outputPath("find.png") });
  await page.locator("#replaceOne").click();
  await expect(editor).toHaveValue(note.replace("Evening review", "Evening meeting"));
  await page.locator("#undoBtn").click();
  await expect(editor).toHaveValue(note);
  await page.locator("#replaceAll").click();
  await expect(editor).toHaveValue(note.replaceAll("review", "meeting"));
  await page.locator("#toastUndo").click();
  await expect(editor).toHaveValue(note);
  await query.fill("review");
  await page.locator("#replaceAll").click();
  await page.locator("#backBtn").click();
  await expect(card.getByRole("button", { name: "Unpin note" })).toBeVisible();
  await page.reload();
  await card.click();
  await expect(editor).toHaveValue(note.replaceAll("review", "meeting"));
  await expect(page.locator("#findBar")).toBeHidden();
  await editor.fill("Clear me");
  await page.locator("#findBtn").click();
  await query.fill("Clear me");
  await page.locator("#replaceAll").click();
  await expect(editor).toHaveValue("");
  await page.locator("#toastUndo").click();
  await expect(editor).toHaveValue("Clear me");
  await page.close();
});
