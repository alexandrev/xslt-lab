// Schematron runs on the Saxon 12 daemon (version "schematron"): the schema is
// transpiled with SchXslt2 and the stylesheet that comes out validates the
// input. The backend half checks the SVRL report and that the sandbox holds
// for everything a schema can load; the browser half checks that
// /?template=schematron opens in Schematron mode and shows the summary.
import { test, expect } from "@playwright/test";
import { transform, BACKEND, isolate, trackTransforms } from "./helpers.js";

const V = "schematron";
const SCH = (body, extra = "") =>
  `<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"${extra}>${body}</sch:schema>`;
const RULES = SCH(`
  <sch:pattern>
    <sch:rule context="/invoice">
      <sch:assert id="has-id" test="normalize-space(@id) != ''">An invoice needs an id.</sch:assert>
      <sch:assert id="sum" test="sum(line/@amount) = number(@total)">Lines add up to <sch:value-of select="sum(line/@amount)"/>.</sch:assert>
    </sch:rule>
    <sch:rule context="line">
      <sch:assert id="vat" test="@vat = ('S', 'Z', 'E')">VAT code <sch:value-of select="@vat"/> is unknown.</sch:assert>
    </sch:rule>
  </sch:pattern>`);
const failedIds = (svrl) => [...svrl.matchAll(/<svrl:failed-assert\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);

test("a valid document has no failed assertions", async ({ request }) => {
  const { status, body } = await transform(request, BACKEND, {
    xslt: RULES,
    version: V,
    input: '<invoice id="A1" total="30"><line amount="10" vat="S"/><line amount="20" vat="Z"/></invoice>',
  });
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body.result).toContain("<svrl:schematron-output");
  expect(failedIds(body.result)).toEqual([]);
});

test("an invalid document reports the failed assertions by id", async ({ request }) => {
  const { status, body } = await transform(request, BACKEND, {
    xslt: RULES,
    version: V,
    input: '<invoice id="A1" total="99"><line amount="10" vat="S"/><line amount="20" vat="X"/></invoice>',
  });
  expect(status, JSON.stringify(body)).toBe(200);
  expect(failedIds(body.result)).toEqual(["sum", "vat"]);
  expect(body.result).toContain("Lines add up to 30.");
});

test("a syntax error in a rule is located in the schema", async ({ request }) => {
  const { status, body } = await transform(request, BACKEND, {
    xslt: SCH('\n<sch:pattern>\n<sch:rule context="/*">\n<sch:assert test="sum(//x">x</sch:assert>\n</sch:rule></sch:pattern>'),
    version: V,
  });
  expect(status).toBe(400);
  expect(body.error).toMatch(/^XPST0003: .*<sch:assert test="sum\(\/\/x"> \(line 4\)$/);
});

test("a stylesheet is not taken for a schema", async ({ request }) => {
  const { status, body } = await transform(request, BACKEND, {
    xslt: '<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>',
    version: V,
  });
  expect(status).toBe(400);
  expect(body.error).toMatch(/^Not a Schematron schema: .*pick an XSLT version/);
});

for (const [name, schema, refused] of [
  ["sch:include of a local file", SCH('<sch:include href="file:///etc/passwd"/>'), "file:///etc/passwd"],
  ["a relative sch:include", SCH('<sch:include href="secret.sch"/>'), "secret.sch"],
  [
    "doc() of a local file in a rule",
    SCH(`<sch:pattern><sch:rule context="/*"><sch:assert test="false()"><sch:value-of select="doc('file:///etc/hostname')"/></sch:assert></sch:rule></sch:pattern>`),
    "file:///etc/hostname",
  ],
  [
    "unparsed-text() of a local file in a rule",
    SCH(`<sch:pattern><sch:rule context="/*"><sch:assert test="false()"><sch:value-of select="unparsed-text('/etc/hostname')"/></sch:assert></sch:rule></sch:pattern>`),
    "/etc/hostname",
  ],
  [
    "doc() of a LAN address in a rule",
    SCH(`<sch:pattern><sch:rule context="/*"><sch:assert test="false()"><sch:value-of select="string(doc('http://192.168.1.1/'))"/></sch:assert></sch:rule></sch:pattern>`),
    "http://192.168.1.1/",
  ],
]) {
  test(`the sandbox refuses ${name}`, async ({ request }) => {
    const { status, body } = await transform(request, BACKEND, { xslt: schema, version: V });
    expect(status, JSON.stringify(body)).toBe(400);
    expect(body.error).toContain(refused);
    expect(body.error).toMatch(/is not allowed/);
    expect(body.error).not.toMatch(/root:|localhost/);
  });
}

test("/?template=schematron opens in Schematron mode and summarises the report", async ({ page }) => {
  await isolate(page);
  const sent = trackTransforms(page);
  await page.goto("/?template=schematron");
  await expect(page.getByRole("combobox", { name: "Language and version" })).toHaveValue(V);
  const summary = page.getByRole("region", { name: "Schematron validation summary" });
  await expect(summary).toBeVisible({ timeout: 15_000 });
  await expect(summary).toContainText("2 failed assertions");
  await expect(summary).toContainText("INV-03");
  await expect(summary).toContainText("INV-04");
  await expect(summary).toContainText('VAT category code "X"');
  expect(sent.some((s) => s.body.version === V)).toBe(true);
});
