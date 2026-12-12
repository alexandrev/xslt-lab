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

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: async () => ({ result: "2", duration_ms: 5 }),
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

describe("XQuery 3.1", () => {
  it("is offered in the version menu", () => {
    render(<App />);
    const options = Array.from(versionSelect().querySelectorAll("option")).map((o) => o.value);
    expect(options).toEqual(["1.0", "2.0", "3.0", "xquery-3.1", "schematron"]);
  });

  it("sends a query as typed: no XML gate, no param block, no trace", async () => {
    localStorage.setItem("traceEnabled", "true");
    seed({ version: "xquery-3.1", xslt: "count(//x) (: XQueryProbe :)" });
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(
      () => expect(sentBodies().some((b) => String(b.xslt).includes("XQueryProbe"))).toBe(true),
      { timeout: 4000 },
    );
    const body = sentBodies().find((b) => String(b.xslt).includes("XQueryProbe"));
    expect(body.version).toBe("xquery-3.1");
    expect(body.xslt).toBe("count(//x) (: XQueryProbe :)");
    expect(body.trace).toBe(false);
    expect(screen.queryByText(/enable internal variables/i)).not.toBeInTheDocument();
  }, 10000);

  it("holds back a query that is still being typed", async () => {
    seed({ version: "xquery-3.1", xslt: "for $UnfinishedQueryProbe in //x return" });
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(screen.getByText(/still being typed/i)).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(sentBodies().some((b) => String(b.xslt).includes("UnfinishedQueryProbe"))).toBe(false);
  }, 10000);

  it("offers to switch when a query is run as XSLT, without offering the starter stylesheet", async () => {
    seed({ version: "3.0", xslt: 'xquery version "3.1"; count(//x) (: SwitchProbe :)' });
    render(<App />);
    fireEvent.pointerDown(window);
    const button = await screen.findByRole("button", { name: /run it as xquery 3\.1/i }, { timeout: 3000 });
    expect(screen.queryByRole("button", { name: /restore the starter stylesheet/i })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(versionSelect().value).toBe("xquery-3.1");
    await waitFor(
      () =>
        expect(
          sentBodies().some((b) => b.version === "xquery-3.1" && String(b.xslt).includes("SwitchProbe")),
        ).toBe(true),
      { timeout: 4000 },
    );
  }, 12000);

  it("switching XSLT -> XQuery -> XSLT gives the stylesheet back", async () => {
    const sheet =
      '<xsl:stylesheet version="2.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><KeptProbe/></xsl:template></xsl:stylesheet>';
    seed({ version: "2.0", xslt: sheet });
    render(<App />);
    const stored = () => JSON.parse(localStorage.getItem("tabs"))[0];
    fireEvent.change(versionSelect(), { target: { value: "xquery-3.1" } });
    await waitFor(() => expect(stored().version).toBe("xquery-3.1"));
    expect(stored().xslt).toContain('xquery version "3.1"');
    expect(stored().xslt).not.toContain("KeptProbe");
    fireEvent.change(versionSelect(), { target: { value: "3.0" } });
    await waitFor(() => expect(stored().version).toBe("3.0"));
    expect(stored().xslt).toContain("KeptProbe");
    expect(stored().xslt).toContain('version="3.0"');
  }, 10000);

  it("opens /?template=xquery in XQuery mode", () => {
    window.history.replaceState({}, "", "/?template=xquery");
    try {
      render(<App />);
      expect(versionSelect().value).toBe("xquery-3.1");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("accepts ?v=xquery-3.1", () => {
    seed({ version: "1.0", xslt: "<xsl:stylesheet version=\"1.0\" xmlns:xsl=\"http://www.w3.org/1999/XSL/Transform\"/>" });
    window.history.replaceState({}, "", "/?v=xquery-3.1");
    try {
      render(<App />);
      expect(versionSelect().value).toBe("xquery-3.1");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });
});
