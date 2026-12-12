package main

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"strings"
	"testing"
)

func TestSchematronVersionAccepted(t *testing.T) {
	if !isSupportedVersion("schematron") {
		t.Fatal(`"schematron" should be accepted`)
	}
	for _, v := range []string{"Schematron", "sch", "iso-schematron", "schematron-1.5"} {
		if isSupportedVersion(v) {
			t.Errorf("%q should be rejected", v)
		}
	}
	if !strings.Contains(unsupportedVersionMsg, "schematron") {
		t.Errorf("the unsupported-version message should list schematron: %q", unsupportedVersionMsg)
	}
	if got := normalizeVersion("schematron"); got != "schematron" {
		t.Errorf(`normalizeVersion("schematron") = %q`, got)
	}
	if got := versionParam("schematron"); got != "schematron" {
		t.Errorf(`versionParam("schematron") = %q`, got)
	}
}

func TestDaemonRouteSchematron(t *testing.T) {
	for _, trace := range []bool{false, true} {
		port, engine, language, sendTrace := daemonRoute("schematron", trace)
		if port != "8081" || language != "schematron" || sendTrace {
			t.Errorf("daemonRoute(schematron, %v) = %q %q %q %v, want Saxon 12 with language schematron and no trace",
				trace, port, engine, language, sendTrace)
		}
		wantEngine := ""
		if trace {
			wantEngine = "unavailable"
		}
		if engine != wantEngine {
			t.Errorf("daemonRoute(schematron, %v) traceEngine = %q, want %q", trace, engine, wantEngine)
		}
	}
}

func TestExplainMissingInputLeavesSchematronAlone(t *testing.T) {
	// The daemon already words the missing-document message for validation;
	// the XSLT wording ("xsl:initial-template") must never replace it.
	for _, msg := range []string{
		"No input XML was provided. Paste the XML document to validate into the Input XML pane.",
		"Premature end of file.",
	} {
		if _, ok := explainMissingInput("schematron", "", msg); ok {
			t.Errorf("explainMissingInput rewrote %q for schematron", msg)
		}
	}
}

func TestClassifySchematronError(t *testing.T) {
	cases := []struct {
		msg, code, class string
	}{
		{"The schema is not well-formed XML: SXXP0003   Error reported by XML parser: x (line 2)", "SXXP0003", "stylesheet"},
		{"Not a Schematron schema: the root element is <xsl:stylesheet>", "SCHEMA", "stylesheet"},
		{"This is a Schematron 1.5 schema (namespace http://www.ascc.net/xml/schematron).", "SCHEMA", "stylesheet"},
		{"The schema could not be compiled: FODC0005: Access to \"file:///etc/passwd\" is not allowed", "FODC0005", "stylesheet"},
		{"The input XML is not well-formed: SXXP0003   Error reported by XML parser: y (line 1)", "SXXP0003", "input_xml"},
		{"No input XML was provided. Paste the XML document to validate into the Input XML pane.", "NO_SOURCE", "input_xml"},
		{"XPST0003: expected \")\", found \"<eof>\" in <sch:assert test=\"sum(//x\"> (line 3)", "XPST0003", "stylesheet"},
	}
	for _, c := range cases {
		code, class := classifyTransformError(c.msg)
		code, class = classifySchematronError(c.msg, code, class)
		if code != c.code || class != c.class {
			t.Errorf("%q: got %s/%s, want %s/%s", c.msg, code, class, c.code, c.class)
		}
	}
}

func TestLogTransformErrorSchematron(t *testing.T) {
	old := os.Stdout
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdout = w
	req := TransformRequest{XSLT: "<sch:schema", Version: "schematron"}
	logTransformError("", "schematron", "The schema is not well-formed XML: SXXP0003 x (line 1)", req, "<a/>", "input", "203.0.113.7")
	w.Close()
	os.Stdout = old
	out, _ := io.ReadAll(r)
	var entry map[string]interface{}
	if err := json.Unmarshal(bytes.TrimSpace(out), &entry); err != nil {
		t.Fatalf("log line is not JSON: %v (%s)", err, out)
	}
	if entry["version"] != "schematron" || entry["class"] != "stylesheet" {
		t.Errorf("version/class = %v/%v, want schematron/stylesheet", entry["version"], entry["class"])
	}
	u, _ := entry["repro_url"].(string)
	if !strings.Contains(u, "version=schematron&") {
		t.Errorf("repro_url must carry version=schematron, got %q", u)
	}
}
