// xslt-playground-backend/main.go
package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	firebase "firebase.google.com/go/v4"
	"firebase.google.com/go/v4/auth"
	"github.com/gin-gonic/gin"
	"google.golang.org/api/option"
	"gorm.io/datatypes"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

type TransformRequest struct {
	XSLT       string            `json:"xslt"`
	Version    string            `json:"version"`
	Parameters map[string]string `json:"parameters"`
	Trace      bool              `json:"trace"`
}

// Hotspot is one construct and how many times it executed, from the Saxon
// trace. Only produced when tracing is on, since it needs the instrumented
// compile.
type Hotspot struct {
	Count int    `json:"count"`
	Kind  string `json:"kind"`
	Label string `json:"label"`
	Line  int    `json:"line"`
}

type TransformResponse struct {
	Result           string            `json:"result"`
	DurationMs       int64             `json:"duration_ms"`
	Trace            []TraceEntry      `json:"trace,omitempty"`
	TraceEngine      string            `json:"trace_engine,omitempty"`
	Hotspots         []Hotspot         `json:"hotspots,omitempty"`
	TraceText        string            `json:"trace_text,omitempty"`
	SecondaryResults map[string]string `json:"secondary_results,omitempty"`
}

type TraceEntry struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

type AppConfig struct {
	Port                string `json:"port"`
	SaxonClasspath      string `json:"saxon_classpath"`
	DatabaseURL         string `json:"database_url"`
	FirebaseCredentials string `json:"firebase_credentials"`
}

type Transformation struct {
	ID         uint           `json:"id" gorm:"primaryKey"`
	UserID     string         `json:"user_id"`
	XSLT       string         `json:"xslt"`
	Parameters datatypes.JSON `json:"parameters"`
	Note       string         `json:"note"`
	CreatedAt  time.Time      `json:"created_at"`
}

// decodeSourceXML returns the source document as valid XML. HTML-encoded XML
// (e.g. submitted from a form field, starting with "&lt;") is unescaped; XML
// that is already well-formed is left untouched — calling html.UnescapeString
// on it would turn "&amp;" into a bare "&" and break parsing.
func decodeSourceXML(val string) string {
	trimmed := strings.TrimSpace(val)
	if strings.HasPrefix(trimmed, "&lt;") {
		return html.UnescapeString(trimmed)
	}
	return trimmed
}

// XQueryVersion is the version value the frontend sends to run the editor's
// text as an XQuery 3.1 query instead of a stylesheet. It runs on the Saxon 12
// daemon, which compiles it with the XQuery compiler when the daemon request
// carries "language":"xquery".
const XQueryVersion = "xquery-3.1"

// SchematronVersion is the version value the frontend sends to validate the
// input XML against the editor's text as an ISO Schematron schema. It is also
// the metric label. The Saxon 12 daemon runs it when the daemon request
// carries "language":"schematron" (transpiled with SchXslt2, then applied).
const SchematronVersion = "schematron"

const unsupportedVersionMsg = "unsupported version: must be 1.0, 2.0, 3.0, " + XQueryVersion + " or " + SchematronVersion

// isSupportedVersion reports whether a request's version field is one the
// /transform endpoint accepts. Empty means the default, 3.0.
func isSupportedVersion(v string) bool {
	switch v {
	case "", "1.0", "2.0", "3.0", XQueryVersion, SchematronVersion:
		return true
	}
	return false
}

// versionParam turns a metric label back into the value the frontend's
// ?version= parameter expects, for repro links.
func versionParam(label string) string {
	if label == "xquery" {
		return XQueryVersion
	}
	return label
}

