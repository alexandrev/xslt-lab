// The checks that decide whether the automatic run is worth a round-trip.
//
// The editor re-runs on a debounce as the user types, so without these the app
// spends much of its backend capacity transforming documents that cannot
// possibly compile, and flashes the resulting errors at someone who is still
// typing. Everything here is a fact provable in the browser; anything we cannot
// prove runs exactly as before, and none of it gates an explicit Run.
//
// The other half of the mid-keystroke problem.
//
// checkWellFormed() stops a document that is not yet valid XML, which removed
// about half the wasted round-trips. What it cannot see is a stylesheet that
// parses perfectly well and carries an XPath expression the user is still in
// the middle of typing: `<xsl:value-of select="/Shop/Category/">` is
// well-formed XML and a compile error, so it went to the backend anyway. A day
// of production logs (2026-08-19) is mostly this, keystroke by keystroke:
//
//   Syntax error in 'current()/..[@N'  →  '[@Na'  →  '[@Name'  →  '[@Name = '
//   line 15: Required attribute 'select' is missing.      (65 times, one line)
//   XPST0003: The expression is empty
//
// Everything below is a fact about the expression, never a guess about intent:
// an attribute that is required and absent, a value that is empty, a quote or
// bracket that is still open, or a trailing token that cannot legally end an
// expression. Anything we are not certain about runs, exactly as before — and
// like the well-formedness gate, this only holds back the automatic run, never
// an explicit one.

export const XSLT_NS = "http://www.w3.org/1999/XSL/Transform";

// Elements that cannot compile without the listed attribute. xsl:value-of is
// the exception: XSLT 2.0 lets a sequence constructor stand in for select, so
// it only counts as missing when the element is also empty.
const REQUIRED = {
  "value-of": "select",
  "for-each": "select",
  "for-each-group": "select",
  "copy-of": "select",
  if: "test",
  when: "test",
};

// Elements whose @name is a QName the processor has to resolve. An empty one
// cannot compile in any version — Saxon reports "XTSE0020: Invalid QName {}" —
// and that is exactly what a declaration looks like while the name is being
// typed: `<xsl:variable name="" select="Gran"/>`. @name is not an XPath, so
// the XPATH_ATTRS pass below never looked at it, and the REQUIRED pass only
// asks whether the attribute is *there*. Between the two, every keystroke of a
// new variable went to the backend. Only the empty case is checked: anything
// non-empty may be an attribute value template we cannot evaluate here.
const QNAME_NAMED = new Set([
  "variable",
  "param",
  "with-param",
  "template",
  "call-template",
  "function",
  "key",
  "attribute",
  "element",
  "attribute-set",
  "accumulator",
]);

// Attributes holding an XPath expression or a match pattern.
export const XPATH_ATTRS = [
  "select",
  "test",
  "match",
  "use",
  "group-by",
  "group-adjacent",
];

// Tokens that cannot be the last thing in a complete expression. Word
// operators are only counted when something precedes them, so `select="and"`
// — a perfectly good path selecting <and> children — is left alone.
const TRAILING_SYMBOLS = [
  "//",
  "/",
  "[",
  "(",
  ",",
  "@",
  "$",
  "::",
  ":",
  "=",
  "!=",
  "<=",
  ">=",
  "<",
  ">",
  "+",
  "-",
  "|",
  "!",
];
const TRAILING_WORDS = [
  "and",
  "or",
  "div",
  "idiv",
  "mod",
  "to",
  "eq",
  "ne",
  "lt",
  "gt",
  "le",
  "ge",
  "is",
  "instance",
  "of",
  "as",
  "castable",
  "cast",
  "treat",
  "return",
  "in",
  "satisfies",
  "then",
  "else",
];

// Characters that cannot be the last thing before a closing bracket: the
// expression inside was still being written when the bracket went in.
const CANNOT_PRECEDE_CLOSE = new Set([
  "/",
  ",",
  "@",
  "$",
  "=",
  "<",
  ">",
  "+",
  "-",
  "|",
  "!",
  ":",
  "[",
]);

