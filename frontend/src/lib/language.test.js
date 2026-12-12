import { describe, expect, it } from "vitest";
import {
  XQUERY_STARTER,
  XQUERY_VERSION,
  extractXQueryExternalNames,
  isXQuery,
  looksLikeStylesheet,
  looksLikeXQuery,
  switchWorkspaceLanguage,
  versionLabel,
} from "./language";
import { findUnfinishedQuery, findStylesheetAsQuery } from "./autoRunGate";
import {
  setStylesheetVersion,
  injectParamBlock,
  stripParamBlock,
  addParams,
  detectVersionUpgradeHint,
} from "./workspaceUtils";
import { reviewWorkspace } from "./reviewRules";
import { STARTER_STYLESHEET, TEMPLATES, findTemplate } from "./templates";

const SHEET = (v = "2.0") =>
  `<xsl:stylesheet version="${v}" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><out/></xsl:template></xsl:stylesheet>`;
const opts = { setVersion: setStylesheetVersion, starterStylesheet: STARTER_STYLESHEET };

describe("version helpers", () => {
  it("knows XQuery from XSLT", () => {
    expect(isXQuery(XQUERY_VERSION)).toBe(true);
    expect(isXQuery("3.0")).toBe(false);
    expect(versionLabel("xquery-3.1")).toBe("XQuery 3.1");
    expect(versionLabel("2.0")).toBe("XSLT 2.0");
  });

  it("never writes an XQuery version into a stylesheet", () => {
    expect(setStylesheetVersion(SHEET("2.0"), "xquery-3.1")).toBe(SHEET("2.0"));
    expect(setStylesheetVersion(SHEET("2.0"), "3.0")).toBe(SHEET("3.0"));
  });

  it("leaves a query alone in the param block helpers", () => {
    const q = 'declare variable $x external; <a>{$x}</a>';
    const params = [{ name: "input", value: "<r/>" }, { name: "x", value: "1" }];
    expect(injectParamBlock(q, params, XQUERY_VERSION)).toBe(q);
    // Even a query that builds a stylesheet as its output.
    const builder = `<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">{ () }</xsl:stylesheet>`;
    expect(injectParamBlock(builder, params, XQUERY_VERSION)).toBe(builder);
    expect(stripParamBlock(builder, XQUERY_VERSION)).toBe(builder);
    // XSLT behaviour is unchanged.
    expect(injectParamBlock(SHEET(), params, "2.0")).toContain('<xsl:param name="x"/>');
  });

  it("does not suggest an XSLT upgrade for a query, nor review it as a stylesheet", () => {
    expect(detectVersionUpgradeHint("XPST0017: tokenize(", XQUERY_VERSION, "tokenize('a b')")).toBeNull();
    expect(
      reviewWorkspace({ xslt: "<out xmlns='urn:x'>{//a}</out>", inputXml: "<a/>", version: XQUERY_VERSION }),
    ).toEqual([]);
  });
});

describe("telling a query from a stylesheet", () => {
  it("recognises stylesheets by their root tag", () => {
    expect(looksLikeStylesheet(SHEET())).toBe(true);
    expect(looksLikeStylesheet(`<?xml version="1.0"?>\n<!-- c -->\n${SHEET()}`)).toBe(true);
    expect(looksLikeStylesheet('<html xsl:version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>')).toBe(true);
    expect(looksLikeStylesheet("<report>{count(//x)}</report>")).toBe(false);
    expect(looksLikeStylesheet("count(//x)")).toBe(false);
  });

  it("recognises the usual openings of a query", () => {
    expect(looksLikeXQuery('xquery version "3.1"; 1')).toBe(true);
    expect(looksLikeXQuery("(: c :) declare variable $x external; $x")).toBe(true);
    expect(looksLikeXQuery("for $o in //order return $o")).toBe(true);
    expect(looksLikeXQuery("let $n := 1 return $n")).toBe(true);
    expect(looksLikeXQuery(SHEET())).toBe(false);
    expect(looksLikeXQuery("<root/>")).toBe(false);
  });
});

