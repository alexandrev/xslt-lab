---
title: "Markup in the document following the root element must be well-formed"
errorMessage: "org.xml.sax.SAXParseException: The markup in the document following the root element must be well-formed."
seoTitle: "\"The markup in the document following the root element must be well-formed\": cause and fix"
description: "This SAXParseException means there is content after the root element's closing tag: two XML documents pasted together, or a list of elements with no wrapper. How to find it and fix it, with an example you can run."
date: 2026-07-02T00:00:00Z
category: "XML parsing error"
versionLabel: "All versions"
tags: ["xslt", "reference", "errors", "xml"]
tryUrl: "https://xsltplayground.com/?xslt=PHhzbDpzdHlsZXNoZWV0IHZlcnNpb249IjEuMCIgeG1sbnM6eHNsPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L1hTTC9UcmFuc2Zvcm0iPgogIDx4c2w6b3V0cHV0IG1ldGhvZD0ieG1sIiBpbmRlbnQ9InllcyIvPgogIDx4c2w6dGVtcGxhdGUgbWF0Y2g9Ii8iPgogICAgPGNvcHk-PHhzbDpjb3B5LW9mIHNlbGVjdD0iLiIvPjwvY29weT4KICA8L3hzbDp0ZW1wbGF0ZT4KPC94c2w6c3R5bGVzaGVldD4&xml=PG9yZGVyIGlkPSIxIj48dG90YWw-MTIwLjUwPC90b3RhbD48L29yZGVyPgo8b3JkZXIgaWQ9IjIiPjx0b3RhbD44MC4wMDwvdG90YWw-PC9vcmRlcj4&version=1.0"
---

## What it means

An XML document has exactly **one** root element. Once the parser sees the root close, only comments, PIs and whitespace may follow. Any further element or text raises this error.

## Common causes

1. **Concatenated documents.** Log pipelines and batch exports often append documents into one file:

```xml
<order id="1">…</order>
<order id="2">…</order>   <!-- error: second root -->
```

2. **A fragment list** returned by an API or built by string concatenation, with no enclosing element.
3. **Leftover text/markup** after the root when hand-editing a file.

## How to fix it

- Wrap the fragments in a single container element:

```xml
<orders>
  <order id="1">…</order>
  <order id="2">…</order>
</orders>
```

- If you cannot change the producer, wrap at read time (`concat('<wrap>', $raw, '</wrap>')` before parsing with `parse-xml()` in XSLT 3.0, or wrap in your ingestion code).
- In [XSLT Playground](https://xsltplayground.com/), paste the wrapped version and your stylesheet can iterate `wrap/order` normally.

## The "preceding" version: "The markup in the document preceding the root element must be well-formed"

The sister error points the other way: something **before** the root element is broken. Typical causes are a malformed `<?xml ...?>` declaration or `<!DOCTYPE>`, an unclosed comment, or a stray `<` in text before the first element. If the problem is text or a byte-order mark before the declaration, you get [Content is not allowed in prolog](/blog/xslt/errors/content-not-allowed-in-prolog/) instead.