// daemonRoute says which daemon runs a request and how. version is the
// normalized label. traceEngine is non-empty when a trace was asked for and is
// not produced the normal way ("unavailable" or "saxon12-compat"); language
// is "xquery" or "schematron" for those and empty for XSLT, and sendTrace is whether the
// daemon is asked to trace at all.
func daemonRoute(version string, trace bool) (port, traceEngine, language string, sendTrace bool) {
	port = "8081" // Saxon 12 — XSLT 3.0 (default)
	sendTrace = trace
	switch version {
	case "1.0":
		port = "8082" // XSLTC (JDK) — true XSLT 1.0
		if trace {
			// XSLTC has no TraceListener hook; be explicit instead of
			// silently returning an empty trace (which is what happened
			// for every non-3.0 version until now).
			traceEngine = "unavailable"
		}
	case "2.0":
		port = "8083" // Saxon 9 — true XSLT 2.0
		if trace {
			// The trace instrumentation lives in Runner, which needs
			// Saxon 10+ APIs and cannot load inside the Saxon 9 daemon.
			// Rather than returning an empty trace, run the traced request
			// on Saxon 12 in 2.0 backwards-compatible mode: a real trace
			// with a small, documented semantic difference.
			port = "8081"
			traceEngine = "saxon12-compat"
		}
	case "xquery":
		// Saxon 12 runs XQuery too. The trace hooks the XSLT compiler, so
		// there is no trace for a query.
		language = "xquery"
		sendTrace = false
		if trace {
			traceEngine = "unavailable"
		}
	case SchematronVersion:
		// Validation runs on Saxon 12 as well. The stylesheet it runs is
		// generated from the schema, so a trace of it would mean nothing to
		// the person who wrote the schema.
		language = "schematron"
		sendTrace = false
		if trace {
			traceEngine = "unavailable"
		}
	}
	return port, traceEngine, language, sendTrace
}

// explainMissingInput turns the parser's reaction to an absent input document
// into something a person can act on. With no input, XSLTC (1.0) reports
// "Premature end of file" and Saxon 9 (2.0) "Either a source document, an
// initial template or an initial function must be specified" — accurate, and
// opaque to anyone who simply has not pasted their XML yet. Saxon 12 (3.0)
// already gets its own explanation from the daemon. The original message is
// still what gets logged and classified.
func explainMissingInput(version, sourceXML, msg string) (string, bool) {
	if strings.TrimSpace(sourceXML) != "" {
		return "", false
	}
	if version == SchematronVersion {
		// The daemon words its own message for a missing document.
		return "", false
	}
	lower := strings.ToLower(msg)
	if version == "xquery" {
		// A query that reads the context item ("//order", ".") with no input
		// fails with XPDY0002 "the context item is absent". A query that does
		// not read it runs fine, so this is only about the former.
		if !strings.Contains(lower, "context item is absent") {
			return "", false
		}
		return "No input XML was provided, so this query has no context item to read " +
			"(paths like //item start from it). Paste an input document into the Input XML " +
			"pane, or write a query that does not need one.", true
	}
	if !strings.Contains(lower, "premature end of file") &&
		!strings.Contains(lower, "initial template or an initial function") {
		return "", false
	}
	if version == "1.0" {
		return "No input XML was provided. XSLT 1.0 always transforms an input document: " +
			"paste one into the Input XML pane (it has to start with \"<\").", true
	}
	return "No input XML was provided. Paste an input document into the Input XML pane " +
		"(it has to start with \"<\"), or, if this stylesheet does not read one, " +
		"start it from <xsl:template name=\"xsl:initial-template\">.", true
}

func pickSourceXML(params map[string]string) (string, string) {
	looksLikeXML := func(s string) bool {
		trimmed := strings.TrimSpace(s)
		return strings.HasPrefix(trimmed, "<") || strings.HasPrefix(trimmed, "&lt;")
	}

	preferred := []string{"input", "source", "xml", "document", "input1"}
	for _, key := range preferred {
		if val, ok := params[key]; ok && looksLikeXML(val) {
			return decodeSourceXML(val), key
		}
	}
	for key, val := range params {
		if looksLikeXML(val) {
			return decodeSourceXML(val), key
		}
	}
	return "", ""
}

// --- Structured error logging -------------------------------------------
// Every failed transformation emits one JSON line ("event":"transform_error")
// to stdout. Promtail ships it to Loki, so failures can be reviewed in
// Grafana and reproduced with one click via repro_url (same base64url share
// format the frontend already parses: ?xslt=…&xml=…&version=…).

var saxonErrorCodeRe = regexp.MustCompile(`\b[A-Z]{4}[0-9]{4}\b`)

const (
	// Caps are on the raw text, before base64, which inflates by 4/3. Two
	// encoded fields plus a repro URL have to fit inside errLogLineMax, so the
	// old 48_000 was never a "Loki line limit safety" at all: it allowed a
	// single line of 128 KB, eight times the limit that actually bites.
	errLogFieldMax     = 4_000  // per-field cap before base64
	errLogReproURLMax  = 6_000  // xslt+source above this → URL too long to be useful
	errLogLineMax      = 14_000 // containerd splits the line at 16 KB; stay under it
	errLogMessageMax   = 4_000
	errLogPublicOrigin = "https://xsltplayground.com"
)

