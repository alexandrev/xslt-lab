// The Italian e-invoice viewer (/visualizza-fattura-elettronica/) works
// entirely in the browser: these tests open the sample, an XML and two .p7m
// files, download the PDF, share it, and check that no request the page makes
// carries anything from the invoice, analytics included.
import { test, expect } from "@playwright/test";
import { fileURLToPath } from "url";
import { readFileSync } from "fs";
import { isolate } from "./helpers.js";

const PATH = "/visualizza-fattura-elettronica/";
const fixture = (name) => fileURLToPath(new URL(`../../frontend/src/fattura/__fixtures__/${name}`, import.meta.url));

// Strings that only exist inside the sample invoice.
const MARKERS = ["Termoclima", "termoclima", "BNCLRA80A41A944X", "IT60X0542811101000000123456", "0542811101", "2026/0142", "2026%2F0142", "Bianchi", "Rapportino", "595.55", "595,55"];

// Analytics calls are kept in the page instead of being sent, so the test can
// read exactly what the page would have reported.
async function setup(page) {
  await isolate(page);
  await page.addInitScript(() => {
    window.__events = [];
    window.umami = { track: (name, props) => window.__events.push({ name, props: props ?? null }) };
  });
  const requests = [];
  page.on("request", (r) => requests.push({ url: r.url(), body: r.postData() || "", headers: JSON.stringify(r.headers()) }));
  await page.goto(PATH);
  return { requests, events: () => page.evaluate(() => window.__events) };
}

function expectNoInvoiceData(requests) {
  expect(requests.length).toBeGreaterThan(0);
  for (const r of requests) {
    for (const m of MARKERS) {
      expect(r.url, `request URL carries "${m}"`).not.toContain(m);
      expect(r.body, `request body to ${r.url} carries "${m}"`).not.toContain(m);
      expect(r.headers, `request headers to ${r.url} carry "${m}"`).not.toContain(m);
    }
  }
}

const total = (page) => page.getByTestId("totale").first();

test("the sample invoice opens with its totals", async ({ page }) => {
  const { events } = await setup(page);
  await page.getByRole("button", { name: "Prova con una fattura di esempio" }).click();
  await expect(total(page)).toHaveText(/595,55\s€/);
  await expect(page.locator(".invoice")).toContainText("Termoclima Esempio S.r.l.");
  await expect(page.locator(".invoice")).toContainText("MP05 – Bonifico");
  await expect(page.getByText("Fattura di esempio: aziende, persone")).toBeVisible();
  expect(await events()).toEqual([
    { name: "fattura-aperta", props: { format: "fpr12", p7m: false } },
    { name: "fattura-esempio", props: null },
  ]);
});

for (const [name, p7m] of [
  ["sample.xml", false],
  ["sample.xml.p7m", true],
  ["sample-stream.xml.p7m", true],
  ["sample.xml.p7m.b64", true],
]) {
  test(`uploading ${name} shows the invoice`, async ({ page }) => {
    const { events } = await setup(page);
    await page.locator("#file-input").setInputFiles(fixture(name));
    await expect(total(page)).toHaveText(/595,55\s€/);
    await expect(page.locator(".invoice")).toContainText("IT60 X054 2811 1010 0000 0123 456");
    expect(await events()).toEqual([{ name: "fattura-aperta", props: { format: "fpr12", p7m } }]);
  });
}

test("dropping a file on the page opens it", async ({ page }) => {
  await setup(page);
  const content = readFileSync(fixture("sample.xml.p7m")).toString("base64");
  const dt = await page.evaluateHandle((b64) => {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const t = new DataTransfer();
    t.items.add(new File([bytes], "IT01234567890_0001A.xml.p7m"));
    return t;
  }, content);
  await page.locator("#dropzone").dispatchEvent("drop", { dataTransfer: dt });
  await expect(total(page)).toHaveText(/595,55\s€/);
});

test("Scarica PDF downloads a real PDF named after the invoice", async ({ page }) => {
  const { events } = await setup(page);
  await page.locator("#file-input").setInputFiles(fixture("sample.xml.p7m"));
  await expect(total(page)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Scarica PDF" }).click()]);
  expect(download.suggestedFilename()).toBe("Fattura_2026-0142_Termoclima_Esempio_S_r_l.pdf");
  const bytes = readFileSync(await download.path());
  expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(bytes.length).toBeGreaterThan(5000);
  expect((await events()).map((e) => e.name)).toEqual(["fattura-aperta", "fattura-pdf"]);
});

test("an attachment downloads with its own name", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: "Prova con una fattura di esempio" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Scarica Rapportino/ }).click()]);
  expect(download.suggestedFilename()).toBe("Rapportino_intervento_esempio.pdf");
  expect(readFileSync(await download.path()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
});

