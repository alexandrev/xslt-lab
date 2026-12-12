import { render, screen, waitFor, cleanup, fireEvent, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

vi.mock("ga-4-react", () => ({
  default: class {
    initialize() {
      return Promise.resolve();
    }
  },
}));

const SVRL = `<svrl:schematron-output xmlns:svrl="http://purl.oclc.org/dsdl/svrl" phase="#ALL">
   <svrl:ns-prefix-in-attribute-values prefix="cac" uri="urn:cac"/>
   <svrl:fired-rule context="cac:Line"/>
   <svrl:failed-assert flag="fatal" id="SummaryProbe-01" test="false()" location="/Q{}Invoice[1]/Q{urn:cac}Line[2]">
      <svrl:text>Line amounts do not add up.</svrl:text>
   </svrl:failed-assert>
   <svrl:successful-report role="warning" id="SummaryProbe-02" test="true()" location="/Q{}Invoice[1]">
      <svrl:text>Zero amount.</svrl:text>
   </svrl:successful-report>
</svrl:schematron-output>`;
const VALID_SVRL =
  '<svrl:schematron-output xmlns:svrl="http://purl.oclc.org/dsdl/svrl"><svrl:fired-rule context="/*"/></svrl:schematron-output>';

let reply = SVRL;
beforeEach(() => {
  reply = SVRL;
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: async () => ({ result: reply, duration_ms: 5 }),
      }),
    ),
  );
  window.env = { VITE_BACKEND_URL: "", VITE_GA_ID: "", VITE_GO_PRO: "false" };
  window.adsbygoogle = [];
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.env;
});

const NS = 'xmlns:sch="http://purl.oclc.org/dsdl/schematron"';
const schema = (probe, test = "*") =>
  `<sch:schema ${NS}><sch:pattern><sch:rule context="/*"><sch:assert id="${probe}" test="${test}">x</sch:assert></sch:rule></sch:pattern></sch:schema>`;
const seed = (tab) => {
  localStorage.setItem(
    "tabs",
    JSON.stringify([
      { id: 1, name: "t", params: [{ name: "input", value: "<r><x/><x/></r>", open: true }], ...tab },
    ]),
  );
  localStorage.setItem("active", "1");
};
const sentBodies = () =>
  fetch.mock.calls.map((c) => {
    try {
      return JSON.parse(String(c[1]?.body ?? "{}"));
    } catch {
      return {};
    }
  });
const versionSelect = () => screen.getByRole("combobox", { name: /language and version/i });

describe("Schematron", () => {
  it("is offered in the version menu", () => {
    render(<App />);
    const option = Array.from(versionSelect().querySelectorAll("option")).find((o) => o.value === "schematron");
    expect(option?.textContent).toBe("Schematron");
  });

  it("sends the schema as typed, with no param block and no trace", async () => {
    localStorage.setItem("traceEnabled", "true");
    seed({ version: "schematron", xslt: schema("SendProbe") });
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(
      () => expect(sentBodies().some((b) => String(b.xslt).includes("SendProbe"))).toBe(true),
      { timeout: 4000 },
    );
    const body = sentBodies().find((b) => String(b.xslt).includes("SendProbe"));
    expect(body.version).toBe("schematron");
    expect(body.xslt).toBe(schema("SendProbe"));
    expect(body.trace).toBe(false);
    expect(body.parameters.input).toBe("<r><x/><x/></r>");
    expect(screen.queryByText(/enable internal variables/i)).not.toBeInTheDocument();
    // The XML formatter still applies to a schema.
    expect(screen.getByRole("button", { name: "Format schema" })).toBeInTheDocument();
  }, 10000);

  it("summarises the SVRL report above the raw result", async () => {
    seed({ version: "schematron", xslt: schema("SummaryRun") });
    render(<App />);
    fireEvent.pointerDown(window);
    const summary = await screen.findByRole("region", { name: /schematron validation summary/i }, { timeout: 4000 });
    expect(summary).toHaveTextContent("✗ 1 failed assertion · 1 successful report");
    expect(summary).toHaveTextContent("SummaryProbe-01");
    expect(summary).toHaveTextContent("flag: fatal");
    expect(summary).toHaveTextContent("Line amounts do not add up.");
    expect(summary).toHaveTextContent("/Invoice[1]/cac:Line[2]");
    expect(summary).toHaveTextContent("SummaryProbe-02");
    expect(summary).toHaveTextContent("role: warning");
  }, 10000);

  it("says so when there are no failed assertions", async () => {
    reply = VALID_SVRL;
    seed({ version: "schematron", xslt: schema("ValidRun") });
    render(<App />);
    fireEvent.pointerDown(window);
    const summary = await screen.findByRole("region", { name: /schematron validation summary/i }, { timeout: 4000 });
    expect(summary).toHaveTextContent("✓ Valid: no failed assertions");
  }, 10000);

  it("holds back a rule that is still being typed", async () => {
    seed({ version: "schematron", xslt: schema("UnfinishedProbe", "count(//x") });
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(screen.getByText(/still being typed/i)).toBeInTheDocument(), { timeout: 3000 });
    expect(sentBodies().some((b) => String(b.xslt).includes("UnfinishedProbe"))).toBe(false);
  }, 10000);

  it("holds back a stylesheet run as Schematron", async () => {
    seed({
      version: "schematron",
      xslt: '<xsl:stylesheet version="2.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><NotSchemaProbe/></xsl:stylesheet>',
    });
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(screen.getByText(/Schematron is selected/i)).toBeInTheDocument(), { timeout: 3000 });
    expect(sentBodies().some((b) => String(b.xslt).includes("NotSchemaProbe"))).toBe(false);
  }, 10000);

  it("offers to validate when a schema is run as XSLT", async () => {
    seed({ version: "3.0", xslt: schema("SwitchProbe") });
    render(<App />);
    fireEvent.pointerDown(window);
    const button = await screen.findByRole("button", { name: /validate with schematron/i }, { timeout: 3000 });
    expect(screen.queryByRole("button", { name: /restore the starter stylesheet/i })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(versionSelect().value).toBe("schematron");
    await waitFor(
      () => expect(sentBodies().some((b) => b.version === "schematron" && String(b.xslt).includes("SwitchProbe"))).toBe(true),
      { timeout: 4000 },
    );
  }, 12000);

  it("opens /?template=schematron in Schematron mode", () => {
    window.history.replaceState({}, "", "/?template=schematron");
    try {
      render(<App />);
      expect(versionSelect().value).toBe("schematron");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("accepts ?v=schematron", () => {
    seed({ version: "1.0", xslt: '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>' });
    window.history.replaceState({}, "", "/?v=schematron");
    try {
      render(<App />);
      expect(versionSelect().value).toBe("schematron");
      const stored = JSON.parse(localStorage.getItem("tabs"))[0];
      expect(stored.xslt).toContain("sch:schema");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });
});
