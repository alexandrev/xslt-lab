// XQuery 3.1 lives next to XSLT 1.0/2.0/3.0 in the version menu. A workspace's
// `version` is either an XSLT version or XQUERY_VERSION; everything that keys
// off the stylesheet text asks isXQuery() first.
import { findStylesheetAsQuery } from "./autoRunGate";

export const XQUERY_VERSION = "xquery-3.1";
export const XSLT_VERSIONS = ["1.0", "2.0", "3.0"];
// Every value the version menu, ?v= and share links accept.
export const ALL_VERSIONS = [...XSLT_VERSIONS, XQUERY_VERSION];

export function isXQuery(version) {
  return version === XQUERY_VERSION;
}

// What the menu and messages call a version: "XSLT 2.0", "XQuery 3.1".
export function versionLabel(version) {
  return isXQuery(version) ? "XQuery 3.1" : `XSLT ${version || "1.0"}`;
}

// The query a workspace starts from when it is switched to XQuery and has
// nothing of its own to show. It reads whatever input is already there, so the
// first run produces something instead of an error.
export const XQUERY_STARTER = `xquery version "3.1";

(: The input XML is the context item: paths start from it. :)
<elements count="{count(/*/*)}">{
  for $e in /*/*
  return <element name="{name($e)}"/>
}</elements>`;

// True when the text is an XSLT stylesheet: its root tag mentions the XSLT
// namespace (xsl:stylesheet, or a simplified stylesheet declaring it). A cheap
// look at the first tag, no parse.
export function looksLikeStylesheet(text) {
  return Boolean(findStylesheetAsQuery(text));
}

// The usual openings of a query. Used to tell someone running XQuery as XSLT
// which menu entry they want; never to block anything.
export function looksLikeXQuery(text) {
  if (!text) return false;
  const t = text.replace(/^\s*(?:\(:[\s\S]*?:\)\s*)*/, "");
  return /^(?:xquery\s+version\b|declare\s+(?:namespace|variable|function|option|default|boundary-space|ordering|context)\b|module\s+namespace\b|import\s+(?:module|schema)\b|(?:for|let)\s+\$)/.test(t);
}

// The workspace after its version menu changes to `next`. Within XSLT only the
// stylesheet's version attribute changes (setVersion does that). Across the
// XSLT/XQuery line the editor text cannot mean the same thing in both, so:
//  - text that already belongs to the new language (a query pasted while XSLT
//    was selected, which is usually why someone switches) stays;
//  - otherwise it is parked on the tab and the text parked there by the last
//    switch comes back, or the new language's starter if there is none.
// Switching back and forth therefore never loses either text.
export function switchWorkspaceLanguage(tab, next, { setVersion, starterStylesheet }) {
  const from = tab.version;
  if (isXQuery(from) === isXQuery(next)) {
    return isXQuery(next)
      ? { ...tab, version: next }
      : { ...tab, version: next, xslt: setVersion(tab.xslt, next) };
  }
  const text = tab.xslt || "";
  const parked = typeof tab.parked === "string" ? tab.parked : "";
  if (isXQuery(next)) {
    if (!looksLikeStylesheet(text)) {
      return { ...tab, version: next };
    }
    const restored = parked && !looksLikeStylesheet(parked) ? parked : XQUERY_STARTER;
    return { ...tab, version: next, xslt: restored, parked: text };
  }
  if (looksLikeStylesheet(text)) {
    return { ...tab, version: next, xslt: setVersion(text, next) };
  }
  const restored = parked && looksLikeStylesheet(parked) ? parked : starterStylesheet;
  return {
    ...tab,
    version: next,
    xslt: setVersion(restored, next),
    // An empty query is nothing worth keeping.
    parked: text.trim() ? text : parked,
  };
}

// `declare variable $name external;` (with or without a type or default) is
// how a query takes a parameter: the backend binds each parameter row by name.
export function extractXQueryExternalNames(text) {
  if (!text) return [];
  const noComments = text.replace(/\(:[\s\S]*?:\)/g, " ");
  const names = new Set();
  const re = /\bdeclare\s+variable\s+\$([A-Za-z_][\w.-]*)(?:\s+as\s+[^;]*?)?\s+external\b/g;
  let m;
  while ((m = re.exec(noComments))) names.add(m[1]);
  return Array.from(names);
}
