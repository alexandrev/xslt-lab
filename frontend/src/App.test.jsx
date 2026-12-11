import { render, screen, waitFor, cleanup, fireEvent, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App, { buildBugReportUrl } from "./App";
import { EditorView } from "@codemirror/view";

vi.mock("@monaco-editor/react", () => ({
  default: () => <div data-testid="monaco-editor" />,
}));

vi.mock("ga-4-react", () => {
  return {
    default: class {
      initialize() {
        return Promise.resolve();
      }
    },
  };
});

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: async () => ({ result: "<root/>", duration_ms: 5 }),
      }),
    ),
  );
  window.env = {
    VITE_BACKEND_URL: "",
    VITE_GA_ID: "",
    VITE_GO_PRO: "false",
    VITE_APP_VERSION: "test",
    VITE_NEWS_URL: "https://example.com/news",
    VITE_REPO_URL: "https://example.com/repo",
  };
  window.adsbygoogle = [];
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.env;
});

describe("App bootstrap", () => {
  it("renders without crashing", async () => {
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(fetch).toHaveBeenCalled(), { timeout: 3000 });
    expect(screen.getByText(/xsltplayground\.com/i)).toBeInTheDocument();
  });
});

describe("buildBugReportUrl", () => {
  it("includes version and error in the URL", () => {
    const url = buildBugReportUrl("2.0", "Connection refused", "<xsl:stylesheet/>");
    expect(url).toContain("labels=bug");
    expect(url).toContain(encodeURIComponent("2.0"));
    expect(url).toContain(encodeURIComponent("Connection refused"));
  });

  it("truncates xslt to 500 chars in the body", () => {
    const longXslt = "x".repeat(600);
    const url = buildBugReportUrl("1.0", "err", longXslt);
    const body = decodeURIComponent(url.split("body=")[1]);
    expect(body).toContain("x".repeat(500));
    expect(body).not.toContain("x".repeat(501));
  });

  it("handles missing arguments gracefully", () => {
    const url = buildBugReportUrl(undefined, undefined, undefined);
    expect(url).toContain("github.com/alexandrev/xslt-lab/issues/new");
  });
});

describe("server error reporting", () => {
  it("shows report link on 5xx response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 500,
          statusText: "Internal Server Error",
          json: async () => ({ error: "Saxon died" }),
        }),
      ),
    );
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() =>
      expect(screen.getByText(/report this bug/i)).toBeInTheDocument(),
    { timeout: 3000 });
  });

  it("does not show report link on 400 XSLT syntax error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 400,
          statusText: "Bad Request",
          json: async () => ({ error: "XSLT syntax error at line 3" }),
        }),
      ),
    );
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() =>
      expect(screen.getByText(/xslt syntax error/i)).toBeInTheDocument(),
    { timeout: 3000 });
    expect(screen.queryByText(/report this bug/i)).not.toBeInTheDocument();
  });
});

describe("auto-run", () => {
  it("runs once after a burst of edits, not once per edit", async () => {
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { timeout: 4000 });

    // Three edits in quick succession, as when typing. Each one changes the
    // workspace and schedules a run; only the last should reach the backend.
    const select = screen.getByLabelText("Language and version");
    fireEvent.change(select, { target: { value: "2.0" } });
    fireEvent.change(select, { target: { value: "3.0" } });
    fireEvent.change(select, { target: { value: "2.0" } });

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2), { timeout: 4000 });
    await new Promise((r) => setTimeout(r, 2500));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1][1].body).version).toBe("2.0");
  }, 15000);
});

describe("clicking an error", () => {
  it("selects the stylesheet line it names", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 400,
          statusText: "Bad Request",
          json: async () => ({ error: "XTSE0010: xsl:choose must contain at least one xsl:when (line 3)" }),
        }),
      ),
    );
    render(<App />);
    fireEvent.pointerDown(window);
    const target = await screen.findByRole("button", { name: /line 3.*XTSE0010/ }, { timeout: 3000 });
    fireEvent.click(target);
    const view = EditorView.findFromDOM(document.querySelector(".xslt-editor-wrap .cm-editor"));
    const line = view.state.doc.line(3);
    expect(view.state.selection.main.from).toBe(line.from);
    expect(view.state.selection.main.to).toBe(line.to);
  });
});

