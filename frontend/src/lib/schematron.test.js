import { describe, expect, it } from "vitest";
import {
  SCHEMATRON_STARTER,
  SCHEMATRON_VERSION,
  XQUERY_STARTER,
  XQUERY_VERSION,
  ALL_VERSIONS,
  detectLanguage,
  isSchematron,
  isXslt,
  languageOf,
  looksLikeSchematron,
  parkedSlots,
  switchWorkspaceLanguage,
  versionLabel,
} from "./language";
import {
  checkWellFormed,
  declaredParamNames,
  detectVersionUpgradeHint,
  injectParamBlock,
  setStylesheetVersion,
  stripParamBlock,
} from "./workspaceUtils";
import { findNotASchematronSchema, findUnfinishedSchematron } from "./autoRunGate";
import { parseSvrl, prettyLocation } from "./svrl";
import { reviewWorkspace } from "./reviewRules";
import { STARTER_STYLESHEET, findTemplate } from "./templates";

const NS = 'xmlns:sch="http://purl.oclc.org/dsdl/schematron"';
const SCHEMA = (body = '<sch:pattern><sch:rule context="/*"><sch:assert test="*">x</sch:assert></sch:rule></sch:pattern>') =>
  `<sch:schema ${NS} queryBinding="xslt2">${body}</sch:schema>`;
const SHEET = (v = "2.0") =>
  `<xsl:stylesheet version="${v}" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><out/></xsl:template></xsl:stylesheet>`;
const opts = { setVersion: setStylesheetVersion, starterStylesheet: STARTER_STYLESHEET };

describe("Schematron as a language", () => {
  it("is a version of its own", () => {
    expect(ALL_VERSIONS).toContain("schematron");
    expect(isSchematron(SCHEMATRON_VERSION)).toBe(true);
    expect(languageOf("schematron")).toBe("schematron");
    expect(languageOf("3.0")).toBe("xslt");
    expect(languageOf(undefined)).toBe("xslt");
    expect(isXslt("schematron")).toBe(false);
    expect(versionLabel("schematron")).toBe("Schematron");
  });

  it("recognises a schema by its root tag, under any prefix", () => {
    expect(looksLikeSchematron(SCHEMA())).toBe(true);
    expect(looksLikeSchematron(`<?xml version="1.0"?>\n<!-- rules -->\n${SCHEMA()}`)).toBe(true);
    expect(looksLikeSchematron('<schema xmlns="http://purl.oclc.org/dsdl/schematron"/>')).toBe(true);
    expect(looksLikeSchematron('<iso:schema xmlns:iso="http://purl.oclc.org/dsdl/schematron"/>')).toBe(true);
    // XSD, Schematron 1.5 and stylesheets are not ISO Schematron.
    expect(looksLikeSchematron('<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"/>')).toBe(false);
    expect(looksLikeSchematron('<sch:schema xmlns:sch="http://www.ascc.net/xml/schematron"/>')).toBe(false);
    expect(looksLikeSchematron(SHEET())).toBe(false);
    expect(detectLanguage(SCHEMA())).toBe("schematron");
    expect(detectLanguage(SHEET())).toBe("xslt");
    expect(detectLanguage("count(//x)")).toBe("xquery");
  });

  it("never gets a param block, a version attribute, param rows or XSLT hints", () => {
    const params = [{ name: "input", value: "<r/>" }, { name: "tolerance", value: "1" }];
    expect(injectParamBlock(SCHEMA(), params, SCHEMATRON_VERSION)).toBe(SCHEMA());
    expect(stripParamBlock(SCHEMA(), SCHEMATRON_VERSION)).toBe(SCHEMA());
    expect(setStylesheetVersion(SHEET("2.0"), "schematron")).toBe(SHEET("2.0"));
    expect(declaredParamNames(SCHEMA('<sch:let name="limit" value="3"/>'), SCHEMATRON_VERSION)).toEqual([]);
    expect(detectVersionUpgradeHint("XPST0017: tokenize(", SCHEMATRON_VERSION, SCHEMA())).toBeNull();
    expect(reviewWorkspace({ xslt: SCHEMA(), inputXml: "<a xmlns='urn:x'/>", version: SCHEMATRON_VERSION })).toEqual([]);
  });

  it("ships a starter schema that is well-formed and passes its own gate", () => {
    expect(checkWellFormed(SCHEMATRON_STARTER)).toBeNull();
    expect(findNotASchematronSchema(SCHEMATRON_STARTER)).toBeNull();
    expect(findUnfinishedSchematron(SCHEMATRON_STARTER)).toBeNull();
  });
});

