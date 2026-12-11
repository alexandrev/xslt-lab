---
title: "ReferenceError: XSLTProcessor is not defined"
errorMessage: "Uncaught ReferenceError: XSLTProcessor is not defined"
seoTitle: "\"XSLTProcessor is not defined\": why it started after Chrome 158 and how to fix it"
description: "Chrome 158 removed the XSLTProcessor JavaScript API on 17 November 2026, so any page or app that calls it now throws this ReferenceError. What to do if you only use the app, and how to fix the code if it is yours."
date: 2026-12-11T00:00:00Z
category: "Browser error"
versionLabel: "XSLT 1.0 (browser)"
tags: ["xslt", "reference", "errors", "chrome"]
---

## What it means

`XSLTProcessor` is the JavaScript API browsers used to run XSLT inside a web page. **Chrome removed it in Chrome 158, on 17 November 2026**, and Edge turns it off from Edge 159. Code that still does this:

```js
const processor = new XSLTProcessor();
processor.importStylesheet(xsl);
const fragment = processor.transformToFragment(xml, document);
```

now fails on the first line with `ReferenceError: XSLTProcessor is not defined`, and nothing after it on that code path runs. That is why the error usually comes with a blank panel, a report that does not render or a button that does nothing.

Apps wrap it in their own messages, so you may see it as *"Error in XML transform. XSLTProcessor is not defined"*, *"undefined: XSLTProcessor is not defined"* or *"Error occurred while trying to transform"*.

## You use the app, you did not write it

Nothing is wrong with your computer. The app's code needs updating, and only its vendor can do that. Meanwhile:

1. **Install the XSLT Polyfill extension.** It puts `XSLTProcessor` back in the browser for the pages that need it. [How the extension works](/blog/chrome-xslt/xslt-polyfill-extension/).
2. **Ask your IT department** about the `XSLTEnabled` policy. On managed Chrome it keeps XSLT working until Chrome 176 (August 2027). See [the details](/blog/chrome-xslt/document-cannot-be-formatted/#your-company-depends-on-the-page).
3. **Report it to the vendor**, quoting the exact error. Many vendors have already shipped fixes.

Firefox and Safari still have `XSLTProcessor` for now, so another browser can be a stopgap.

## The code is yours

Find every call site first:

```sh
grep -rn "XSLTProcessor\|transformToFragment\|transformToDocument" src/
```

Then pick one of these, from quickest to most durable:

- **Load the polyfill** for browsers without the API. Chrome's team points to a JavaScript/WebAssembly polyfill that recreates `XSLTProcessor`. Load it only when needed:

  ```js
  if (typeof XSLTProcessor === "undefined") {
    await import("/vendor/xslt-polyfill.js");
  }
  ```

  It is a bridge: you now ship and patch an XSLT engine yourself.
- **Transform on the server** and send HTML to the browser. Any server-side processor works (Saxon, libxslt, .NET, PHP), and you gain XSLT 2.0/3.0 if you want it.
- **Transform at build time**, if the XML does not change per request.

The trade-offs are in [Chrome removed XSLT: what broke and what to do](/blog/posts/chrome-removing-xslt-what-to-do/).

## Check the stylesheet still works outside the browser

Browser XSLT was always XSLT 1.0, with its own tolerances. Before moving it to a server or a polyfill, run the stylesheet and a sample input in [XSLT Playground](https://xsltplayground.com/?template=xml-to-html) with version 1.0. If the output matches what the browser showed, the rest is plumbing. For more than a couple of samples, [compare the old and new outputs across a folder of inputs](https://kotej.app/guides/test-xslt-migration-output/).