// Walks the value once, tracking string literals so brackets inside a quoted
// string are not mistaken for structure. Also reports the first closing bracket
// that arrives too early — `[@id = ]`, `[@id = current()/]` — which is the same
// unfinished edit as a trailing operator, just with the predicate typed around
// it before the expression inside was done.
function scan(value) {
  let quote = null;
  let round = 0;
  let square = 0;
  let danglingBefore = null;
  let unopened = null;
  let prev = ""; // last significant character, whitespace skipped
  for (const ch of value) {
    if (quote) {
      if (ch === quote) quote = null;
      prev = quote ? "" : "'";
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) continue;
    if (ch === ")" || ch === "]") {
      // Empty parentheses are a function call — node(), true(), count() — but
      // an empty predicate is not a thing, and neither is an operator left
      // hanging in front of the close.
      const emptyPair = prev === "(" || prev === "[";
      if ((emptyPair && ch === "]") || (!emptyPair && CANNOT_PRECEDE_CLOSE.has(prev))) {
        danglingBefore = danglingBefore ?? (prev === "[" ? ch : prev);
      }
    }
    if (ch === "(") round += 1;
    else if (ch === ")") { round -= 1; if (round < 0) unopened = unopened ?? ")"; }
    else if (ch === "[") square += 1;
    else if (ch === "]") { square -= 1; if (square < 0) unopened = unopened ?? "]"; }
    prev = ch;
  }
  return { openQuote: Boolean(quote), round, square, danglingBefore, unopened };
}

// Returns a short reason when the expression is provably incomplete, else null.
export function describeUnfinished(value) {
  const text = (value || "").trim();
  if (!text) return "is empty";

  const { openQuote, round, square, danglingBefore, unopened } = scan(text);
  if (openQuote) return "has a quote that is still open";
  if (round > 0) return "has a ( that is never closed";
  if (square > 0) return "has a [ that is never closed";
  // The mirror image, and just as impossible: a close with nothing open. Seen
  // in production as Saxon's "Unexpected token \"]\" beyond end of expression",
  // seven times in one sitting — someone deleting the opening bracket.
  if (unopened) return `has a ${unopened} with nothing open`;
  if (danglingBefore) {
    return danglingBefore === "]"
      ? "has an empty predicate"
      : `stops at "${danglingBefore}" inside a bracket`;
  }
  // "/" on its own is the root pattern, not a path someone abandoned midway.
  if (text === "/") return null;

  for (const token of TRAILING_SYMBOLS) {
    if (text.endsWith(token)) return `stops at "${token}"`;
  }
  const words = text.split(/\s+/);
  if (words.length > 1 && TRAILING_WORDS.includes(words[words.length - 1])) {
    return `stops at "${words[words.length - 1]}"`;
  }
  return null;
}

function elementLabel(el) {
  return `<${el.prefix ? `${el.prefix}:` : ""}${el.localName}>`;
}

// Above this the check is skipped entirely. It runs on every keystroke, on top
// of the well-formedness parse, and the walk is not free on a large document
// (jsdom: ~2ms at 3KB, ~15ms at 34KB, ~250ms at 100KB). It also stops being
// worth it: nobody types a 64KB stylesheet character by character — a document
// that size was pasted, and a pasted document is finished. So the cost is
// capped where the problem it solves stops existing.
const MAX_SCANNED_BYTES = 64 * 1024;

// Scans a stylesheet for the first expression that is still being typed.
// Returns { message } or null. Callers pass text that is already known to
// parse; anything that does not parse is the well-formedness gate's business.
export function findUnfinishedExpression(xslt) {
  if (!xslt || !xslt.trim()) return null;
  if (xslt.length > MAX_SCANNED_BYTES) return null;
  let doc;
  try {
    doc = new DOMParser().parseFromString(xslt, "application/xml");
  } catch {
    return null; // no parser here: let the backend decide, as before
  }
  if (doc.querySelector("parsererror")) return null;

  // Array.from, not for..of: an HTMLCollection is only iterable by grace of
  // the browsers, and this has to hold in every one of them.
  const elements = Array.from(doc.getElementsByTagNameNS(XSLT_NS, "*"));
  for (const el of elements) {
    const required = REQUIRED[el.localName];
    if (required && !el.hasAttribute(required)) {
      // A sequence constructor is a legitimate alternative to value-of/@select.
      if (el.localName === "value-of" && el.childNodes.length > 0) continue;
      return {
        message: `${elementLabel(el)} has no ${required} expression yet`,
      };
    }
    if (
      QNAME_NAMED.has(el.localName) &&
      el.hasAttribute("name") &&
      !el.getAttribute("name").trim()
    ) {
      return { message: `${elementLabel(el)} has no name yet` };
    }
    for (const attr of XPATH_ATTRS) {
      if (!el.hasAttribute(attr)) continue;
      const value = el.getAttribute(attr);
      const reason = describeUnfinished(value);
      if (reason) {
        const shown = value.trim();
        return {
          message: shown
            ? `${attr}="${shown}" on ${elementLabel(el)} ${reason}`
            : `${attr} on ${elementLabel(el)} ${reason}`,
        };
      }
    }
  }
  return null;
}