test("Condividi shares the PDF file where the Web Share API takes files", async ({ page }) => {
  await page.addInitScript(() => {
    window.__shared = null;
    navigator.canShare = (data) => Boolean(data && data.files && data.files.length);
    navigator.share = async (data) => {
      const f = data.files[0];
      const head = new Uint8Array(await f.slice(0, 5).arrayBuffer());
      window.__shared = { name: f.name, type: f.type, head: String.fromCharCode(...head), keys: Object.keys(data).sort() };
    };
  });
  const { events } = await setup(page);
  await page.getByRole("button", { name: "Prova con una fattura di esempio" }).click();
  await page.getByRole("button", { name: "Condividi" }).click();
  await expect.poll(() => page.evaluate(() => window.__shared)).toEqual({
    name: "Fattura_2026-0142_Termoclima_Esempio_S_r_l.pdf",
    type: "application/pdf",
    head: "%PDF-",
    keys: ["files", "title"],
  });
  expect((await events()).at(-1)).toEqual({ name: "fattura-condividi", props: { method: "share" } });
});

test("without file sharing, Condividi downloads the PDF and copies the link to the tool", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    navigator.canShare = undefined;
  });
  const { events } = await setup(page);
  await page.getByRole("button", { name: "Prova con una fattura di esempio" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Condividi" }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  await expect(page.locator("#action-status")).toContainText("non alla tua fattura");
  // The clipboard API needs a secure origin; over http (CI) the page says the
  // link in the message instead, which the assertion above already covers.
  const clip = await page.evaluate(() => (navigator.clipboard ? navigator.clipboard.readText().catch(() => "") : ""));
  if (clip) expect(clip).toBe("https://xsltplayground.com/visualizza-fattura-elettronica/");
  expect((await events()).at(-1)).toEqual({ name: "fattura-condividi", props: { method: "download" } });
});

test("nothing from the invoice leaves the browser", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { requests, events } = await setup(page);
  await page.locator("#file-input").setInputFiles(fixture("sample-stream.xml.p7m"));
  await expect(total(page)).toBeVisible();
  await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Scarica PDF" }).click()]);
  await page.getByRole("button", { name: "Prova con una fattura di esempio" }).click();
  await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Scarica Rapportino/ }).click()]);
  await page.evaluate(() => {
    window.print = () => {};
  });
  await page.getByRole("button", { name: "Stampa" }).click();
  await page.waitForTimeout(1000);
  expectNoInvoiceData(requests);
  // No URL change either: the invoice is not put in the address bar.
  expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(PATH);
  // Every analytics event carries only the allowed, non-identifying props.
  const allowed = { "fattura-aperta": ["format", "p7m"], "fattura-errore": ["kind"], "fattura-condividi": ["method"] };
  for (const e of await events()) {
    expect(Object.keys(e.props || {}).sort()).toEqual((allowed[e.name] || []).slice().sort());
    for (const m of MARKERS) expect(JSON.stringify(e)).not.toContain(m);
  }
  expect((await events()).map((e) => e.name)).toEqual(["fattura-aperta", "fattura-pdf", "fattura-aperta", "fattura-esempio", "fattura-stampa"]);
});

test("a file that is not an invoice gets an Italian error, reported by kind only", async ({ page }) => {
  const { events } = await setup(page);
  await page.locator("#file-input").setInputFiles({ name: "IT01234567890_0001A_MT_001.xml", mimeType: "text/xml", buffer: Buffer.from('<FileMetadati xmlns="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.0"><IdentificativoSdI>1</IdentificativoSdI></FileMetadati>') });
  await expect(page.getByRole("alert")).toContainText("file dei metadati");
  await page.locator("#file-input").setInputFiles({ name: "rotto.xml.p7m", mimeType: "application/pkcs7-mime", buffer: readFileSync(fixture("sample.xml.p7m")).subarray(0, 3000) });
  await expect(page.getByRole("alert")).toContainText(".p7m è danneggiato");
  expect(await events()).toEqual([
    { name: "fattura-errore", props: { kind: "metadati" } },
    { name: "fattura-errore", props: { kind: "p7m-danneggiato" } },
  ]);
});

test("the page is branded and links to the editor and the Italian article", async ({ page }) => {
  await setup(page);
  await expect(page.getByText("Un servizio gratuito di")).toBeVisible();
  await expect(page.getByText("La fattura non lascia il tuo computer.")).toBeVisible();
  const editor = page.getByRole("link", { name: "Apri l'editor di XSLT Playground →" });
  const href = await editor.getAttribute("href");
  expect(href).toContain("utm_source=xsltplayground");
  expect(href).toContain("utm_medium=tool");
  expect(href).toContain("utm_campaign=fattura");
  await expect(page.locator('a[href="/blog/chrome-xslt/fattura-elettronica-xsl-non-supportato/"]').first()).toBeVisible();
  await expect(page.locator(".ethical-ad")).toHaveCount(1);
  // Its own placement, between the upload box and the invoice (gitea #49).
  await expect(page.locator("#xsltplayground-fattura.ethical-ad")).toHaveCount(1);
  const adBeforeInvoice = await page.evaluate(() =>
    Boolean(document.querySelector(".ea-slot").compareDocumentPosition(document.getElementById("viewer")) & Node.DOCUMENT_POSITION_FOLLOWING));
  expect(adBeforeInvoice).toBe(true);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("no horizontal scroll", async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Prova con una fattura di esempio" }).click();
    await expect(total(page)).toBeVisible();
    const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(scroll).toBeLessThanOrEqual(inner);
  });
});