describe("switching to and from Schematron", () => {
  it("parks a stylesheet and shows the starter schema, then gives it back", () => {
    let tab = { version: "2.0", xslt: SHEET("2.0") };
    tab = switchWorkspaceLanguage(tab, SCHEMATRON_VERSION, opts);
    expect(tab.version).toBe("schematron");
    expect(tab.xslt).toBe(SCHEMATRON_STARTER);
    expect(tab.parked).toEqual({ xslt: SHEET("2.0") });
    tab = { ...tab, xslt: SCHEMA() };
    tab = switchWorkspaceLanguage(tab, "3.0", opts);
    expect(tab.xslt).toBe(SHEET("3.0"));
    expect(tab.parked).toEqual({ schematron: SCHEMA() });
  });

  it("keeps a schema pasted while XSLT was selected", () => {
    const next = switchWorkspaceLanguage({ version: "3.0", xslt: SCHEMA() }, SCHEMATRON_VERSION, opts);
    expect(next.xslt).toBe(SCHEMA());
    expect(next.parked).toBeUndefined();
  });

  it("keeps all three texts across XSLT -> XQuery -> Schematron -> XSLT -> XQuery", () => {
    let tab = { version: "2.0", xslt: SHEET("2.0") };
    tab = switchWorkspaceLanguage(tab, XQUERY_VERSION, opts);
    expect(tab.xslt).toBe(XQUERY_STARTER);
    tab = { ...tab, xslt: "sum(//n)" };
    tab = switchWorkspaceLanguage(tab, SCHEMATRON_VERSION, opts);
    expect(tab.xslt).toBe(SCHEMATRON_STARTER);
    tab = { ...tab, xslt: SCHEMA() };
    tab = switchWorkspaceLanguage(tab, "2.0", opts);
    expect(tab.xslt).toBe(SHEET("2.0"));
    tab = switchWorkspaceLanguage(tab, XQUERY_VERSION, opts);
    expect(tab.xslt).toBe("sum(//n)");
    tab = switchWorkspaceLanguage(tab, SCHEMATRON_VERSION, opts);
    expect(tab.xslt).toBe(SCHEMA());
    expect(tab.parked).toEqual({ xslt: SHEET("2.0"), xquery: "sum(//n)" });
  });

  it("reads the single parked string saved before Schematron existed", () => {
    expect(parkedSlots("count(//x)")).toEqual({ xquery: "count(//x)" });
    expect(parkedSlots(SHEET())).toEqual({ xslt: SHEET() });
    expect(parkedSlots("")).toEqual({});
    expect(parkedSlots(undefined)).toEqual({});
    const next = switchWorkspaceLanguage({ version: XQUERY_VERSION, xslt: "1 + 1", parked: SHEET("1.0") }, "2.0", opts);
    expect(next.xslt).toBe(SHEET("2.0"));
    expect(next.parked).toEqual({ xquery: "1 + 1" });
  });
});