func truncateForLog(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}

func b64url(s string) string {
	return base64.RawURLEncoding.EncodeToString([]byte(s))
}

// classifyTransformError buckets an error so review can focus on likely bugs:
// input_xml (user data not well-formed), stylesheet (user XSLT invalid) or
// other. Backend-side failures are logged with class "backend" explicitly.
func classifyTransformError(msg string) (code, class string) {
	code = saxonErrorCodeRe.FindString(msg)
	lower := strings.ToLower(msg)

	// XML well-formedness failures. Saxon raises SAXParseException; the JDK's
	// JAXP/Xalan parser (used for XSLT 1.0) reports the same problems as prose.
	xmlNotWellFormed := []string{
		"saxparseexception",
		"not allowed in prolog",
		"entity name must immediately follow",
		"following the root element",
		"premature end of file",
		"must be terminated by the matching end-tag",
		"must start and end within the same entity",
		"the reference to entity",
		"the markup in the document",
		"content of elements must consist",
		"must be followed by either attribute",
		// An <?xml ...?> declaration anywhere but the very start of the document.
		"processing instruction target matching",
	}
	// Stylesheet-authoring failures. Saxon reports many of these without a code
	// prefix; Xalan/JAXP (XSLT 1.0) reports undefined functions, misplaced
	// elements, illegal attributes and type errors as plain text.
	stylesheetAuthoring := []string{
		"compilation", "static error", "is not bound", "not a stylesheet",
		"initial-template",
		"can only be used within",
		"required attribute", "illegal attribute",
		"could not find function", "funcall(",
		"cannot convert data-type",
		"error checking type of the expression",
		"transformerconfigurationexception",
		// Seen in production sitting in "other": all of them are the author's
		// stylesheet, not the input document.
		"is multiply defined",
		"is undefined",
		"format-number picture",
		"cannot find external method",
		// Second pass over what was still sitting in "other" (2026-08-19). The
		// XPath ones dominate: Xalan reports a bad path expression as "Syntax
		// error in '<expr>'", which is the stylesheet's XPath, not the input.
		"syntax error in '",
		"does not appear to be a stylesheet",
		"must precede all other element children",
		"has not been defined",
		"a sequence of more than one item is not allowed",
	}

	switch {
	// A platform limit we impose, not a mistake in the user's stylesheet, so it
	// must not be filed under "stylesheet" where it would look like user error.
	case strings.Contains(lower, "jaxp0801002") ||
		strings.Contains(lower, "feature_secure_processing"):
		class = "backend"
		code = "XPATH_OP_LIMIT"
	// No source document supplied. Saxon phrases this with spaces ("an initial
	// template"), so the hyphenated initial-template check below never caught it.
	case strings.Contains(lower, "initial template or an initial function"):
		class = "input_xml"
		code = "NO_SOURCE"
	case code == "SXXP0003" || containsAny(lower, xmlNotWellFormed):
		class = "input_xml"
		if code == "" {
			code = "PARSE"
		}
	case code != "":
		class = "stylesheet"
	case containsAny(lower, stylesheetAuthoring):
		class = "stylesheet"
		if code == "" {
			code = "COMPILE"
		}
	default:
		class = "other"
		code = "OTHER"
	}
	return code, class
}

// classifySchematronError corrects the generic classification for messages
// the Schematron path words itself: a schema that does not parse carries
// SXXP0003 like a broken input document, but it is the author's schema.
func classifySchematronError(errMsg, code, class string) (string, string) {
	switch {
	case strings.HasPrefix(errMsg, "The input XML is not well-formed"):
		return code, "input_xml"
	case strings.HasPrefix(errMsg, "No input XML was provided"):
		return "NO_SOURCE", "input_xml"
	case strings.HasPrefix(errMsg, "The schema"),
		strings.HasPrefix(errMsg, "Not a Schematron schema"),
		strings.HasPrefix(errMsg, "This is a Schematron 1.5 schema"):
		if code == "" || code == "OTHER" || code == "COMPILE" {
			code = "SCHEMA"
		}
		return code, "stylesheet"
	}
	return code, class
}

