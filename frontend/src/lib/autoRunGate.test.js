import { describe, it, expect } from "vitest";
import {
  describeUnfinished,
  findUnfinishedExpression,
  findNotAStylesheet,
} from "./autoRunGate";
import { TEMPLATES, STARTER_STYLESHEET } from "./templates";

const wrap = (body, version = "2.0") =>
  `<xsl:stylesheet version="${version}" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">${body}</xsl:stylesheet>`;

describe("describeUnfinished — expressions that are still being typed", () => {
  // Every one of these came off a day of production logs.
  it.each([
    ["", "is empty"],
    ["   ", "is empty"],
    ["/Shop/Category/", 'stops at "/"'],
    ["/Shop/Category/@", 'stops at "@"'],
    ["current()/", 'stops at "/"'],
    ["../", 'stops at "/"'],
    ["..//", 'stops at "//"'],
    ["./@", 'stops at "@"'],
    ["current()/..[", 'has a [ that is never closed'],
    ["Book[@CategoryId =  ", "has a [ that is never closed"],
    ["concat(@a,", "has a ( that is never closed"],
    ["@Name = 'Programm", "has a quote that is still open"],
    ["$total +", 'stops at "+"'],
    ["@a =", 'stops at "="'],
    ["item[@id = $", 'has a [ that is never closed'],
    ["1 to", 'stops at "to"'],
    ["@a and", 'stops at "and"'],
    // The predicate was typed around an expression that is not written yet.
    ["/Shop/Category[@CategoryId =]", 'stops at "=" inside a bracket'],
    ["/Shop/Category[@CategoryId = ]", 'stops at "=" inside a bracket'],
    ["/Shop/Category[@CategoryId = current()/]", 'stops at "/" inside a bracket'],
    ["/Shop/Category[@Id = current()/@]/@Name", 'stops at "@" inside a bracket'],
    ["item[]", "has an empty predicate"],
    ["concat(@a,)", 'stops at "," inside a bracket'],
  ])("flags %j", (value, reason) => {
    expect(describeUnfinished(value)).toBe(reason);
  });
});

describe("describeUnfinished — expressions it must leave alone", () => {
  it.each([
    "/", // the root pattern, not an abandoned path
    ".",
    "..",
    "*",
    "@*",
    "@id",
    "node()",
    "text()",
    "child::*",
    "//item",
    "/Shop/Category",
    "$total",
    "count(item)",
    "concat(@a, '-', @b)",
    "item[@id = '3']",
    "item[position() > 1]",
    "current()/..",
    "1 to 5",
    "@a and @b",
    "and", // a path selecting <and> children is legal
    "or",
    "to",
    "@price * 1.21",
    "-1",
    "@a - 1",
    "substring(@a, 1, 2)",
    "if ($a) then 'x' else 'y'",
    "for $i in item return $i",
    "@a != @b",
    "'a literal with a ( in it'",
    "'unbalanced ] inside a string'",
    "item[1]/name",
    "xs:date('2026-01-01')",
    "map{'a': 1}",
    // Empty parentheses are a function call, not an unfinished edit.
    "count()",
    "node()",
    "true()",
    "position() > 1",
    "item[position() = last()]",
    "translate(@a, '-', '')",
    "item[not(@b)]",
    "substring(@a, 1, -1)",
    "key('k', @id)[1]",
    "a[@b = 'x'][2]",
  ])("stays quiet on %j", (value) => {
    expect(describeUnfinished(value)).toBeNull();
  });

  it("flags a close with nothing open", () => {
    // Saxon: "Unexpected token \"]\" beyond end of expression" — seven times in
    // one sitting in production, someone who deleted the opening bracket.
    expect(describeUnfinished("item]")).toBe("has a ] with nothing open");
    expect(describeUnfinished("item)")).toBe("has a ) with nothing open");
    // Balanced overall but still wrong on the way through.
    expect(describeUnfinished("a]b[")).toBe("has a ] with nothing open");
    // …and a bracket inside a string is still just text.
    expect(describeUnfinished("concat(']', @a)")).toBeNull();
  });
});