describe("the Schematron auto-run gate", () => {
  it("holds back documents that are not ISO Schematron schemas", () => {
    expect(findNotASchematronSchema(SCHEMA())).toBeNull();
    expect(findNotASchematronSchema(SHEET()).message).toMatch(/XSLT stylesheet.*Schematron is selected/);
    expect(findNotASchematronSchema("<invoice/>").message).toMatch(/<invoice> is not a Schematron schema/);
    expect(findNotASchematronSchema('<schema xmlns="http://www.ascc.net/xml/schematron"/>').message).toMatch(
      /Schematron 1\.5/,
    );
    expect(findNotASchematronSchema("   ").message).toMatch(/empty/);
    // Not XML yet: the well-formedness gate reports that, not this one.
    expect(findNotASchematronSchema("<sch:schema")).toBeNull();
  });

  it("holds back an expression that is still being typed", () => {
    const rule = (attrs) => SCHEMA(`<sch:pattern><sch:rule ${attrs}><sch:assert test="*">x</sch:assert></sch:rule></sch:pattern>`);
    expect(findUnfinishedSchematron(rule('context="/*"'))).toBeNull();
    expect(findUnfinishedSchematron(rule('context="cac:InvoiceLine/"')).message).toMatch(/context=.*<sch:rule> stops at "\/"/);
    expect(findUnfinishedSchematron(rule("")).message).toMatch(/<sch:rule> has no context expression yet/);
    // An abstract rule has no context of its own.
    expect(findUnfinishedSchematron(rule('abstract="true" id="r"'))).toBeNull();
    const assertWith = (test) =>
      SCHEMA(`<sch:pattern><sch:rule context="/*"><sch:assert ${test}>x</sch:assert></sch:rule></sch:pattern>`);
    expect(findUnfinishedSchematron(assertWith('test="sum(//x"')).message).toMatch(/\( that is never closed/);
    expect(findUnfinishedSchematron(assertWith('test="a and"')).message).toMatch(/stops at "and"/);
    expect(findUnfinishedSchematron(assertWith("")).message).toMatch(/<sch:assert> has no test expression yet/);
    expect(
      findUnfinishedSchematron(
        SCHEMA('<sch:pattern><sch:rule context="/*"><sch:report test="1">n=<sch:value-of select="count("/></sch:report></sch:rule></sch:pattern>'),
      ).message,
    ).toMatch(/<sch:value-of>/);
  });
});

const SVRL = `<svrl:schematron-output xmlns:svrl="http://purl.oclc.org/dsdl/svrl" phase="#ALL" title="Invoice rules">
   <svrl:ns-prefix-in-attribute-values prefix="inv" uri="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>
   <svrl:ns-prefix-in-attribute-values prefix="cac" uri="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"/>
   <svrl:active-pattern id="invoice-rules"/>
   <svrl:fired-rule context="/inv:Invoice"/>
   <svrl:failed-assert flag="fatal" id="INV-03" test="abs($lines - $total) le $tolerance"
       location="/Q{urn:oasis:names:specification:ubl:schema:xsd:Invoice-2}Invoice[1]">
      <svrl:text>
        The line amounts add up to 200, but the invoice total says 210.
      </svrl:text>
   </svrl:failed-assert>
   <svrl:fired-rule context="cac:InvoiceLine"/>
   <svrl:successful-report id="INV-05" flag="warning" role="warning" test="x"
       location="/Q{urn:oasis:names:specification:ubl:schema:xsd:Invoice-2}Invoice[1]/Q{urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2}InvoiceLine[2]/Q{urn:other}Note[1]/Q{}plain[1]">
      <svrl:text>Line 2 has a zero amount.</svrl:text>
   </svrl:successful-report>
</svrl:schematron-output>`;

describe("reading the SVRL report", () => {
  it("lists failed assertions and successful reports with their details", () => {
    const r = parseSvrl(SVRL);
    expect(r.title).toBe("Invoice rules");
    expect(r.firedRules).toBe(2);
    expect(r.failedCount).toBe(1);
    expect(r.reportCount).toBe(1);
    expect(r.findings[0]).toEqual({
      kind: "failed-assert",
      id: "INV-03",
      flag: "fatal",
      role: "",
      location: "/inv:Invoice[1]",
      test: "abs($lines - $total) le $tolerance",
      text: "The line amounts add up to 200, but the invoice total says 210.",
    });
    expect(r.findings[1].kind).toBe("successful-report");
    expect(r.findings[1].role).toBe("warning");
    // Known namespaces get their prefix; others only the local name.
    expect(r.findings[1].location).toBe("/inv:Invoice[1]/cac:InvoiceLine[2]/Note[1]/plain[1]");
  });

  it("reports a valid document as having nothing to show", () => {
    const r = parseSvrl(
      '<svrl:schematron-output xmlns:svrl="http://purl.oclc.org/dsdl/svrl"><svrl:fired-rule context="/*"/></svrl:schematron-output>',
    );
    expect(r.failedCount).toBe(0);
    expect(r.findings).toEqual([]);
    expect(r.firedRules).toBe(1);
  });

  it("collects svrl:error and refuses anything that is not SVRL", () => {
    const r = parseSvrl(
      '<svrl:schematron-output xmlns:svrl="http://purl.oclc.org/dsdl/svrl"><svrl:error code="FOAR0001">Division by zero</svrl:error></svrl:schematron-output>',
    );
    expect(r.errors).toEqual(["Division by zero"]);
    expect(parseSvrl("<root/>")).toBeNull();
    expect(parseSvrl("")).toBeNull();
    expect(parseSvrl('<svrl:schematron-output xmlns:svrl="http://purl.oclc.org/dsdl/svrl">')).toBeNull();
  });

  it("shortens fn:path() locations", () => {
    expect(prettyLocation("/Q{}a[1]/Q{urn:x}b[2]", { "urn:x": "x" })).toBe("/a[1]/x:b[2]");
    expect(prettyLocation("")).toBe("");
  });
});

describe("the schematron template", () => {
  it("opens in Schematron mode with a schema and an invoice that pass the gate", () => {
    const t = findTemplate("schematron");
    expect(t).not.toBeNull();
    expect(t.version).toBe("schematron");
    expect(looksLikeSchematron(t.xslt)).toBe(true);
    expect(checkWellFormed(t.xslt)).toBeNull();
    expect(findNotASchematronSchema(t.xslt)).toBeNull();
    expect(findUnfinishedSchematron(t.xslt)).toBeNull();
    expect(t.params[0].name).toBe("input");
    expect(checkWellFormed(t.params[0].value)).toBeNull();
    // The rules are ours; the official artefacts are not bundled.
    for (const id of ["INV-01", "INV-02", "INV-03", "INV-04"]) expect(t.xslt).toContain(`id="${id}"`);
  });
});
