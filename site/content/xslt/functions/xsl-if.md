---
title: "xsl:if"
seoTitle: "xsl:if — conditional output in XSLT (and when xsl:choose is better)"
description: "Conditionally outputs content when a boolean XPath expression evaluates to true; has no else branch."
date: 2026-04-18T00:00:00Z
version: "1.0"
versionLabel: "XSLT 1.0"
category: "element"
syntax: '<xsl:if test="boolean-expression">'
tags: ["xslt", "reference", "xslt1"]
tryUrl: "https://xsltplayground.com/?xslt=PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPHhzbDpzdHlsZXNoZWV0IHZlcnNpb249IjEuMCIgeG1sbnM6eHNsPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L1hTTC9UcmFuc2Zvcm0iPgogIDx4c2w6b3V0cHV0IG1ldGhvZD0ieG1sIiBpbmRlbnQ9InllcyIvPgoKICA8eHNsOnRlbXBsYXRlIG1hdGNoPSIvaXRlbXMiPgogICAgPHRhYmxlPgogICAgICA8eHNsOmFwcGx5LXRlbXBsYXRlcyBzZWxlY3Q9Iml0ZW0iLz4KICAgIDwvdGFibGU-CiAgPC94c2w6dGVtcGxhdGU-CgogIDx4c2w6dGVtcGxhdGUgbWF0Y2g9Iml0ZW0iPgogICAgPHJvdz4KICAgICAgPHhzbDppZiB0ZXN0PSJAc3RvY2sgPSAwIj4KICAgICAgICA8eHNsOmF0dHJpYnV0ZSBuYW1lPSJjbGFzcyI-b3V0LW9mLXN0b2NrPC94c2w6YXR0cmlidXRlPgogICAgICA8L3hzbDppZj4KICAgICAgPG5hbWU-PHhzbDp2YWx1ZS1vZiBzZWxlY3Q9Ii4iLz48L25hbWU-CiAgICAgIDxzdG9jaz48eHNsOnZhbHVlLW9mIHNlbGVjdD0iQHN0b2NrIi8-PC9zdG9jaz4KICAgIDwvcm93PgogIDwveHNsOnRlbXBsYXRlPgo8L3hzbDpzdHlsZXNoZWV0Pg&xml=PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPGl0ZW1zPgogIDxpdGVtIGlkPSIxIiBzdG9jaz0iNSI-V2lkZ2V0PC9pdGVtPgogIDxpdGVtIGlkPSIyIiBzdG9jaz0iMCI-R2FkZ2V0PC9pdGVtPgogIDxpdGVtIGlkPSIzIiBzdG9jaz0iMTIiPkRvb2hpY2tleTwvaXRlbT4KPC9pdGVtcz4&version=1.0"
---

## Description

`xsl:if` evaluates the XPath expression in its `test` attribute and instantiates its content only when the result is true (or converts to boolean true). When the expression is false, the element and all its children are silently skipped — no output is produced.

Because `xsl:if` has no else branch, use `xsl:choose` with `xsl:when` and `xsl:otherwise` when you need to handle two or more mutually exclusive cases. For a simple true/false toggle, `xsl:if` is more concise and readable.

The `test` expression is evaluated in the current context and can reference context-node content, positional functions like `position()` and `last()`, variables, and any XPath 1.0 expression. Non-boolean results are coerced to boolean according to XPath rules: a non-empty node-set is true, a non-zero number is true, and a non-empty string is true.

## Attributes

| Attribute | Type | Required | Description |
|-----------|------|----------|-------------|
| `test` | Boolean XPath expression | Yes | Expression that controls whether the content is output. |

## Examples

### Conditional row class

**Input XML:**
```xml
<?xml version="1.0" encoding="UTF-8"?>
<items>
  <item id="1" stock="5">Widget</item>
  <item id="2" stock="0">Gadget</item>
  <item id="3" stock="12">Doohickey</item>
</items>
```

**Stylesheet:**
```xml
<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="xml" indent="yes"/>

  <xsl:template match="/items">
    <table>
      <xsl:apply-templates select="item"/>
    </table>
  </xsl:template>

  <xsl:template match="item">
    <row>
      <xsl:if test="@stock = 0">
        <xsl:attribute name="class">out-of-stock</xsl:attribute>
      </xsl:if>
      <name><xsl:value-of select="."/></name>
      <stock><xsl:value-of select="@stock"/></stock>
    </row>
  </xsl:template>
</xsl:stylesheet>
```

**Output:**
```xml
<table>
  <row><name>Widget</name><stock>5</stock></row>
  <row class="out-of-stock"><name>Gadget</name><stock>0</stock></row>
  <row><name>Doohickey</name><stock>12</stock></row>
</table>
```

### Alternate row separator

**Input XML:**
```xml
<?xml version="1.0" encoding="UTF-8"?>
<colors>
  <color>Red</color>
  <color>Green</color>
  <color>Blue</color>
</colors>
```

**Stylesheet:**
```xml
<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="text"/>

  <xsl:template match="/colors">
    <xsl:for-each select="color">
      <xsl:if test="position() > 1">
        <xsl:text>, </xsl:text>
      </xsl:if>
      <xsl:value-of select="."/>
    </xsl:for-each>
  </xsl:template>
</xsl:stylesheet>
```

**Output:**
```
Red, Green, Blue
```

## xsl:if has no else

There is no `xsl:else`. For "if this, otherwise that", use [xsl:choose](../xsl-choose) with one `xsl:when` and an `xsl:otherwise`:

```xml
<xsl:choose>
  <xsl:when test="@stock &gt; 0">In stock</xsl:when>
  <xsl:otherwise>Sold out</xsl:otherwise>
</xsl:choose>
```

In XSLT 2.0 and later, a short either/or value fits in one XPath `if` expression instead:

```xml
<xsl:value-of select="if (@stock &gt; 0) then 'In stock' else 'Sold out'"/>
```

Two `xsl:if` elements with opposite tests also work, but the condition is written twice and the two can drift apart when one is edited.

## Notes

- `xsl:if` cannot appear at the top level of a stylesheet; it is only valid inside a template body.
- An empty node-set converts to boolean `false`, so `<xsl:if test="element-name">` is a safe existence check.
- Comparing a missing attribute to a value (e.g., `@attr = 'x'`) returns `false` rather than raising an error, because the attribute node-set is empty.
- For multiple exclusive branches, use `xsl:choose` instead of chaining several `xsl:if` elements — the latter evaluates all conditions independently, which is rarely the desired behaviour.

## See also

- [xsl:choose](../xsl-choose)
- [xsl:when](../xsl-when)
- [xsl:otherwise](../xsl-otherwise)