func containsAny(s string, subs []string) bool {
	for _, sub := range subs {
		if strings.Contains(s, sub) {
			return true
		}
	}
	return false
}

// parseHotspot reads "TRACE_HOT|<count>|<kind>|<label>|<line>".
func parseHotspot(line string) (Hotspot, bool) {
	parts := strings.SplitN(line, "|", 5)
	if len(parts) != 5 {
		return Hotspot{}, false
	}
	count, err := strconv.Atoi(parts[1])
	if err != nil || count <= 0 {
		return Hotspot{}, false
	}
	lineNo, err := strconv.Atoi(parts[4])
	if err != nil {
		lineNo = -1
	}
	return Hotspot{Count: count, Kind: parts[2], Label: parts[3], Line: lineNo}, true
}

func logTransformError(classOverride, version, errMsg string, req TransformRequest, sourceXML, sourceKey, clientIP string) {
	code, class := classifyTransformError(errMsg)
	if normalizeVersion(version) == SchematronVersion {
		code, class = classifySchematronError(errMsg, code, class)
	}
	if classOverride != "" {
		class = classOverride
	}
	transformErrorsTotal.WithLabelValues(class, code, normalizeVersion(version)).Inc()
	entry := map[string]interface{}{
		"event":      "transform_error",
		"class":      class,
		"error_code": code,
		"version":    version,
		"error":      truncateForLog(errMsg, errLogMessageMax),
		"source_key": sourceKey,
		"trace":      req.Trace,
		"client_ip":  clientIP,
		"xslt_b64":   b64url(truncateForLog(req.XSLT, errLogFieldMax)),
	}
	if paramsJSON, err := json.Marshal(req.Parameters); err == nil {
		entry["params_b64"] = b64url(truncateForLog(string(paramsJSON), errLogFieldMax))
	}
	if len(req.XSLT)+len(sourceXML) <= errLogReproURLMax {
		u := errLogPublicOrigin + "/?version=" + versionParam(version) +
			"&title=" + b64url("Error repro "+code) +
			"&xslt=" + b64url(req.XSLT)
		if sourceXML != "" {
			u += "&xml=" + b64url(sourceXML)
		}
		entry["repro_url"] = u
	}
	// Write the raw JSON line (no log.Println timestamp prefix) so Loki's
	// `| json` parser can consume it directly.
	//
	// containerd splits a log line at 16 KB and promtail does not stitch the
	// halves back together, so an oversized line reaches Loki as fragments that
	// `| json` cannot parse. Measured on 2026-09-18: 96% of these lines were
	// valid in `kubectl logs` and only 8.4% in Loki, and what it destroyed was
	// the repro payload of precisely the large stylesheets worth debugging.
	// The caps above keep the normal line well inside the budget; this loop is
	// the guarantee, dropping the heavy fields — least useful first — until the
	// line fits. A dropped field is named in `dropped` so the gap is visible
	// rather than silent.
	line, err := json.Marshal(entry)
	for _, field := range []string{"params_b64", "xslt_b64", "repro_url"} {
		if err != nil || len(line) <= errLogLineMax {
			break
		}
		if _, present := entry[field]; !present {
			continue
		}
		delete(entry, field)
		dropped, _ := entry["dropped"].(string)
		if dropped != "" {
			dropped += ","
		}
		entry["dropped"] = dropped + field
		line, err = json.Marshal(entry)
	}
	if err == nil {
		os.Stdout.Write(append(line, '\n'))
	}
}

func loadConfig(filename string) (*AppConfig, error) {
	data, err := os.ReadFile(filename)
	if err != nil {
		return nil, err
	}
	var config AppConfig
	if err := json.Unmarshal(data, &config); err != nil {
		return nil, err
	}
	if v := os.Getenv("DATABASE_URL"); v != "" {
		config.DatabaseURL = v
	}
	if v := os.Getenv("GOOGLE_APPLICATION_CREDENTIALS"); v != "" {
		config.FirebaseCredentials = v
	}
	if v := os.Getenv("SAXON_CLASSPATH"); v != "" {
		config.SaxonClasspath = v
	}
	return &config, nil
}

func authMiddleware(client *auth.Client) gin.HandlerFunc {
	return func(c *gin.Context) {
		header := c.GetHeader("Authorization")
		if header == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "missing authorization"})
			return
		}
		tokenStr := strings.TrimPrefix(header, "Bearer ")
		tok, err := client.VerifyIDToken(c, tokenStr)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid token"})
			return
		}
		c.Set("uid", tok.UID)
		if email, ok := tok.Claims["email"].(string); ok {
			c.Set("email", email)
		}
		c.Next()
	}
}

func corsMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Writer.Header().Set("Access-Control-Allow-Origin", "*")
		c.Writer.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		c.Writer.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Synthetic-Check")
		// The editor's POST carries Content-Type: application/json, so every one
		// is preceded by a CORS preflight. Without Max-Age the browser keeps the
		// answer for a few seconds and asks again: 6,483 OPTIONS against 14,916
		// POSTs, an extra round trip in front of a large share of transforms.
		// A day (Chrome caps it at two hours anyway).
		c.Writer.Header().Set("Access-Control-Max-Age", "86400")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

func main() {
	config, err := loadConfig("app.config")
	if err != nil {
		log.Fatalf("failed to load config: %v", err)
	}

	goPro := strings.ToLower(os.Getenv("VITE_GO_PRO")) == "true"

	var (
		authClient *auth.Client
		db         *gorm.DB
	)

	// The database used to be a Pro-only concern; saved fiddles need it too,
	// and unlike /history they are unauthenticated. Open it whenever a URL is
	// configured, and keep Firebase/history strictly behind goPro.
	if config.DatabaseURL != "" && os.Getenv("DISABLE_DATABASE") != "true" {
		var err error
		db, err = gorm.Open(postgres.Open(config.DatabaseURL), &gorm.Config{})
		if err != nil {
			// Not fatal outside Pro mode: the chart has shipped a placeholder
			// databaseUrl for a long time, so an unreachable database must
			// degrade to "fiddles off", not crashloop the whole backend.
			log.Printf("db connect failed, fiddle storage disabled: %v", err)
			db = nil
		}
	}

	if goPro {
		ctx := context.Background()
		var fbOpt option.ClientOption
		if config.FirebaseCredentials != "" {
			fbOpt = option.WithCredentialsFile(config.FirebaseCredentials)
		}
		fbApp, err := firebase.NewApp(ctx, nil, fbOpt)
		if err != nil {
			log.Fatalf("firebase init: %v", err)
		}
		authClient, err = fbApp.Auth(ctx)
		if err != nil {
			log.Fatalf("auth client: %v", err)
		}

		if db == nil {
			log.Fatalf("pro mode requires DATABASE_URL")
		}
		if err := db.AutoMigrate(&Transformation{}); err != nil {
			log.Fatalf("auto migrate: %v", err)
		}
	}

	metricsPort := os.Getenv("METRICS_PORT")
	if metricsPort == "" {
		metricsPort = "9100"
	}
	go startMetricsServer(metricsPort)

	r := gin.Default()
	r.Use(metricsMiddleware())
	r.Use(corsMiddleware())

	registerFiddleRoutes(r, db)

	r.POST("/transform", func(c *gin.Context) {
		// The production smoke test (charts/…/smoke) runs every 15 minutes and
		// marks its requests. They are served normally but kept out of the
		// metrics and the error log, which would otherwise count ~40 synthetic
		// transformations an hour alongside real use.
		synthetic := c.GetHeader("X-Synthetic-Check") != ""
		countTransform := func(version, status string) {
			if !synthetic {
				transformationsTotal.WithLabelValues(version, status).Inc()
			}
		}
		logError := func(classOverride, version, errMsg string, req TransformRequest, sourceXML, sourceKey, clientIP string) {
			if !synthetic {
				logTransformError(classOverride, version, errMsg, req, sourceXML, sourceKey, clientIP)
			}
		}
		var req TransformRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			countTransform("unknown", "bad_request")
			log.Printf("bind request failed: %v (content-length=%d)", err, c.Request.ContentLength)
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !isSupportedVersion(req.Version) {
			countTransform("invalid", "bad_request")
			c.JSON(http.StatusBadRequest, gin.H{"error": unsupportedVersionMsg})
			return
		}
		version := normalizeVersion(req.Version)
		transformationPayloadBytes.WithLabelValues(version).Observe(float64(len(req.XSLT)))
		daemonPort, traceEngine, language, sendTrace := daemonRoute(version, req.Trace)
		if sendTrace {
			traceRequestsTotal.Inc()
		}
		log.Printf("processing transform: xslt %d bytes, %d parameters", len(req.XSLT), len(req.Parameters))

		sourceXML, sourceKey := pickSourceXML(req.Parameters)
		if sourceKey != "" {
			log.Printf("using parameter %q as source document", sourceKey)
		}

		// Split params: XML values go as fileParameters (passed inline), rest as string parameters
		stringParams := make(map[string]string)
		fileParams := make(map[string]string)
		for k, v := range req.Parameters {
			if k == sourceKey {
				continue
			}
			trimmed := strings.TrimSpace(v)
			if strings.HasPrefix(trimmed, "&lt;") {
				// HTML-encoded XML (e.g. sent from a form field): decode first
				fileParams[k] = html.UnescapeString(trimmed)
			} else if strings.HasPrefix(trimmed, "<") {
				// Already valid XML — do NOT call html.UnescapeString or it will
				// convert &amp; → & and break well-formed entity references
				fileParams[k] = trimmed
			} else {
				stringParams[k] = v
			}
		}

		daemonReq := map[string]interface{}{
			"xslt":           req.XSLT,
			"source":         sourceXML,
			"parameters":     stringParams,
			"fileParameters": fileParams,
			"trace":          sendTrace,
		}
		if language != "" {
			daemonReq["language"] = language
		}
		daemonBody, err := json.Marshal(daemonReq)
		if err != nil {
			countTransform(version, "error")
			c.JSON(http.StatusInternalServerError, gin.H{"error": "cannot encode request"})
			return
		}

		start := time.Now()
		httpClient := &http.Client{Timeout: 10 * time.Second}
		resp, err := httpClient.Post(
			"http://127.0.0.1:"+daemonPort+"/transform",
			"application/json",
			bytes.NewReader(daemonBody),
		)
		if err != nil {
			countTransform(version, "unavailable")
			log.Printf("daemon call failed: %v", err)
			logError("backend", version, "daemon unavailable: "+err.Error(), req, sourceXML, sourceKey, c.ClientIP())
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "transform service unavailable"})
			return
		}
		defer resp.Body.Close()

		respBody, err := io.ReadAll(resp.Body)
		if err != nil {
			countTransform(version, "error")
			logError("backend", version, "cannot read daemon response: "+err.Error(), req, sourceXML, sourceKey, c.ClientIP())
			c.JSON(http.StatusInternalServerError, gin.H{"error": "cannot read daemon response"})
			return
		}
		elapsed := time.Since(start)
		if !synthetic {
			transformationDuration.WithLabelValues(version).Observe(elapsed.Seconds())
		}
		duration := elapsed.Milliseconds()

		var daemonResp struct {
			Result           string            `json:"result"`
			TraceText        string            `json:"traceText"`
			Error            string            `json:"error"`
			SecondaryResults map[string]string `json:"secondaryResults"`
		}
		if err := json.Unmarshal(respBody, &daemonResp); err != nil {
			countTransform(version, "error")
			logError("backend", version, "cannot parse daemon response: "+truncateForLog(string(respBody), 500), req, sourceXML, sourceKey, c.ClientIP())
			c.JSON(http.StatusInternalServerError, gin.H{"error": "cannot parse daemon response"})
			return
		}

		if daemonResp.Error != "" {
			countTransform(version, "error")
			log.Printf("transform error after %dms: %s", duration, daemonResp.Error)
			logError("", version, daemonResp.Error, req, sourceXML, sourceKey, c.ClientIP())
			userMsg := daemonResp.Error
			if friendly, ok := explainMissingInput(version, sourceXML, daemonResp.Error); ok {
				userMsg = friendly
			}
			c.JSON(http.StatusBadRequest, gin.H{"error": userMsg})
			return
		}

		log.Printf("transformation done in %dms", duration)

		var traceEntries []TraceEntry
		var hotspots []Hotspot
		traceText := daemonResp.TraceText
		if req.Trace && traceText != "" {
			log.Printf("trace size=%d bytes", len(traceText))
			lines := strings.Split(traceText, "\n")
			filtered := make([]string, 0, len(lines))
			capturing := false
			var currName string
			var buf []string
			for _, l := range lines {
				if strings.HasPrefix(l, "TRACE_DEBUG") {
					continue
				}
				// Handled before anything else: while `capturing` is on every
				// line is appended to a variable's value, so a profile line
				// slipping through would end up inside it.
				if strings.HasPrefix(l, "TRACE_HOT|") {
					if h, ok := parseHotspot(l); ok {
						hotspots = append(hotspots, h)
					}
					continue
				}
				filtered = append(filtered, l)
				if strings.HasPrefix(l, "TRACE_VAR_START|") {
					capturing = true
					currName = strings.TrimPrefix(l, "TRACE_VAR_START|")
					buf = nil
					continue
				}
				if strings.HasPrefix(l, "TRACE_VAR_END") {
					if capturing {
						traceEntries = append(traceEntries, TraceEntry{Name: currName, Value: strings.Join(buf, "\n")})
					}
					capturing = false
					currName = ""
					buf = nil
					continue
				}
				if capturing {
					buf = append(buf, l)
					continue
				}
				if strings.HasPrefix(l, "TRACE_VAR|") {
					parts := strings.SplitN(l, "|", 3)
					if len(parts) == 3 {
						traceEntries = append(traceEntries, TraceEntry{Name: parts[1], Value: parts[2]})
					}
				}
			}
			traceText = strings.Join(filtered, "\n")
		}

		countTransform(version, "success")

		c.JSON(http.StatusOK, TransformResponse{
			Result:           daemonResp.Result,
			DurationMs:       duration,
			Trace:            traceEntries,
			TraceEngine:      traceEngine,
			Hotspots:         hotspots,
			TraceText:        traceText,
			SecondaryResults: daemonResp.SecondaryResults,
		})
	})

	r.GET("/", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"status": "ok"})
	})

	// The work is done by three JVM daemons, and this process stays perfectly
	// healthy when one of them does not. On 2026-09-18 the Saxon 12 daemon ran
	// out of heap and spent 40 minutes in GC thrash answering nothing: every
	// XSLT 3.0 request timed out, while the container reported Ready with zero
	// restarts because nothing ever asked the daemons how they were. This is
	// what a probe should call. start.sh already waits on the same endpoints at
	// boot, so a daemon that fails here has degraded since.
	healthClient := &http.Client{Timeout: 2 * time.Second}
	r.GET("/healthz", func(c *gin.Context) {
		daemons := map[string]string{"3.0": "8081", "1.0": "8082", "2.0": "8083"}
		status := gin.H{}
		allOK := true
		for version, port := range daemons {
			resp, err := healthClient.Get("http://127.0.0.1:" + port + "/health")
			if err != nil {
				status[version] = "unreachable: " + err.Error()
				allOK = false
				continue
			}
			resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				status[version] = fmt.Sprintf("http %d", resp.StatusCode)
				allOK = false
				continue
			}
			status[version] = "ok"
		}
		code := http.StatusOK
		if !allOK {
			code = http.StatusServiceUnavailable
		}
		c.JSON(code, gin.H{"status": map[bool]string{true: "ok", false: "degraded"}[allOK], "daemons": status})
	})

	if goPro {
		authRoutes := r.Group("/history").Use(authMiddleware(authClient))
		authRoutes.GET("", func(c *gin.Context) {
			uid := c.GetString("uid")
			var recs []Transformation
			if err := db.Where("user_id = ?", uid).Order("created_at desc").Find(&recs).Error; err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "db error"})
				return
			}
			c.JSON(http.StatusOK, recs)
		})

		authRoutes.POST("", func(c *gin.Context) {
			uid := c.GetString("uid")
			var req struct {
				XSLT       string            `json:"xslt"`
				Parameters map[string]string `json:"parameters"`
				Note       string            `json:"note"`
			}
			if err := c.ShouldBindJSON(&req); err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
				return
			}
			paramJSON, _ := json.Marshal(req.Parameters)
			rec := Transformation{UserID: uid, XSLT: req.XSLT, Parameters: datatypes.JSON(paramJSON), Note: req.Note}
			if err := db.Create(&rec).Error; err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "db error"})
				return
			}
			c.JSON(http.StatusOK, rec)
		})

		authRoutes.DELETE(":id", func(c *gin.Context) {
			uid := c.GetString("uid")
			id := c.Param("id")
			res := db.Where("id = ? AND user_id = ?", id, uid).Delete(&Transformation{})
			if res.Error != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"error": "db error"})
				return
			}
			if res.RowsAffected == 0 {
				c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
				return
			}
			c.Status(http.StatusNoContent)
		})
	}

	r.Run(":" + config.Port)
}