describe("findUnfinishedExpression", () => {
  it("catches the attribute that is not there yet", () => {
    // "Required attribute 'select' is missing" was the single most common
    // error in production: 65 hits on one line in 24 hours.
    expect(
      findUnfinishedExpression(
        wrap(`<xsl:template match="/"><xsl:value-of/></xsl:template>`),
      ).message,
    ).toBe("<xsl:value-of> has no select expression yet");

    expect(
      findUnfinishedExpression(
        wrap(`<xsl:template match="/"><xsl:if>x</xsl:if></xsl:template>`),
      ).message,
    ).toBe("<xsl:if> has no test expression yet");
  });

  it("allows a sequence constructor in place of value-of/@select", () => {
    expect(
      findUnfinishedExpression(
        wrap(
          `<xsl:template match="/"><xsl:value-of><xsl:sequence select="1"/></xsl:value-of></xsl:template>`,
        ),
      ),
    ).toBeNull();
  });

  it("names the attribute and the element it is on", () => {
    const found = findUnfinishedExpression(
      wrap(`<xsl:template match="/"><xsl:for-each select="/Shop/Category/"/></xsl:template>`),
    );
    expect(found.message).toBe(
      'select="/Shop/Category/" on <xsl:for-each> stops at "/"',
    );
  });

  it("ignores attributes that are not expressions", () => {
    expect(
      findUnfinishedExpression(
        wrap(`<xsl:template match="/"><xsl:element name="a-"/></xsl:template>`),
      ),
    ).toBeNull();
  });

  it("says nothing about a document that does not parse", () => {
    // That is the well-formedness gate's job, and it reports it better.
    expect(findUnfinishedExpression(`<xsl:stylesheet><xsl:template`)).toBeNull();
  });

  it("says nothing about an empty editor", () => {
    expect(findUnfinishedExpression("")).toBeNull();
    expect(findUnfinishedExpression("   ")).toBeNull();
  });

  it("passes every stylesheet the app itself ships", () => {
    // The strongest guard against a false positive: if the gate would hold back
    // the starter document or any gallery template, it is wrong.
    expect(findUnfinishedExpression(STARTER_STYLESHEET)).toBeNull();
    // XQuery templates are not stylesheets; language.test.js runs them
    // through the query gate instead.
    for (const template of TEMPLATES.filter((t) => t.version !== "xquery-3.1")) {
      expect(
        findUnfinishedExpression(template.xslt),
        `template ${template.id} must run`,
      ).toBeNull();
    }
  });

  it("stops a declaration whose name has not been typed yet", () => {
    // Taken verbatim from a production log line (2026-09-18): the top XSLT 3.0
    // error was XTSE0020 "Invalid QName {}", once per keystroke, because an
    // attribute that is present but empty passed every check the gate had.
    const found = findUnfinishedExpression(
      `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
         <xsl:variable name="" select="Gran"/>
       </xsl:stylesheet>`,
    );
    expect(found.message).toContain("has no name yet");
  });

  it.each([
    ["xsl:param", '<xsl:param name=""/>'],
    ["xsl:template", '<xsl:template name="  "/>'],
    ["xsl:function", '<xsl:function name=""/>'],
    ["xsl:call-template", '<xsl:template match="/"><xsl:call-template name=""/></xsl:template>'],
    ["xsl:attribute", '<xsl:template match="/"><xsl:attribute name=""/></xsl:template>'],
  ])("stops %s with an empty name", (_label, body) => {
    const xslt = `<xsl:stylesheet version="2.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">${body}</xsl:stylesheet>`;
    expect(findUnfinishedExpression(xslt).message).toContain("has no name yet");
  });

  it.each([
    // A finished name, which is the overwhelmingly common case.
    '<xsl:variable name="total" select="1"/>',
    // An attribute value template: we cannot evaluate it here, so it runs.
    '<xsl:template match="/"><xsl:element name="{$tag}"/></xsl:template>',
    // No @name at all on an element where it is optional — that is not our
    // business, and xsl:template matches on @match instead.
    '<xsl:template match="/"><out/></xsl:template>',
    // An element that carries a @name we deliberately do not police.
    '<xsl:output name="" method="xml"/>',
  ])("leaves %j alone", (body) => {
    const xslt = `<xsl:stylesheet version="2.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">${body}</xsl:stylesheet>`;
    expect(findUnfinishedExpression(xslt)).toBeNull();
  });
});

describe("cost", () => {
  it("skips a stylesheet too large to have been typed", () => {
    const filler = "<xsl:comment>x</xsl:comment>".repeat(3000);
    const big = wrap(
      `${filler}<xsl:template match="/"><xsl:value-of select="/a/"/></xsl:template>`,
    );
    expect(big.length).toBeGreaterThan(64 * 1024);
    expect(findUnfinishedExpression(big)).toBeNull();
  });
});

describe("findNotAStylesheet", () => {
  it("stops an input document pasted into the stylesheet pane", () => {
    // The most common error in production: "The input document is not a
    // stylesheet", once per keystroke.
    const found = findNotAStylesheet("<root><item a='1'/></root>");
    expect(found.message).toContain("<root> is not a stylesheet");
    expect(found.message).toContain("does not declare the XSLT namespace");
  });

  it.each([
    // Every legal shape of a stylesheet has to pass.
    '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>',
    '<xsl:transform version="2.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>',
    // Any prefix, not just "xsl".
    '<x:stylesheet version="1.0" xmlns:x="http://www.w3.org/1999/XSL/Transform"/>',
    // The XSLT namespace as the default one.
    '<stylesheet version="1.0" xmlns="http://www.w3.org/1999/XSL/Transform"/>',
    // Simplified stylesheet: a literal result element carrying xsl:version.
    '<html xsl:version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><p/></html>',
  ])("lets %j through", (xslt) => {
    expect(findNotAStylesheet(xslt)).toBeNull();
  });

  it("says nothing when there is nothing to judge", () => {
    expect(findNotAStylesheet("")).toBeNull();
    expect(findNotAStylesheet("   ")).toBeNull();
    // Not well-formed: the other gate reports that, and reports it better.
    expect(findNotAStylesheet("<root><item")).toBeNull();
  });
});
