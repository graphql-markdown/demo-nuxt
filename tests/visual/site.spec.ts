import { readdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { argosScreenshot } from "@argos-ci/playwright";

// The theme renders the whole reference as a single page (`/api-reference`);
// each type is an `article.api-single-page-entry` anchored by `h2#<slug>`.
// One entry per GraphQL type kind the theme renders differently.
const entries = [
  ["object", "objects-project"],
  ["enum", "enums-project-status"],
  ["interface", "interfaces-node"],
  ["union", "unions-search-result"],
  ["input", "inputs-create-project-input"],
  ["scalar", "scalars-date-time"],
  ["query", "queries-projects"],
  ["mutation", "mutations-create-project"],
  ["subscription", "subscriptions-project-changed"],
  ["directive", "directives-deprecated"],
] as const;

const entry = (page: Page, slug: string) =>
  page.locator(`article.api-single-page-entry:has(h2#${slug})`);

// Element screenshots are stitched while scrolling, so the sticky site
// header/footer would be painted over the entry. Hide them for those shots.
// The entry's code column (ApiCodeColumn, `lg:sticky`) would otherwise land
// wherever the page happened to be scrolled at capture time; pin it to its
// natural position so the shot is deterministic.
const hideChrome = [
  "header, footer { display: none !important; }",
  ".api-single-page-entry .lg\\:sticky { position: static !important; }",
].join("\n");

test("home", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await argosScreenshot(page, "home");
});

test("api-reference layout", async ({ page }) => {
  const response = await page.goto("/api-reference");
  expect(response?.status()).toBe(200);
  // Viewport only: header, sidebar and intro. Entries are captured below.
  await argosScreenshot(page, "api-reference", { fullPage: false });
});

for (const [kind, slug] of entries) {
  test(`entry: ${kind}`, async ({ page }) => {
    await page.goto("/api-reference");
    await argosScreenshot(page, `entry-${kind}`, {
      element: entry(page, slug),
      argosCSS: hideChrome,
    });
  });

  // Per-type URLs are redirect stubs to the single-page anchor. A broken
  // stub or anchor (e.g. a linkRoot regression) must fail the run.
  test(`redirect: ${kind}`, async ({ page }) => {
    const response = await page.goto(`/api-reference/${slug}`);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp(`/api-reference#${slug}$`));
    await expect(page.locator(`h2#${slug}`)).toBeInViewport();
  });

  // Each type is also published as plain Markdown next to its page: no MDX
  // or HTML spans.
  test(`markdown copy: ${kind}`, async ({ page }) => {
    const response = await page.request.get(`/api-reference/${slug}.md`);
    expect(response.status()).toBe(200);
    const body = await response.text();
    expect(body.startsWith("# ")).toBe(true);
    expect(body).not.toContain("<span");
  });

  // The entry's title row links to its copy.
  test(`markdown link: ${kind}`, async ({ page }) => {
    await page.goto("/api-reference");
    const link = entry(page, slug).getByRole("link", {
      name: "View as Markdown",
    });
    await expect(link).toHaveAttribute(
      "href",
      new RegExp(`/api-reference/${slug}\\.md$`),
    );
    await expect(link).toHaveAttribute("target", "_blank");
  });
}

// A long title must not push its "View as Markdown" link out of its column,
// which is half the page from 1024px up.
test("markdown link: fits its column", async ({ page, isMobile }) => {
  await page.goto("/api-reference");
  const { width, height } = page.viewportSize()!;
  for (const columnWidth of isMobile ? [width] : [1024, 1280, 1440]) {
    await page.setViewportSize({ width: columnWidth, height });
    const overflowing = await page
      .locator("article.api-single-page-entry > section:has(> h2)")
      .evaluateAll((sections) =>
        sections
          .filter((section) => {
            const link = section.querySelector('h2 a[target="_blank"]')!;
            return (
              link.getBoundingClientRect().right >
              section.getBoundingClientRect().right
            );
          })
          .map((section) => section.querySelector("h2")!.id),
      );
    expect(overflowing, `at ${columnWidth}px`).toEqual([]);
  }
});