describe("contextual satisfaction feedback", () => {
  it("does not ask for feedback on the first successful transform", async () => {
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(
      screen.queryByText(/did this transformation help/i),
    ).not.toBeInTheDocument();
  });

  it("asks after the second successful transform", async () => {
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { timeout: 3000 });
    const traceCheckbox = screen.getByRole("checkbox", { name: /enable internal variables/i });
    await act(async () => { fireEvent.click(traceCheckbox); });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2), { timeout: 3000 });
    await waitFor(() =>
      expect(screen.getByText(/did this transformation help/i)).toBeInTheDocument(),
    { timeout: 3000 });
  }, 15000);

  it("never shows a second, floating feedback prompt alongside it", async () => {
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { timeout: 3000 });
    const traceCheckbox = screen.getByRole("checkbox", { name: /enable internal variables/i });
    await act(async () => { fireEvent.click(traceCheckbox); });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2), { timeout: 3000 });
    await act(async () => { fireEvent.click(traceCheckbox); });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3), { timeout: 3000 });
    // The old always-on usage survey is gone: only the inline prompt may appear.
    expect(screen.queryByText(/what are you using this for/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/did this transformation help/i)).toHaveLength(1);
  }, 15000);
});

describe("version selector", () => {
  it("renders XSLT 1.0, 2.0 and 3.0 options", async () => {
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(fetch).toHaveBeenCalled(), { timeout: 3000 });
    const select = screen.getByRole("combobox", { name: /language and version/i });
    const options = Array.from(select.querySelectorAll("option")).map(
      (o) => o.value,
    );
    expect(options).toContain("1.0");
    expect(options).toContain("2.0");
    expect(options).toContain("3.0");
  });

  it("updates stylesheet version attribute when selection changes", async () => {
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(fetch).toHaveBeenCalled(), { timeout: 3000 });
    const select = screen.getByRole("combobox", { name: /language and version/i });
    fireEvent.change(select, { target: { value: "3.0" } });
    expect(select.value).toBe("3.0");
  });
});

describe("well-formedness gate", () => {
  const seedWorkspace = (xslt) => {
    localStorage.setItem(
      "tabs",
      JSON.stringify([
        { id: 1, name: "t", version: "1.0", xslt, params: [{ name: "input", value: "<r/>", open: true }] },
      ]),
    );
    localStorage.setItem("active", "1");
  };

  const WELL_FORMED =
    '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><o/></xsl:template></xsl:stylesheet>';

  it("does not call the backend for a half-written stylesheet", async () => {
    seedWorkspace('<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/');
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(screen.getByText(/not well-formed xml/i)).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(fetch).not.toHaveBeenCalled();
  }, 10000);

  it("still calls the backend when the document parses", async () => {
    seedWorkspace(WELL_FORMED);
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(() => expect(fetch).toHaveBeenCalled(), { timeout: 3000 });
  }, 10000);

  it("does not call the backend while an expression is still being typed", async () => {
    // Well-formed XML, unfinished XPath: this is what used to get through.
    seedWorkspace(
      '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><xsl:value-of select="/UnfinishedProbe/"/></xsl:template></xsl:stylesheet>',
    );
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(
      () => expect(screen.getByText(/still being typed/i)).toBeInTheDocument(),
      { timeout: 3000 },
    );
    // Assert on what was sent, not on the call count: a debounced run queued by
    // an earlier test lands on this test's fetch stub and made this flaky on CI.
    const sent = fetch.mock.calls.map((c) => String(c[1]?.body ?? ""));
    expect(sent.some((body) => body.includes("UnfinishedProbe"))).toBe(false);
  }, 10000);

  it("does not call the backend for a document that is not a stylesheet", async () => {
    // Input XML pasted into the stylesheet pane: well-formed, and hopeless.
    seedWorkspace("<NotAStylesheetProbe><item/></NotAStylesheetProbe>");
    render(<App />);
    fireEvent.pointerDown(window);
    await waitFor(
      () => expect(screen.getByText(/is not a stylesheet/i)).toBeInTheDocument(),
      { timeout: 3000 },
    );
    const sent = fetch.mock.calls.map((c) => String(c[1]?.body ?? ""));
    expect(sent.some((body) => body.includes("NotAStylesheetProbe"))).toBe(false);
  }, 10000);

  it("offers a way to run it anyway", async () => {
    seedWorkspace('<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/');
    render(<App />);
    fireEvent.pointerDown(window);
    const button = await screen.findByRole("button", { name: /run it anyway/i }, { timeout: 3000 });
    // A debounced run queued by an earlier test can land here, so compare
    // against the count at click time rather than assuming it is zero.
    const before = fetch.mock.calls.length;
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(before), { timeout: 4000 });
  }, 12000);
});

