import { expect, test } from "@playwright/test";

test.describe("demo mode smoke", () => {
  test("landing page shows projects, repo links and the demo badge", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("AI backends");
    await expect(page.getByTestId("mode-badge")).toHaveText("Demo mode — scripted responses");
    for (const repo of ["enterprise-rag-platform", "llm-gateway", "agent-workflow-platform"]) {
      await expect(page.locator(`a[href="https://github.com/SaketOdin/${repo}"]`).first()).toBeVisible();
    }
    await expect(page.getByTestId("bio")).toBeVisible();
  });

  test("portfolio page has contact, project links and a share preview", async ({ page, request }) => {
    await page.goto("/portfolio");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Saket Gupta");
    await expect(page.getByRole("link", { name: "Contact me on LinkedIn" })).toBeVisible();
    await expect(page.locator('a[href="https://github.com/SaketOdin/guarded-llm-gateway"]')).toBeVisible();
    const image = await page.locator('meta[property="og:image"]').getAttribute("content");
    const res = await request.get(new URL(image!).pathname + new URL(image!).search);
    expect(res.headers()["content-type"]).toBe("image/png");
  });

  test("portfolio link can be copied", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/portfolio");
    await page.waitForLoadState("networkidle"); // wait for hydration
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByText("Link copied")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/portfolio$/);
  });

  test("skip link and theme toggle work from the keyboard", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    const html = page.locator("html");
    const wasDark = await html.evaluate((el) => el.classList.contains("dark"));
    await page.getByRole("button", { name: /Switch to (dark|light) theme/ }).click();
    await expect(html).toHaveClass(wasDark ? /^(?!.*\bdark\b).*$/ : /\bdark\b/);
  });

  test("RAG chat streams a cited answer", async ({ page }) => {
    await page.goto("/rag");
    await page.waitForLoadState("networkidle"); // wait for hydration
    await page.getByRole("button", { name: "How many days of annual leave do I get?" }).click();
    const answer = page.getByTestId("rag-answer").first();
    await expect(answer).toContainText("24 days of paid annual leave", { timeout: 15_000 });
    const citations = page.getByTestId("rag-citations").first();
    await expect(citations).toContainText("employee_handbook.md");
    await expect(answer.getByRole("link", { name: "Source 1" }).first()).toBeVisible();
  });

  test("RAG chat accepts typed questions with Enter", async ({ page }) => {
    await page.goto("/rag");
    await page.waitForLoadState("networkidle"); // wait for hydration
    await page.getByLabel("Your question").fill("What does error PAY-5021 mean?");
    await page.getByLabel("Your question").press("Enter");
    await expect(page.getByTestId("rag-answer").first()).toContainText("card network gateway timed out", {
      timeout: 15_000,
    });
  });

  test("gateway playground shows routing, then an exact cache hit", async ({ page }) => {
    await page.goto("/gateway");
    await page.waitForLoadState("networkidle"); // wait for hydration
    const prompt = `Explain exponential backoff with jitter. (${test.info().project.name}-${Date.now()})`;
    await page.getByLabel("Prompt").fill(prompt);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const metrics = page.getByTestId("gateway-metrics");
    await expect(metrics).toContainText("anthropic", { timeout: 15_000 });
    await expect(metrics).toContainText("miss");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("cache: exact")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("gateway-history").locator("tbody tr")).toHaveCount(2);
  });

  test("agent run pauses for approval, then completes after approve", async ({ page }) => {
    await page.goto("/agents");
    await page.waitForLoadState("networkidle"); // wait for hydration
    await page.getByRole("button", { name: "Start run" }).click();
    await expect(page.getByTestId("approval-card")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("approval-card")).toContainText("send_report");
    await expect(page.getByTestId("run-status")).toHaveText("awaiting_approval");
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByTestId("run-status")).toHaveText("succeeded", { timeout: 20_000 });
    await expect(page.getByTestId("run-result")).toContainText("approved and published");
    await expect(page.getByTestId("run-trace")).toContainText("send_report");
  });

  test("agent run handles rejection", async ({ page }) => {
    await page.goto("/agents");
    await page.waitForLoadState("networkidle"); // wait for hydration
    await page.getByRole("button", { name: "Start run" }).click();
    await expect(page.getByTestId("approval-card")).toBeVisible({ timeout: 20_000 });
    await page.getByLabel(/Reason/).fill("Numbers need a second look");
    await page.getByRole("button", { name: "Reject" }).click();
    await expect(page.getByTestId("run-result")).toContainText("rejected", { timeout: 20_000 });
    await expect(page.getByTestId("run-events")).toContainText("Reviewer rejected the call");
  });
});