// Schema changelog, recorded in `changelog/` (newest entry first).
// File names start with the entry date.
const changelogDates = readdirSync(new URL("../../changelog/", import.meta.url))
  .filter((file) => file.endsWith(".json"))
  .sort()
  .reverse()
  .map((file) => file.slice(0, "YYYY-MM-DD".length));

// Opens the sidebar if needed and returns its navigation.
const openSidebar = async (page: Page) => {
  // On small screens the sidebar is a closed slide-over, which renders a second
  // copy of the navigation when opened.
  const nav = page.locator(".gqlmd-api-nav").filter({ visible: true });
  const toggle = page.getByRole("button", { name: "Open navigation" });
  await expect(nav.or(toggle).first()).toBeVisible();
  // A click before hydration is lost, so retry until the sidebar is open.
  await expect(async () => {
    if (!(await nav.isVisible())) {
      await toggle.click();
    }
    await expect(nav).toBeVisible({ timeout: 1000 });
  }).toPass();
  return nav;
};

test("changelog", async ({ page }) => {
  const response = await page.goto("/api-reference/changelog");
  expect(response?.status()).toBe(200);
  const content = page.locator(".api-document");
  await expect(
    content.locator("h2").filter({ hasText: /^\d{4}-\d{2}-\d{2}$/ }),
  ).toHaveText(changelogDates);

  // One marker, inside the newest entry. Entries are not wrapped in an element,
  // so check the last dated heading that precedes it.
  const marker = content.locator("em", { hasText: "Latest changes" });
  await expect(marker).toHaveCount(1);
  const heading = await marker.evaluate((element) =>
    Array.from(document.querySelectorAll(".api-document h2"))
      .filter(
        (h2) =>
          h2.compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      )
      .at(-1)
      ?.textContent?.trim(),
  );
  expect(heading).toBe(changelogDates[0]);

  await argosScreenshot(page, "changelog");
});

test("changelog: type link", async ({ page }) => {
  await page.goto("/api-reference/changelog");
  await page
    .locator(".api-document")
    .getByRole("link", { name: "SearchResult", exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/api-reference#unions-search-result$/);
  await expect(page.locator("h2#unions-search-result")).toBeInViewport();
});

test("changelog: sidebar link", async ({ page }) => {
  await page.goto("/api-reference");
  const nav = await openSidebar(page);
  const link = nav.getByRole("link", { name: "Changelog" });
  await link.click();
  await expect(page).toHaveURL(/\/api-reference\/changelog$/);
  // Not a role query: on small screens the slide-over stays open after the
  // navigation (theme behaviour), which hides the page from assistive tech.
  await expect(page.locator("h1", { hasText: "Schema changes" })).toBeVisible();
});

// The badge tests name types changed by the newest entry: update them when a
// new entry is recorded.
test("changelog: sidebar badges", async ({ page }) => {
  await page.goto("/api-reference");
  const nav = await openSidebar(page);
  for (const name of ["SearchResult (new)", "Project (updated)"]) {
    await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
  }
});

test("changelog: badges on the single page", async ({ page }) => {
  await page.goto("/api-reference");
  for (const [slug, badge] of [
    ["unions-search-result", "new"],
    ["objects-legacy-project", "updated"],
  ] as const) {
    await expect(
      entry(page, slug).getByText(badge, { exact: true }).first(),
    ).toBeVisible();
  }
  // The changelog stays on its own page.
  await expect(page.getByText("Latest changes")).toHaveCount(0);
  await expect(
    page.locator("main h2").filter({ hasText: /^\d{4}-\d{2}-\d{2}$/ }),
  ).toHaveCount(0);
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("home", async ({ page }) => {
    await page.goto("/");
    await argosScreenshot(page, "home-dark");
  });

  test("entry: object", async ({ page }) => {
    await page.goto("/api-reference");
    await argosScreenshot(page, "entry-object-dark", {
      element: entry(page, "objects-project"),
      argosCSS: hideChrome,
    });
  });
});