// A document whose root element does not bring in the XSLT namespace cannot be
// a stylesheet under any reading: not xsl:stylesheet, not xsl:transform, not a
// simplified stylesheet (which needs the namespace for its xsl:version). It is
// usually an input document pasted into the wrong pane, and the processor
// answers with "The input document is not a stylesheet" — 92 times in 48 hours,
// the single most common error in production, once per keystroke.
export function findNotAStylesheet(xslt) {
  if (!xslt || !xslt.trim()) return null;
  let doc;
  try {
    doc = new DOMParser().parseFromString(xslt, "application/xml");
  } catch {
    return null; // no parser here: let the backend decide, as before
  }
  if (doc.querySelector("parsererror")) return null;
  const root = doc.documentElement;
  if (!root) return null;

  // Either the root itself lives in the XSLT namespace (xsl:stylesheet,
  // xsl:transform, or the same under any prefix or none)…
  if (root.namespaceURI === XSLT_NS) return null;
  // …or it declares it, which is what a simplified stylesheet does to carry
  // xsl:version on a literal result element.
  const declares = Array.from(root.attributes || []).some(
    (a) => a.value === XSLT_NS,
  );
  if (declares) return null;

  return {
    message: `<${root.nodeName}> is not a stylesheet: its root element does not declare the XSLT namespace (xmlns:xsl="${XSLT_NS}")`,
  };
}

// ── XQuery ───────────────────────────────────────────────────────────────────
// A query is not XML, so none of the checks above apply to it: the
// well-formedness gate would stop every query ever written. What is left is
// the part of the mid-keystroke problem that is provable without a parser: an
// empty query, a comment that is still open, or a query whose last token cannot
// end an expression. Brackets are not counted: inside element constructors the
// text is literal (the apostrophe in "don't" would look like an open string),
// and a wrong guess would hold back a query that is fine. As with the XSLT
// checks, this only holds back the automatic run, never an explicit one.

// Unlike the XPath list above there is no "<" or ">": a query ending in
// `</summary>` is a finished element constructor. "/" is handled on its own.
const QUERY_TRAILING_SYMBOLS = [
  "//", "[", "(", "{", ",", "@", "$", ":=", "=", "!=", "<=", ">=", "+", "|", "!",
];
const QUERY_TRAILING_WORDS = [
  ...TRAILING_WORDS,
  "where", "let", "for", "by", "ascending", "descending", "collation",
  "union", "intersect", "except", "at",
];

// Returns { message } when the query is provably unfinished, else null.
export function findUnfinishedQuery(query) {
  const text = (query || "").trim();
  if (!text) return { message: "The query is empty" };
  const opens = (text.match(/\(:/g) || []).length;
  const closes = (text.match(/:\)/g) || []).length;
  if (opens > closes) return { message: "A (: comment is still open" };
  // Judge the code, not a trailing "(: note :)".
  const code = text.replace(/\(:[\s\S]*?:\)/g, " ").trim();
  if (!code) return { message: "The query has only comments so far" };
  if (code.endsWith("/") && code !== "/" && !code.endsWith("//")) {
    const before = code.slice(0, -1);
    // Inside a tag that is still being typed ("<a/") the "/" is not a path.
    if (!/<[^<>]*$/.test(before)) return { message: 'The query stops at "/"' };
  }
  for (const token of QUERY_TRAILING_SYMBOLS) {
    if (code.endsWith(token)) return { message: `The query stops at "${token}"` };
  }
  const words = code.split(/\s+/);
  const last = words[words.length - 1];
  if (words.length > 1 && QUERY_TRAILING_WORDS.includes(last)) {
    return { message: `The query stops at "${last}"` };
  }
  return null;
}

