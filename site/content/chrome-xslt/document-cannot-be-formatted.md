---
title: "\"This document cannot be formatted as intended\": Chrome's XSLT message"
seoTitle: "\"This document cannot be formatted as intended. It uses XSLT\" — how to view the page"
description: "Since Chrome 158 (17 November 2026), pages that use XSLT show raw XML, or messages like \"XSL transformation is not supported by your browser\". How to view the page again, how companies can switch XSLT back on until August 2027, and what the site's owner has to change."
date: 2026-11-22T00:00:00Z
tags: ["xslt", "chrome", "deprecation", "migration"]
fatturaCtaForItalian: true
translations:
  it: "chrome-xslt/fattura-elettronica-xsl-non-supportato/"
---

Since Chrome 158, released on **17 November 2026**, some pages show this message instead of their usual content:

> This document cannot be formatted as intended. It uses XSLT, which the browser does not support. You might be able to install a browser extension that allows you to view it.

**Quick answer:** nothing is broken on your computer. The page was built with XSLT, an old way of styling XML that Chrome has now removed. The data is still there, only unformatted. To see the page as before, install the free [XSLT Polyfill extension](/blog/chrome-xslt/xslt-polyfill-extension/) and reload. If your company manages Chrome, IT can switch XSLT back on until August 2027 (see below). If the site is yours, [test its stylesheet outside the browser](https://xsltplayground.com/?template=xml-to-html): that is the first step of every fix.

Some sites show their own wording instead. The most common is below; the fixes are the same.

## "XSL transformation is not supported by your browser"

This message does not come from Chrome itself. It comes from the page: older sites and invoice viewers check whether the browser can run XSLT before using it, and show this text when it cannot. Since Chrome 158 the answer is always no, so the check fails and the page stops there.

It is the same problem with the same fixes: the [XSLT Polyfill extension](/blog/chrome-xslt/xslt-polyfill-extension/) to see the page, the enterprise policy below if your company depends on it, and a server-side transformation if the site is yours. It often appears when opening Italian e-invoices (*fattura elettronica*) in the browser.

> **Fattura elettronica?** [Aprila qui con il nostro visualizzatore gratuito](https://xsltplayground.com/visualizza-fattura-elettronica/?utm_source=xsltplayground&utm_medium=blog&utm_campaign=fattura): trascina il file .xml o .xml.p7m e vedi la fattura, scaricala in PDF o condividila. La fattura non lascia il tuo computer. Spiegazione completa [in italiano](/blog/chrome-xslt/fattura-elettronica-xsl-non-supportato/).

## You only want to see the page

In order of effort:

1. **Install the extension.** [XSLT Polyfill](/blog/chrome-xslt/xslt-polyfill-extension/) puts the missing feature back for XML pages that need it and leaves every other page alone. Reload the page after installing it. It is the extension the message itself is pointing at.
2. **Try another browser.** Firefox and Safari still render many of these pages, though both have said they plan to remove XSLT too, so this is a stopgap.
3. **Tell the site's owner.** The real fix is on their side. Send them the link to this page.

Without any of these, you see the page's raw XML: tags and text with no layout. It is harmless, and reading it directly is sometimes enough to find what you came for.

## Your company depends on the page

Chrome has an enterprise policy, **`XSLTEnabled`**, that keeps XSLT working on managed browsers until **Chrome 176 (17 August 2027)**. After that it stops working too. Your IT department sets it from the [Chrome Enterprise policy list](https://chromeenterprise.google/policies/). There is no supported switch in `chrome://flags` for regular users.

Use that time to get the page fixed, because the policy is a bridge, not a solution.

## The site is yours

Chrome no longer runs XSLT, so the transformation has to happen somewhere else. One of two things triggers the message:

- **A `<?xml-stylesheet?>` line** at the top of an XML document (feeds, sitemaps, reports served as XML). Chrome now shows the raw XML.
- **A call to `XSLTProcessor`** in JavaScript. It no longer exists, so `new XSLTProcessor()` throws `ReferenceError: XSLTProcessor is not defined` and everything after it on that code path stops. [How to fix "XSLTProcessor is not defined"](/blog/xslt/errors/xsltprocessor-is-not-defined/).

If you need time, Chrome's **origin trial** keeps XSLT working for your visitors on your origin until Chrome 176 (August 2027). Register the origin, serve the token, and nobody needs the extension in the meantime.

The permanent fixes are moving the transformation to the server, precompiling at build time, or shipping a JavaScript polyfill. Their trade-offs are in [Chrome removed XSLT: what breaks and what to do](/blog/posts/chrome-removing-xslt-what-to-do/). If the page is a feed, read [your RSS feed's stylesheet stopped rendering](/blog/chrome-xslt/rss-feed-stylesheet/) first: the fix is usually small.

### Start by running the stylesheet outside the browser

Every fix ends with your stylesheet running on something other than Chrome. Browser XSLT was always XSLT 1.0, with its own tolerances, so check the stylesheet still produces what the browser used to show before you plan around it. [Open XSLT Playground](https://xsltplayground.com/?template=xml-to-html), paste the stylesheet and a sample of the XML, and run it with a real XSLT 1.0 processor. To check that the output matches what the browser produced, compare the two with an [XML diff](https://kotej.app/xml-diff/) that ignores indentation and attribute order. If it matches, the rest of the migration is plumbing.
