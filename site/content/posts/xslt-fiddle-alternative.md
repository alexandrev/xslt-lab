---
title: "XSLT Fiddle is offline: where to run XSLT now"
seoTitle: "XSLT Fiddle offline? Alternatives that run XSLT 3.0 on Saxon"
description: "The classic XSLT Fiddle at xsltfiddle.liberty-development.net is offline because it ran out of database quota. Its author's own replacements, and other free tools that run XSLT 1.0, 2.0 and 3.0, with what each one does differently."
date: 2026-12-11T00:00:00Z
tags: ["xslt", "xslt3", "online", "tools", "saxon", "comparison"]
---

If you opened **XSLT Fiddle** (`xsltfiddle.liberty-development.net`) and got a notice instead of the editor, the site is down on purpose. Its page says the fiddle *"is currently offline, as it has reached its db quota limits"*. That was still the case when we checked on 11 December 2026.

XSLT Fiddle is Martin Honnen's tool, and for years it was where people on Stack Overflow shared runnable XSLT examples. Old links to saved fiddles do not open while it is offline.

## The author's own replacements

The offline notice points to these. They are the closest thing to the original, made by the same person:

- **[XSLT Fiddle beta](https://xsltfiddle-beta.liberty-development.net/)**: the same kind of editor, with XML or JSON input, auto-transform and result documents.
- **[SaxonJS XSLT 3 Fiddle](https://martin-honnen.github.io/xslt3fiddle/)**: runs XSLT 3.0 in your browser with SaxonJS 2.7. Nothing leaves your machine. Its behaviour can differ from Saxon on Java in places, because SaxonJS is a separate implementation.
- **[CheerpJ Saxon HE 12 workbench](https://martin-honnen.github.io/cheerpj3-saxonhe12-fiddle/)**: the Java Saxon HE 12 running in the browser through CheerpJ, for XSLT 3.0, XQuery 3.1, XPath 3.1 and XSD. The first load is slow while the Java runtime starts.
- On Windows, his desktop apps: [XSLT, XQuery, XPath Notepad](https://github.com/martin-honnen/XSLT_XQuery_XPath_Notepad/releases) and [XML Toolbox](https://github.com/martin-honnen/XMLWPFToolbox/releases), both on Saxon 12.

## XSLT Playground

[XSLT Playground](https://xsltplayground.com/) is our own free editor, so weigh this section accordingly. It runs the stylesheet on a server rather than in the browser, and it picks a real processor for each version:

| Version | Processor |
|---|---|
| XSLT 1.0 | XSLTC (the JDK's XSLT 1.0 processor) |
| XSLT 2.0 | Saxon 9 HE |
| XSLT 3.0 | Saxon 12 HE |

That matters when you need to know how a stylesheet behaves on the version it targets: XSLT 1.0 really runs as 1.0 instead of in Saxon's backwards-compatible mode. On top of that it has several named inputs and parameters, a trace of variable values (XSLT 2.0 and 3.0), `xsl:result-document` outputs shown as separate results, version history and share links. Share links carry the stylesheet and input in the URL itself, so they keep working without a database behind them.

What it does not do: run in your browser. Your stylesheet and input go to our server to be transformed, so do not paste confidential data. It also does not run SaxonJS.

## Which one to use

- **You want the old XSLT Fiddle experience**: the beta, from the same author.
- **Your data must not leave your machine**: the SaxonJS fiddle or the CheerpJ workbench, which both run in the browser.
- **You need XSLT 1.0 or 2.0 exactly as a 1.0 or 2.0 processor runs it, or several inputs and a trace**: [XSLT Playground](https://xsltplayground.com/).
- **You are answering a Stack Overflow question**: whichever produces a link others can open. A Playground share link needs nothing stored on a server.

For a wider comparison, including tools that only support XSLT 1.0, see [the best free online XSLT 3.0 testers](/blog/posts/best-online-xslt-3-testers/).
