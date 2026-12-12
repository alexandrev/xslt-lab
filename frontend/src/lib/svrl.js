// Reads the SVRL report a Schematron validation returns (the result of a
// "schematron" run) into what the result pane shows above the raw XML: each
// failed assertion and successful report with its id, flag, role, location and
// text, plus any svrl:error the validator wrote.

export const SVRL_NS = "http://purl.oclc.org/dsdl/svrl";

// fn:path() writes every step as Q{namespace-uri}local[n]. The report lists
// the schema's prefixes (svrl:ns-prefix-in-attribute-values), so a location
// can be shown as /inv:Invoice[1]/cac:InvoiceLine[2]; steps in a namespace
// with no prefix keep only their local name, and Q{} (no namespace) goes away.
export function prettyLocation(location, prefixes = {}) {
  if (!location) return "";
  return location.replace(/Q\{([^}]*)\}/g, (_, uri) => {
    if (!uri) return "";
    const prefix = prefixes[uri];
    return prefix ? `${prefix}:` : "";
  });
}

function textOf(el) {
  const text = Array.from(el.getElementsByTagNameNS(SVRL_NS, "text"))
    .map((t) => t.textContent)
    .join(" ");
  return text.replace(/\s+/g, " ").trim();
}

// Returns null when the text is not an SVRL report, else
// { title, phase, firedRules, findings: [{ kind, id, flag, role, location,
//   test, text }], errors: [string], failedCount, reportCount }.
// kind is "failed-assert" or "successful-report", in document order.
export function parseSvrl(text) {
  if (!text || !text.includes(SVRL_NS)) return null;
  let doc;
  try {
    doc = new DOMParser().parseFromString(text, "application/xml");
  } catch {
    return null;
  }
  if (doc.querySelector("parsererror")) return null;
  const root = doc.documentElement;
  if (!root || root.namespaceURI !== SVRL_NS || root.localName !== "schematron-output") return null;

  const prefixes = {};
  for (const ns of Array.from(root.getElementsByTagNameNS(SVRL_NS, "ns-prefix-in-attribute-values"))) {
    const uri = ns.getAttribute("uri");
    if (uri && !(uri in prefixes)) prefixes[uri] = ns.getAttribute("prefix") || "";
  }

  const findings = [];
  const errors = [];
  let firedRules = 0;
  for (const el of Array.from(root.getElementsByTagNameNS(SVRL_NS, "*"))) {
    if (el.localName === "fired-rule") firedRules += 1;
    else if (el.localName === "error") errors.push(el.textContent.replace(/\s+/g, " ").trim());
    else if (el.localName === "failed-assert" || el.localName === "successful-report") {
      findings.push({
        kind: el.localName,
        id: el.getAttribute("id") || "",
        flag: el.getAttribute("flag") || "",
        role: el.getAttribute("role") || "",
        location: prettyLocation(el.getAttribute("location") || "", prefixes),
        test: el.getAttribute("test") || "",
        text: textOf(el),
      });
    }
  }
  return {
    title: root.getAttribute("title") || "",
    phase: root.getAttribute("phase") || "",
    firedRules,
    findings,
    errors,
    failedCount: findings.filter((f) => f.kind === "failed-assert").length,
    reportCount: findings.filter((f) => f.kind === "successful-report").length,
  };
}
