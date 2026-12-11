package main

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"strings"
	"testing"
)

func TestIsSupportedVersion(t *testing.T) {
	for _, v := range []string{"", "1.0", "2.0", "3.0", "xquery-3.1"} {
		if !isSupportedVersion(v) {
			t.Errorf("%q should be accepted", v)
		}
	}
	// "xquery" is only the metric label; the wire value is "xquery-3.1".
	for _, v := range []string{"4.0", "xquery", "xquery-3.0", "XQuery-3.1", "3"} {
		if isSupportedVersion(v) {
			t.Errorf("%q should be rejected", v)
		}
	}
}

func TestNormalizeVersionLabels(t *testing.T) {
	cases := map[string]string{
		"": "3.0", "1.0": "1.0", "2.0": "2.0", "3.0": "3.0",
		"xquery-3.1": "xquery",
		// logTransformError normalizes an already-normalized label again.
		"xquery": "xquery",
		"4.0":    "invalid",
	}
	for in, want := range cases {
		if got := normalizeVersion(in); got != want {
			t.Errorf("normalizeVersion(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestDaemonRoute(t *testing.T) {
	cases := []struct {
		version   string
		trace     bool
		port      string
		engine    string
		language  string
		sendTrace bool
	}{
		{"3.0", false, "8081", "", "", false},
		{"3.0", true, "8081", "", "", true},
		{"1.0", false, "8082", "", "", false},
		{"1.0", true, "8082", "unavailable", "", true},
		{"2.0", false, "8083", "", "", false},
		{"2.0", true, "8081", "saxon12-compat", "", true},
		{"xquery", false, "8081", "", "xquery", false},
		// No trace for XQuery: the daemon is not asked for one, and the
		// response says so instead of coming back with an empty trace.
		{"xquery", true, "8081", "unavailable", "xquery", false},
	}
	for _, c := range cases {
		port, engine, language, sendTrace := daemonRoute(c.version, c.trace)
		if port != c.port || engine != c.engine || language != c.language || sendTrace != c.sendTrace {
			t.Errorf("daemonRoute(%q, %v) = %q %q %q %v, want %q %q %q %v", c.version, c.trace,
				port, engine, language, sendTrace, c.port, c.engine, c.language, c.sendTrace)
		}
	}
}

func TestExplainMissingInputXQuery(t *testing.T) {
	msg, ok := explainMissingInput("xquery", "", "XPDY0002: Finding root of tree: the context item is absent (line 1)")
	if !ok || !strings.Contains(msg, "context item") {
		t.Fatalf("expected an XQuery missing-input explanation, got %q %v", msg, ok)
	}
	if strings.Contains(msg, "xsl:") || strings.Contains(msg, "stylesheet") {
		t.Errorf("XQuery explanation must not talk about XSLT: %q", msg)
	}
	// The XSLT wording never applies to a query, even for the same parser text.
	if _, ok := explainMissingInput("xquery", "", "Premature end of file."); ok {
		t.Error("an XSLT-only message must pass through unchanged for XQuery")
	}
	if _, ok := explainMissingInput("xquery", "<a/>", "the context item is absent"); ok {
		t.Error("an input was provided; the error must pass through unchanged")
	}
}

func TestLogTransformErrorReproURLUsesWireVersion(t *testing.T) {
	old := os.Stdout
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdout = w
	req := TransformRequest{XSLT: "count(//x", Version: "xquery-3.1"}
	logTransformError("", "xquery", "XPST0003: Expected ')'", req, "<a/>", "input", "203.0.113.7")
	w.Close()
	os.Stdout = old
	out, _ := io.ReadAll(r)
	var entry map[string]interface{}
	if err := json.Unmarshal(bytes.TrimSpace(out), &entry); err != nil {
		t.Fatalf("log line is not JSON: %v (%s)", err, out)
	}
	if entry["version"] != "xquery" {
		t.Errorf("version label = %v, want xquery", entry["version"])
	}
	u, _ := entry["repro_url"].(string)
	if !strings.Contains(u, "version=xquery-3.1&") {
		t.Errorf("repro_url must carry the version the frontend accepts, got %q", u)
	}
}