describe("switchWorkspaceLanguage", () => {
  it("only changes the version attribute within XSLT", () => {
    const tab = { version: "1.0", xslt: SHEET("1.0") };
    expect(switchWorkspaceLanguage(tab, "3.0", opts)).toEqual({ version: "3.0", xslt: SHEET("3.0") });
  });

  it("parks a stylesheet and shows the starter query", () => {
    const next = switchWorkspaceLanguage({ version: "2.0", xslt: SHEET() }, XQUERY_VERSION, opts);
    expect(next.version).toBe(XQUERY_VERSION);
    expect(next.xslt).toBe(XQUERY_STARTER);
    expect(next.parked).toEqual({ xslt: SHEET() });
  });

  it("keeps a query that was pasted while XSLT was selected", () => {
    const q = "count(//x)";
    const next = switchWorkspaceLanguage({ version: "3.0", xslt: q }, XQUERY_VERSION, opts);
    expect(next.xslt).toBe(q);
    expect(next.parked).toBeUndefined();
  });

  it("round-trips both texts", () => {
    let tab = { version: "2.0", xslt: SHEET("2.0") };
    tab = switchWorkspaceLanguage(tab, XQUERY_VERSION, opts);
    tab = { ...tab, xslt: "sum(//n)" }; // the user writes a query
    tab = switchWorkspaceLanguage(tab, "3.0", opts);
    expect(tab.xslt).toBe(SHEET("3.0"));
    expect(tab.parked).toEqual({ xquery: "sum(//n)" });
    tab = switchWorkspaceLanguage(tab, XQUERY_VERSION, opts);
    expect(tab.xslt).toBe("sum(//n)");
    expect(tab.parked).toEqual({ xslt: SHEET("3.0") });
  });

  it("falls back to the starter stylesheet at the chosen version", () => {
    const next = switchWorkspaceLanguage({ version: XQUERY_VERSION, xslt: "1 + 1" }, "2.0", opts);
    expect(next.xslt).toBe(setStylesheetVersion(STARTER_STYLESHEET, "2.0"));
    expect(next.parked).toEqual({ xquery: "1 + 1" });
  });

  it("keeps a stylesheet pasted while XQuery was selected", () => {
    const next = switchWorkspaceLanguage({ version: XQUERY_VERSION, xslt: SHEET("1.0") }, "2.0", opts);
    expect(next.xslt).toBe(SHEET("2.0"));
  });
});

describe("external variables as parameters", () => {
  it("finds declare variable … external", () => {
    const q = `declare variable $country external;
declare variable $limit as xs:integer external := 10;
(: declare variable $commented external; :)
declare variable $internal := 3;
//order[@country = $country]`;
    expect(extractXQueryExternalNames(q)).toEqual(["country", "limit"]);
  });

  it("adds them to the parameter list of an XQuery tab only", () => {
    const tab = { version: XQUERY_VERSION, params: [{ name: "input", value: "<r/>" }] };
    const params = addParams("declare variable $who external; $who", tab);
    expect(params.map((p) => p.name)).toEqual(["input", "who"]);
    const xsltTab = { ...tab, version: "3.0" };
    expect(addParams("declare variable $who external; $who", xsltTab).map((p) => p.name)).toEqual(["input"]);
  });
});

describe("XQuery auto-run gate", () => {
  it.each([
    ["", "is empty"],
    ["   ", "is empty"],
    ["(: just a comment", "comment is still open"],
    ["(: done :)", "only comments"],
    ["//order/", 'stops at "/"'],
    ["//order//", 'stops at "//"'],
    ["//order[", 'stops at "["'],
    ["count(", 'stops at "("'],
    ["<a>{", 'stops at "{"'],
    ["for $o in //order return", 'stops at "return"'],
    ["for $o in", 'stops at "in"'],
    ["let $x :=", 'stops at ":="'],
    ["1 +", 'stops at "+"'],
    ["//order[@id =", 'stops at "="'],
    ["//order where", 'stops at "where"'],
  ])("holds back %j", (query, reason) => {
    expect(findUnfinishedQuery(query)?.message).toContain(reason);
  });

  it.each([
    "count(//x)",
    "/",
    "//*",
    "<a/>",
    "<summary>{//order/@id/string()}</summary>",
    "(1, 2, 3)",
    "//order (: trailing note :)",
    'declare variable $x external; $x',
    'map { "a": 1 }',
    "for $o in //order return $o",
    "<p>Is it done? Not yet, don't stop</p>",
  ])("runs %j", (query) => {
    expect(findUnfinishedQuery(query)).toBeNull();
  });

  it("passes the starter query and every XQuery template", () => {
    expect(findUnfinishedQuery(XQUERY_STARTER)).toBeNull();
    const queries = TEMPLATES.filter((t) => isXQuery(t.version));
    expect(queries.length).toBeGreaterThan(0);
    for (const t of queries) {
      expect(findUnfinishedQuery(t.xslt), `template ${t.id} must run`).toBeNull();
      expect(findStylesheetAsQuery(t.xslt), `template ${t.id} is not a stylesheet`).toBeNull();
    }
  });

  it("holds back a stylesheet run as a query", () => {
    expect(findStylesheetAsQuery(SHEET())?.message).toContain("XSLT stylesheet");
    expect(findStylesheetAsQuery("<report>{1}</report>")).toBeNull();
  });

  it("ships an xquery template with input XML", () => {
    const t = findTemplate("xquery");
    expect(t.version).toBe(XQUERY_VERSION);
    expect(t.params[0].value.trim().startsWith("<")).toBe(true);
  });
});
