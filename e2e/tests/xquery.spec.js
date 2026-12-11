// XQuery 3.1 runs on the Saxon 12 daemon (version "xquery-3.1"), next to the
// three XSLT processors. The backend half checks what the daemon returns; the
// browser half checks that the landing page opens the editor in XQuery mode
// and that the result comes back.
import { test, expect } from "@playwright/test";
import { transform, BACKEND, isolate, trackTransforms } from "./helpers.js";

const XQ = "xquery-3.1";

test("an XQuery runs against the input document", async ({ request }) => {
  const { status, body } = await transform(request, BACKEND, {
    xslt: "count(//x)",
    version: XQ,
    input: "<r><x/><x/><x/></r>",
  });
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body.result).toBe("3");
});

test("an XQuery compile error carries a code and a line", async ({ request }) => {
  const { status, body } = await transform(request, BACKEND, { xslt: "for $x in //x return", version: XQ });
  expect(status).toBe(400);
  expect(body.error).toMatch(/XPST0003: .*\(line \d+\)/);
});

test("an XQuery takes a parameter as an external variable", async ({ request }) => {
  const res = await request.post(`${BACKEND}/transform`, {
    data: {
      xslt: "declare variable $who external; <hello>{$who}</hello>",
      version: XQ,
      parameters: { input: "<a/>", who: "World", unused: "ignored" },
    },
  });
  const body = await res.json();
  expect(res.status(), JSON.stringify(body)).toBe(200);
  expect(body.result.trim()).toBe("<hello>World</hello>");
});

test("the XQuery landing opens the editor in XQuery mode, and it runs", async ({ page }) => {
  await isolate(page);
  const sent = trackTransforms(page);
  await page.goto("/xquery-tester/");
  const cta = page.locator('a.cta-btn[href*="template=xquery"]').first();
  const href = await cta.getAttribute("href");
  expect(href).toContain("utm_campaign=xquery-tester");
  const local = new URL(href.replace("https://xsltplayground.com", ""), page.url());
  await page.goto(local.toString());
  await expect(page.getByRole("combobox", { name: "Language and version" })).toHaveValue(XQ);
  await expect(page.locator(".success-box")).toBeVisible({ timeout: 15_000 });
  expect(sent.some((s) => s.body.version === XQ)).toBe(true);
});