// An XSLT stylesheet is a valid XQuery (a direct element constructor), so run
// as a query it "succeeds" by printing itself back, which is never what anyone
// meant. Held back from the automatic run with a pointer to the version menu.
export function findStylesheetAsQuery(query) {
  const text = (query || "").replace(/^\s*(?:<\?[\s\S]*?\?>\s*|<!--[\s\S]*?-->\s*)*/, "");
  if (!text.startsWith("<")) return null;
  const rootTag = text.match(/^<[^>]*>/);
  if (!rootTag || !rootTag[0].includes(XSLT_NS)) return null;
  return {
    message:
      "This is an XSLT stylesheet, but XQuery 3.1 is selected: run as a query it would only print itself back. Pick an XSLT version in the menu",
  };
}

// ── Schematron ───────────────────────────────────────────────────────────────
// A schema is XML, so the well-formedness gate applies to it as it does to a
// stylesheet. On top of that: the root has to be sch:schema (the backend
// refuses anything else), and the XPath in its rules can be checked for the
// same mid-keystroke states as a stylesheet's select and test attributes.

export const SCHEMATRON_NS = "http://purl.oclc.org/dsdl/schematron";

// True when the first tag of the text is sch:schema in the Schematron
// namespace, under any prefix or none. A cheap look, no parse.
export function findSchematronRoot(text) {
  const t = (text || "").replace(/^\s*(?:<\?[\s\S]*?\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*/, "");
  const rootTag = t.match(/^<([\w.-]+:)?schema\b[^>]*>/);
  if (!rootTag) return false;
  const prefix = rootTag[1] ? rootTag[1].slice(0, -1) : "";
  const decl = prefix ? `xmlns:${prefix}` : "xmlns";
  const re = new RegExp(`\\s${decl.replace(".", "\\.")}\\s*=\\s*(["'])${SCHEMATRON_NS.replace(/[.]/g, "\\.")}\\1`);
  return re.test(rootTag[0]);
}

// Returns { message } when the document parses but is not an ISO Schematron
// schema, else null.
export function findNotASchematronSchema(text) {
  if (!text || !text.trim()) return { message: "The schema is empty" };
  let doc;
  try {
    doc = new DOMParser().parseFromString(text, "application/xml");
  } catch {
    return null;
  }
  if (doc.querySelector("parsererror")) return null;
  const root = doc.documentElement;
  if (!root) return null;
  if (root.namespaceURI === SCHEMATRON_NS && root.localName === "schema") return null;
  if (root.namespaceURI === XSLT_NS) {
    return {
      message:
        "This is an XSLT stylesheet, but Schematron is selected. Pick an XSLT version in the menu",
    };
  }
  if (root.namespaceURI === "http://www.ascc.net/xml/schematron") {
    return {
      message: `This is a Schematron 1.5 schema. Only ISO Schematron runs here: change its namespace to ${SCHEMATRON_NS}`,
    };
  }
  return {
    message: `<${root.nodeName}> is not a Schematron schema: the root element has to be <sch:schema> with xmlns:sch="${SCHEMATRON_NS}"`,
  };
}

// The Schematron elements and the attribute that holds their expression;
// `true` marks the attribute as required.
const SCH_XPATH = {
  rule: [["context", false]],
  assert: [["test", true]],
  report: [["test", true]],
  "value-of": [["select", true]],
  let: [["value", false]],
  name: [["path", false]],
};

// Scans a schema for the first expression that is still being typed.
// Returns { message } or null; like findUnfinishedExpression it expects text
// that already parses.
export function findUnfinishedSchematron(text) {
  if (!text || !text.trim()) return null;
  if (text.length > MAX_SCANNED_BYTES) return null;
  let doc;
  try {
    doc = new DOMParser().parseFromString(text, "application/xml");
  } catch {
    return null;
  }
  if (doc.querySelector("parsererror")) return null;
  const elements = Array.from(doc.getElementsByTagNameNS(SCHEMATRON_NS, "*"));
  for (const el of elements) {
    const attrs = SCH_XPATH[el.localName];
    if (!attrs) continue;
    for (const [attr, required] of attrs) {
      if (!el.hasAttribute(attr)) {
        // A rule without a context is abstract only when it says so.
        const missing =
          required || (el.localName === "rule" && el.getAttribute("abstract") !== "true");
        if (missing) return { message: `${elementLabel(el)} has no ${attr} expression yet` };
        continue;
      }
      const value = el.getAttribute(attr);
      const reason = describeUnfinished(value);
      if (reason) {
        const shown = value.trim();
        return {
          message: shown
            ? `${attr}="${shown}" on ${elementLabel(el)} ${reason}`
            : `${attr} on ${elementLabel(el)} ${reason}`,
        };
      }
    }
  }
  return null;
}
