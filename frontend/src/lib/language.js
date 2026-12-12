// XQuery 3.1 and Schematron live next to XSLT 1.0/2.0/3.0 in the version
// menu. A workspace's `version` is an XSLT version, XQUERY_VERSION or
// SCHEMATRON_VERSION; everything that keys off the stylesheet text asks
// isXslt()/isXQuery()/isSchematron() first.
import { findStylesheetAsQuery, findSchematronRoot } from "./autoRunGate";

export const XQUERY_VERSION = "xquery-3.1";
export const SCHEMATRON_VERSION = "schematron";
export const XSLT_VERSIONS = ["1.0", "2.0", "3.0"];
// Every value the version menu, ?v= and share links accept.
export const ALL_VERSIONS = [...XSLT_VERSIONS, XQUERY_VERSION, SCHEMATRON_VERSION];

export function isXQuery(version) {
  return version === XQUERY_VERSION;
}

export function isSchematron(version) {
  return version === SCHEMATRON_VERSION;
}

// "xslt", "xquery" or "schematron". Anything that is not one of the last two
// (an XSLT version, or nothing yet) is XSLT.
export function languageOf(version) {
  if (isXQuery(version)) return "xquery";
  if (isSchematron(version)) return "schematron";
  return "xslt";
}

export function isXslt(version) {
  return languageOf(version) === "xslt";
}

// What the menu and messages call a version: "XSLT 2.0", "XQuery 3.1".
export function versionLabel(version) {
  if (isXQuery(version)) return "XQuery 3.1";
  if (isSchematron(version)) return "Schematron";
  return `XSLT ${version || "1.0"}`;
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

// The schema a workspace starts from when it is switched to Schematron and has
// nothing of its own to show. Like the starter query it reads whatever input
// is already there.
export const SCHEMATRON_STARTER = `<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">
  <sch:title>Starter schema: edit the rules</sch:title>
  <sch:pattern id="starter">
    <!-- A rule applies its assertions to every node its context matches. -->
    <sch:rule context="/*">
      <!-- sch:assert reports when its test is false... -->
      <sch:assert id="has-children" test="*">
        The root element <sch:name/> has no child elements.
      </sch:assert>
      <!-- ...and sch:report when its test is true. -->
      <sch:report id="element-count" role="info" test="true()">
        The document has <sch:value-of select="count(//*)"/> elements.
      </sch:report>
    </sch:rule>
  </sch:pattern>
</sch:schema>`;

// True when the text is an XSLT stylesheet: its root tag mentions the XSLT
// namespace (xsl:stylesheet, or a simplified stylesheet declaring it). A cheap
// look at the first tag, no parse.
export function looksLikeStylesheet(text) {
  return Boolean(findStylesheetAsQuery(text));
}

// True when the text is an ISO Schematron schema: its root tag is sch:schema
// in the Schematron namespace, under any prefix. Same cheap look, no parse.
export function looksLikeSchematron(text) {
  return findSchematronRoot(text);
}

// Which language a text is written in, as far as its opening shows.
// Anything that is neither a stylesheet nor a schema counts as a query.
export function detectLanguage(text) {
  if (looksLikeStylesheet(text)) return "xslt";
  if (looksLikeSchematron(text)) return "schematron";
  return "xquery";
}

// The usual openings of a query. Used to tell someone running XQuery as XSLT
// which menu entry they want; never to block anything.
export function looksLikeXQuery(text) {
  if (!text) return false;
  const t = text.replace(/^\s*(?:\(:[\s\S]*?:\)\s*)*/, "");
  return /^(?:xquery\s+version\b|declare\s+(?:namespace|variable|function|option|default|boundary-space|ordering|context)\b|module\s+namespace\b|import\s+(?:module|schema)\b|(?:for|let)\s+\$)/.test(t);
}

// Whether a text can stay in the editor when the language becomes `language`.
// A query is anything that is neither a stylesheet nor a schema.
function belongsTo(text, language) {
  return detectLanguage(text) === language;
}

// The texts set aside by earlier switches, one per language:
// { xslt?, xquery?, schematron? }. Workspaces saved before Schematron existed
// kept a single string; it is filed under the language it is written in.
export function parkedSlots(parked) {
  if (typeof parked === "string") {
    return parked ? { [detectLanguage(parked)]: parked } : {};
  }
  if (parked && typeof parked === "object") {
    const slots = {};
    for (const key of ["xslt", "xquery", "schematron"]) {
      if (typeof parked[key] === "string" && parked[key]) slots[key] = parked[key];
    }
    return slots;
  }
  return {};
}

// The workspace after its version menu changes to `next`. Within XSLT only the
// stylesheet's version attribute changes (setVersion does that). Between XSLT,
// XQuery and Schematron the editor text cannot mean the same thing, so:
//  - text that already belongs to the new language (a query pasted while XSLT
//    was selected, which is usually why someone switches) stays;
//  - otherwise it is parked on the tab under its own language, and the text
//    parked for the new language comes back, or that language's starter if
//    there is none.
// Switching around therefore never loses any of the texts.
export function switchWorkspaceLanguage(tab, next, { setVersion, starterStylesheet }) {
  const from = languageOf(tab.version);
  const to = languageOf(next);
  const finish = (text) => (to === "xslt" ? setVersion(text, next) : text);
  if (from === to) {
    return to === "xslt" ? { ...tab, version: next, xslt: finish(tab.xslt) } : { ...tab, version: next };
  }
  const text = tab.xslt || "";
  if (belongsTo(text, to)) {
    return { ...tab, version: next, xslt: finish(text) };
  }
  const slots = parkedSlots(tab.parked);
  const candidate = slots[to];
  const starter =
    to === "xquery" ? XQUERY_STARTER : to === "schematron" ? SCHEMATRON_STARTER : starterStylesheet;
  const restored = candidate && belongsTo(candidate, to) ? candidate : starter;
  delete slots[to];
  // An empty text is nothing worth keeping.
  if (text.trim()) slots[detectLanguage(text)] = text;
  return { ...tab, version: next, xslt: finish(restored), parked: slots };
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
