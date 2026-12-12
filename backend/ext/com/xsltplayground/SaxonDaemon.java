package com.xsltplayground;

import com.google.gson.*;
import com.sun.net.httpserver.*;
import com.xsltplayground.ext.CustomFunctions;
import net.sf.saxon.lib.ErrorReporter;
import net.sf.saxon.lib.Feature;
import net.sf.saxon.lib.FeatureKeys;
import net.sf.saxon.s9api.*;
import net.sf.saxon.serialize.SerializationProperties;

import javax.xml.transform.stream.StreamSource;
import java.io.*;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

public class SaxonDaemon {

    // Two processors: normal (optimized) and trace (no optimization, needed for variable tracing)
    static final Processor PROCESSOR;
    static final Processor TRACE_PROCESSOR;
    private static final Gson GSON = new Gson();

    static {
        Sandbox.lockDownJaxp();
        PROCESSOR = new Processor(false);
        CustomFunctions.registerAll(PROCESSOR);

        TRACE_PROCESSOR = new Processor(false);
        TRACE_PROCESSOR.setConfigurationProperty(FeatureKeys.OPTIMIZATION_LEVEL, "0");
        CustomFunctions.registerAll(TRACE_PROCESSOR);

        // Stylesheets come from anyone on the internet. Without this, doc(),
        // unparsed-text(), collection() and xsl:include could read any file in
        // the container (file:///proc/self/environ included). Only http(s).
        for (Processor p : new Processor[]{PROCESSOR, TRACE_PROCESSOR}) {
            p.setConfigurationProperty(Feature.ALLOWED_PROTOCOLS, "http,https");
            // ALLOWED_PROTOCOLS stops file:, but http to a LAN address would
            // still go through: check every request's host as well.
            net.sf.saxon.Configuration cfg = p.getUnderlyingConfiguration();
            final net.sf.saxon.lib.ResourceResolver resources = cfg.getResourceResolver();
            cfg.setResourceResolver(req -> {
                if (!req.uriIsNamespace && req.uri != null) {
                    try { Sandbox.check(req.uri, req.baseUri); }
                    catch (javax.xml.transform.TransformerException e) { throw new net.sf.saxon.trans.XPathException(e.getMessage()); }
                }
                return resources != null ? resources.resolve(req) : null;
            });
            final net.sf.saxon.lib.UnparsedTextURIResolver texts = cfg.getUnparsedTextURIResolver();
            cfg.setUnparsedTextURIResolver((uri, enc, conf) -> {
                try { Sandbox.check(uri.toString(), null); }
                catch (javax.xml.transform.TransformerException e) { throw new net.sf.saxon.trans.XPathException(e.getMessage()); }
                return texts.resolve(uri, enc, conf);
            });
            final net.sf.saxon.lib.CollectionFinder finder = cfg.getCollectionFinder();
            cfg.setCollectionFinder((ctx, uri) -> {
                try { Sandbox.check(uri, null); }
                catch (javax.xml.transform.TransformerException e) { throw new net.sf.saxon.trans.XPathException(e.getMessage()); }
                return finder.findCollection(ctx, uri);
            });
        }

        // Warm up both processors so the first real request pays no JVM class-loading cost
        String warmupXslt =
            "<xsl:stylesheet version='2.0' xmlns:xsl='http://www.w3.org/1999/XSL/Transform'>" +
            "<xsl:template match='/'><out/></xsl:template></xsl:stylesheet>";
        String warmupXml = "<root/>";
        for (Processor proc : new Processor[]{PROCESSOR, TRACE_PROCESSOR}) {
            try {
                XsltCompiler c = proc.newXsltCompiler();
                XsltExecutable exec = c.compile(new StreamSource(new StringReader(warmupXslt)));
                XsltTransformer t = exec.load();
                XdmNode doc = proc.newDocumentBuilder()
                        .build(new StreamSource(new StringReader(warmupXml)));
                t.setInitialContextNode(doc);
                Serializer ser = proc.newSerializer(new StringWriter());
                t.setDestination(ser);
                t.transform();
            } catch (Exception e) {
                System.err.println("Warm-up warning: " + e.getMessage());
            }
        }
        System.out.println("SaxonDaemon: warm-up complete.");
    }

    public static void main(String[] args) throws Exception {
        int port = 8081;
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 32);
        server.createContext("/transform", Deadline.guard(new TransformHandler()));
        server.createContext("/health", exchange -> {
            boolean ok = !Deadline.poisoned();
            byte[] resp = (ok ? "ok" : "stuck transformation").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "text/plain");
            exchange.sendResponseHeaders(ok ? 200 : 503, resp.length);
            try (OutputStream os = exchange.getResponseBody()) { os.write(resp); }
        });
        int threads = Math.max(2, Runtime.getRuntime().availableProcessors());
        server.setExecutor(Executors.newFixedThreadPool(threads));
        // Compile the Schematron transpiler before the first request needs it.
        SchematronHandler.warmUp();
        server.start();
        System.out.println("SaxonDaemon ready on :" + port + " (threads=" + threads + ")");
    }

    static class TransformHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            if (!exchange.getRequestMethod().equalsIgnoreCase("POST")) {
                exchange.sendResponseHeaders(405, -1);
                exchange.close();
                return;
            }

            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);

            // XQuery and Schematron requests carry "language":"xquery" or
            // "language":"schematron" and take their own path, so nothing
            // below changes for XSLT. The cheap contains() check keeps
            // XSLT requests from being parsed twice.
            if (body.contains("\"language\"")) {
                JsonObject peek = null;
                try { peek = GSON.fromJson(body, JsonObject.class); } catch (Exception ignored) { }
                String language = (peek != null && peek.has("language") && peek.get("language").isJsonPrimitive())
                        ? peek.get("language").getAsString() : "";
                if ("xquery".equals(language)) {
                    XQueryHandler.handle(exchange, peek);
                    return;
                }
                if ("schematron".equals(language)) {
                    SchematronHandler.handle(exchange, peek);
                    return;
                }
            }

            JsonObject response = new JsonObject();
            int status = 200;
            // Declared before the try so the catch block can read them.
            String source = "";
            final List<String> compileErrors = new ArrayList<>();

            try {
                JsonObject req = GSON.fromJson(body, JsonObject.class);

                String xslt   = req.has("xslt")   ? req.get("xslt").getAsString()   : "";
                source = req.has("source")  ? req.get("source").getAsString() : "";
                boolean trace = req.has("trace") && req.get("trace").getAsBoolean();

                Map<String, String> params     = jsonObjectToMap(req, "parameters");
                Map<String, String> fileParams = jsonObjectToMap(req, "fileParameters");

                Processor proc = trace ? TRACE_PROCESSOR : PROCESSOR;

                // Per-request trace sink — each request writes to its own buffer (thread-safe)
                ByteArrayOutputStream traceBuf = new ByteArrayOutputStream();
                PrintStream traceSink = new PrintStream(traceBuf, true, StandardCharsets.UTF_8);

                // Collect detailed compile diagnostics (code + message + line) so the
                // user sees the real error instead of Saxon's generic summary
                // ("Errors were reported during stylesheet compilation").
                // Kept outside the reporter so a retry can forget it together
                // with compileErrors (see below).
                final Set<String> seen = new LinkedHashSet<>();
                final ErrorReporter collector = new ErrorReporter() {
                    @Override public void report(XmlProcessingError error) {
                        if (error == null || error.isWarning()) return;
                        StringBuilder sb = new StringBuilder();
                        QName code = error.getErrorCode();
                        if (code != null) sb.append(code.getLocalName()).append(": ");
                        String msg = error.getMessage();
                        sb.append(msg != null ? msg : "static error");
                        int line = (error.getLocation() != null) ? error.getLocation().getLineNumber() : -1;
                        if (line > 0) sb.append(" (line ").append(line).append(")");
                        String formatted = sb.toString();
                        if (seen.add(formatted)) compileErrors.add(formatted);
                    }
                };

                XsltCompiler compiler = proc.newXsltCompiler();
                compiler.setErrorReporter(new Runner.DeduplicatingErrorReporter(collector));

                boolean instrumentationEnabled = false;
                if (trace) {
                    instrumentationEnabled = Runner.enableCompileWithTracing(compiler);
                }

                XsltExecutable exec;
                try {
                    exec = compiler.compile(new StreamSource(new StringReader(xslt)));
                } catch (SaxonApiException e) {
                    if (trace && instrumentationEnabled) {
                        // Retry without instrumentation. Forget what the first
                        // attempt saw as well as what it collected: clearing only
                        // compileErrors left `seen` full, so the retry's errors —
                        // the same ones — were all dropped as duplicates and the
                        // user got Saxon's bare "Errors were reported during
                        // stylesheet compilation". Every traced compile error, in
                        // 2.0 and 3.0, came out that way.
                        seen.clear();
                        compileErrors.clear();
                        compiler = proc.newXsltCompiler();
                        compiler.setErrorReporter(new Runner.DeduplicatingErrorReporter(collector));
                        exec = compiler.compile(new StreamSource(new StringReader(xslt)));
                    } else {
                        throw e;
                    }
                }

                XsltTransformer transformer = exec.load();

                Runnable flushProfile = null;
                if (trace) {
                    flushProfile = Runner.attachTraceListener(proc, transformer, traceSink);
                }

                // Source document — omit when empty so Saxon can invoke xsl:initial-template
                if (source != null && !source.isEmpty()) {
                    XdmNode doc = proc.newDocumentBuilder()
                            .build(new StreamSource(new StringReader(source)));
                    transformer.setInitialContextNode(doc);
                }

                // String parameters
                for (Map.Entry<String, String> e : params.entrySet()) {
                    transformer.setParameter(new QName(e.getKey()), new XdmAtomicValue(e.getValue()));
                }

                // File/XML parameters passed inline
                for (Map.Entry<String, String> e : fileParams.entrySet()) {
                    String val = e.getValue().trim();
                    if (val.startsWith("<")) {
                        XdmNode node = proc.newDocumentBuilder()
                                .build(new StreamSource(new StringReader(val)));
                        transformer.setParameter(new QName(e.getKey()), node);
                    } else {
                        transformer.setParameter(new QName(e.getKey()), new XdmAtomicValue(val));
                    }
                }

                // Capture secondary documents produced by xsl:result-document
                Map<String, StringWriter> secondaryWriters = new LinkedHashMap<>();
                transformer.setResultDocumentHandler(uri -> {
                    String key = uri != null ? uri.toString() : "secondary-" + secondaryWriters.size();
                    StringWriter sw = new StringWriter();
                    secondaryWriters.put(key, sw);
                    return proc.newSerializer(sw);
                });

                StringWriter resultWriter = new StringWriter();
                Serializer ser = proc.newSerializer(resultWriter);
                transformer.setDestination(ser);
                transformer.transform();

                if (flushProfile != null) {
                    flushProfile.run();
                }
                traceSink.flush();
                response.addProperty("result", resultWriter.toString());
                response.addProperty("traceText", trace ? traceBuf.toString(StandardCharsets.UTF_8) : "");

                if (!secondaryWriters.isEmpty()) {
                    JsonObject secondary = new JsonObject();
                    for (Map.Entry<String, StringWriter> e : secondaryWriters.entrySet()) {
                        secondary.addProperty(e.getKey(), e.getValue().toString());
                    }
                    response.add("secondaryResults", secondary);
                }

            } catch (SaxonApiException e) {
                // Prefer the detailed diagnostics captured by the ErrorReporter over
                // Saxon's generic top-level summary.
                String detail = !compileErrors.isEmpty()
                        ? String.join("\n", compileErrors)
                        : (e.getMessage() != null ? e.getMessage() : e.toString());
                // Friendly guidance for the common "forgot the input XML" case: with no
                // source document Saxon invokes the default xsl:initial-template, which
                // most stylesheets do not define.
                if ((source == null || source.isEmpty()) && detail != null
                        && detail.contains("initial-template")) {
                    detail = "No input XML was provided, so Saxon tried to invoke the default "
                            + "xsl:initial-template — which this stylesheet does not define. "
                            + "Add an input XML document, or define "
                            + "<xsl:template name=\"xsl:initial-template\"> as the entry point.";
                }
                response.addProperty("error", detail);
                status = 400;
            } catch (Exception e) {
                response.addProperty("error", e.toString());
                status = 500;
            }

            byte[] respBytes = GSON.toJson(response).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, respBytes.length);
            try (OutputStream os = exchange.getResponseBody()) { os.write(respBytes); }
        }

        static Map<String, String> jsonObjectToMap(JsonObject req, String key) {
            Map<String, String> result = new LinkedHashMap<>();
            if (req.has(key) && req.get(key).isJsonObject()) {
                for (Map.Entry<String, JsonElement> e : req.getAsJsonObject(key).entrySet()) {
                    result.put(e.getKey(), e.getValue().getAsString());
                }
            }
            return result;
        }
    }

    /**
     * XQuery 3.1 on the same Saxon 12 processor. The query runs against the
     * input XML as its context item, string parameters and XML file
     * parameters are bound as external variables, and the result is
     * serialized with the query's own output declarations. Trace is an XSLT
     * feature here (it hooks the stylesheet compiler) and is ignored.
     */
    static final class XQueryHandler {
        private XQueryHandler() {}

        static void handle(HttpExchange exchange, JsonObject req) throws IOException {
            JsonObject response = new JsonObject();
            int status = 200;
            final List<String> compileErrors = new ArrayList<>();
            try {
                String query  = req.has("xslt")   ? req.get("xslt").getAsString()   : "";
                String source = req.has("source") ? req.get("source").getAsString() : "";
                Map<String, String> params     = TransformHandler.jsonObjectToMap(req, "parameters");
                Map<String, String> fileParams = TransformHandler.jsonObjectToMap(req, "fileParameters");

                Processor proc = PROCESSOR;
                final Set<String> seen = new LinkedHashSet<>();
                ErrorReporter collector = error -> {
                    if (error == null || error.isWarning()) return;
                    StringBuilder sb = new StringBuilder();
                    QName code = error.getErrorCode();
                    if (code != null) sb.append(code.getLocalName()).append(": ");
                    String msg = error.getMessage();
                    sb.append(msg != null ? msg : "static error");
                    int line = (error.getLocation() != null) ? error.getLocation().getLineNumber() : -1;
                    if (line > 0) sb.append(" (line ").append(line).append(")");
                    String formatted = sb.toString();
                    if (seen.add(formatted)) compileErrors.add(formatted);
                };

                XQueryCompiler compiler = proc.newXQueryCompiler();
                compiler.setErrorReporter(new Runner.DeduplicatingErrorReporter(collector));
                // There are no library modules to import, and the default
                // resolver reads any location it is given, server files
                // included, and quotes their first line in the error.
                compiler.setModuleURIResolver((moduleURI, baseURI, locations) -> {
                    throw new net.sf.saxon.trans.XPathException(
                            "Importing library modules is not supported here; "
                            + "declare the functions in the query itself", "XQST0059");
                });
                XQueryExecutable exec = compiler.compile(query);
                // From here on errors are dynamic: Saxon's exception carries the
                // detail, and nothing collected while compiling applies.
                compileErrors.clear();

                XQueryEvaluator evaluator = exec.load();
                if (!source.isEmpty()) {
                    XdmNode doc = proc.newDocumentBuilder()
                            .build(new StreamSource(new StringReader(source)));
                    evaluator.setContextItem(doc);
                }

                // Saxon ignores values for variables the query does not declare,
                // which is what we want: the editor sends every parameter row.
                for (Map.Entry<String, String> e : params.entrySet()) {
                    evaluator.setExternalVariable(new QName(e.getKey()), new XdmAtomicValue(e.getValue()));
                }
                for (Map.Entry<String, String> e : fileParams.entrySet()) {
                    String val = e.getValue().trim();
                    if (val.startsWith("<")) {
                        XdmNode node = proc.newDocumentBuilder()
                                .build(new StreamSource(new StringReader(val)));
                        evaluator.setExternalVariable(new QName(e.getKey()), node);
                    } else {
                        evaluator.setExternalVariable(new QName(e.getKey()), new XdmAtomicValue(val));
                    }
                }

                XdmValue value = evaluator.evaluate();

                // The query's own declarations (declare option output:…) win.
                // Where it declares nothing, pick what reads best in a result
                // pane: no XML declaration in front of "3", indented XML, and
                // the adaptive method when the result holds maps, arrays or
                // functions, which the xml method refuses to serialize.
                SerializationProperties declared = exec.getUnderlyingCompiledQuery()
                        .getExecutable().getPrimarySerializationProperties();
                Properties props = new Properties();
                props.putAll(declared.getProperties());
                if (!props.containsKey("method") && containsNonXmlItems(value)) {
                    props.setProperty("method", "adaptive");
                }
                props.putIfAbsent("omit-xml-declaration", "yes");
                props.putIfAbsent("indent", "yes");

                StringWriter resultWriter = new StringWriter();
                Serializer ser = proc.newSerializer(resultWriter);
                ser.setOutputProperties(new SerializationProperties(props, declared.getCharacterMapIndex()));
                ser.serializeXdmValue(value);
                response.addProperty("result", resultWriter.toString());
                response.addProperty("traceText", "");
            } catch (SaxonApiException e) {
                String detail;
                if (!compileErrors.isEmpty()) {
                    detail = String.join("\n", compileErrors);
                } else {
                    // Same "CODE: message (line N)" shape as compile errors.
                    StringBuilder sb = new StringBuilder();
                    QName code = e.getErrorCode();
                    String msg = e.getMessage() != null ? e.getMessage() : e.toString();
                    if (code != null && !msg.startsWith(code.getLocalName())) {
                        sb.append(code.getLocalName()).append(": ");
                    }
                    sb.append(msg);
                    if (e.getLineNumber() > 0) sb.append(" (line ").append(e.getLineNumber()).append(")");
                    detail = sb.toString();
                }
                response.addProperty("error", detail);
                status = 400;
            } catch (Exception e) {
                response.addProperty("error", e.toString());
                status = 500;
            }

            byte[] respBytes = GSON.toJson(response).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, respBytes.length);
            try (OutputStream os = exchange.getResponseBody()) { os.write(respBytes); }
        }

        private static boolean containsNonXmlItems(XdmValue value) {
            for (XdmItem item : value) {
                if (item instanceof XdmMap || item instanceof XdmArray || item instanceof XdmFunctionItem) {
                    return true;
                }
            }
            return false;
        }
    }

    /**
     * ISO Schematron validation on the same Saxon 12 processor. The editor
     * text is the schema and the input XML is the document to validate.
     * SchXslt2's transpile.xsl turns the schema into a validation stylesheet,
     * which is compiled and run on the document; the SVRL report it writes is
     * the result.
     *
     * Everything runs on PROCESSOR, so the sandbox installed in the static
     * block covers it: sch:include/sch:extends are read with document() by
     * the transpiler, and doc()/unparsed-text() in a rule run inside the
     * validation stylesheet, all through the same resolvers (public http and
     * https only). transpile.xsl itself is read once from the classpath as a
     * stream: Saxon parses it directly, no resolver is asked for it, and the
     * systemId given to it is not a scheme anything can be fetched from, so
     * nothing a schema resolves against it can be loaded either.
     */
    static final class SchematronHandler {
        private SchematronHandler() {}

        static final String SCH_NS = "http://purl.oclc.org/dsdl/schematron";
        static final String OLD_SCH_NS = "http://www.ascc.net/xml/schematron";
        static final String XSLT_NS = "http://www.w3.org/1999/XSL/Transform";
        static final String SCHXSLT_NS = "http://dmaus.name/ns/2023/schxslt";
        /** Inside schxslt2-1.11.4.jar (name.dmaus.schxslt:schxslt2), on the daemon's classpath. */
        static final String TRANSPILER_RESOURCE = "content/transpile.xsl";
        static final String TRANSPILER_SYSTEM_ID = "classpath:/content/transpile.xsl";
        // Base URIs of the user's schema and of the stylesheet made from it.
        // Not http(s), so the sandbox refuses anything resolved against them.
        static final String SCHEMA_SYSTEM_ID = "schema:/schema.sch";
        static final String VALIDATOR_SYSTEM_ID = "schema:/validator.xsl";
        private static final java.util.regex.Pattern DYNAMIC_ERROR = java.util.regex.Pattern.compile(
                "Error code: (?:[\\w.-]+:)?(\\S+) Reason: (.*)$", java.util.regex.Pattern.DOTALL);

        private static volatile XsltExecutable transpiler;

        /** transpile.xsl compiled once; XsltExecutable is thread-safe. */
        static XsltExecutable transpiler() throws SaxonApiException, IOException {
            XsltExecutable t = transpiler;
            if (t != null) return t;
            synchronized (SchematronHandler.class) {
                if (transpiler == null) {
                    try (InputStream in = SaxonDaemon.class.getClassLoader().getResourceAsStream(TRANSPILER_RESOURCE)) {
                        if (in == null) {
                            throw new IOException("Schematron is not available: " + TRANSPILER_RESOURCE
                                    + " (SchXslt2) is not on the classpath");
                        }
                        transpiler = PROCESSOR.newXsltCompiler().compile(new StreamSource(in, TRANSPILER_SYSTEM_ID));
                    }
                }
                return transpiler;
            }
        }

        // A compiled EN 16931 validator holds a few MB of heap; the daemon has
        // 256 MB, so only a handful are kept, least recently used first out.
        private static final int VALIDATOR_CACHE_SIZE = 4;
        private static final Map<String, XsltExecutable> VALIDATORS =
                new LinkedHashMap<String, XsltExecutable>(16, 0.75f, true) {
                    @Override protected boolean removeEldestEntry(Map.Entry<String, XsltExecutable> eldest) {
                        return size() > VALIDATOR_CACHE_SIZE;
                    }
                };

        static XsltExecutable cachedValidator(String key) {
            synchronized (VALIDATORS) { return VALIDATORS.get(key); }
        }

        static void cacheValidator(String key, XsltExecutable exec) {
            synchronized (VALIDATORS) { VALIDATORS.put(key, exec); }
        }

        static String sha256(String text) {
            try {
                byte[] d = java.security.MessageDigest.getInstance("SHA-256")
                        .digest(text.getBytes(StandardCharsets.UTF_8));
                StringBuilder sb = new StringBuilder();
                for (byte b : d) sb.append(String.format("%02x", b));
                return sb.toString();
            } catch (java.security.NoSuchAlgorithmException ex) {
                throw new IllegalStateException(ex);
            }
        }

        static void warmUp() {
            String schema = "<sch:schema xmlns:sch='" + SCH_NS + "' queryBinding='xslt2'>"
                    + "<sch:pattern><sch:rule context='/*'><sch:assert test='true()' id='w'>x</sch:assert>"
                    + "</sch:rule></sch:pattern></sch:schema>";
            try {
                validate(schema, "<root/>", Collections.emptyMap(), Collections.emptyMap());
                System.out.println("SaxonDaemon: Schematron ready.");
            } catch (Exception e) {
                System.err.println("Schematron warm-up warning: " + e.getMessage());
            }
        }

        /** A message for the person who wrote the schema, already worded. */
        static final class UserError extends Exception {
            UserError(String message) { super(message); }
        }

        static void handle(HttpExchange exchange, JsonObject req) throws IOException {
            JsonObject response = new JsonObject();
            int status = 200;
            try {
                String schema = req.has("xslt")   ? req.get("xslt").getAsString()   : "";
                String source = req.has("source") ? req.get("source").getAsString() : "";
                Map<String, String> params     = TransformHandler.jsonObjectToMap(req, "parameters");
                Map<String, String> fileParams = TransformHandler.jsonObjectToMap(req, "fileParameters");
                response.addProperty("result", validate(schema, source, params, fileParams));
                response.addProperty("traceText", "");
            } catch (UserError e) {
                response.addProperty("error", e.getMessage());
                status = 400;
            } catch (Exception e) {
                response.addProperty("error", e.toString());
                status = 500;
            }
            byte[] respBytes = GSON.toJson(response).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, respBytes.length);
            try (OutputStream os = exchange.getResponseBody()) { os.write(respBytes); }
        }

        /** Returns the indented SVRL report. */
        static String validate(String schema, String source, Map<String, String> params,
                               Map<String, String> fileParams) throws UserError, IOException {
            Processor proc = PROCESSOR;
            if (schema.trim().isEmpty()) {
                throw new UserError("The Schematron schema is empty");
            }

            // Compiling a schema is the slow part: the official EN 16931 rules
            // (300 KB) take 2-4 s warm and passed the 8 s deadline on a cold
            // pod. People rerun the same schema against invoice after invoice,
            // so keep the last few compiled validators.
            String phaseParam = params.get("phase");
            String cacheKey = sha256(schema) + "|" + (phaseParam == null ? "" : phaseParam.trim());
            StringBuilder halted = new StringBuilder();
            XsltExecutable exec = cachedValidator(cacheKey);
            if (exec == null) {
            // 1. The schema has to be XML, and ISO Schematron.
            XdmNode schemaDoc;
            try {
                // A fixed base URI with a scheme nothing can be fetched from:
                // without one Saxon resolves a relative sch:include against
                // the daemon's working directory (refused, but it names the
                // path in the error).
                DocumentBuilder builder = proc.newDocumentBuilder();
                builder.setLineNumbering(true);
                schemaDoc = builder.build(new StreamSource(new StringReader(schema), SCHEMA_SYSTEM_ID));
            } catch (SaxonApiException e) {
                throw new UserError("The schema is not well-formed XML: " + format(e, true));
            }
            checkRoot(schemaDoc);

            // 2. Schema -> validation stylesheet. A phase can be picked with a
            // "phase" parameter; schema-level sch:let/sch:param become
            // stylesheet parameters, set from the remaining rows below.
            XdmNode validator;
            try {
                Xslt30Transformer tp = transpiler().load30();
                quiet(proc, tp, halted);
                String phase = params.get("phase");
                if (phase != null && !phase.trim().isEmpty()) {
                    tp.setStylesheetParameters(Collections.singletonMap(
                            new QName(SCHXSLT_NS, "phase"), new XdmAtomicValue(phase.trim())));
                }
                tp.setGlobalContextItem(schemaDoc);
                XdmDestination out = new XdmDestination();
                out.setBaseURI(java.net.URI.create(VALIDATOR_SYSTEM_ID));
                tp.applyTemplates(schemaDoc, out);
                validator = out.getXdmNode();
            } catch (SaxonApiException e) {
                // Line numbers here point into transpile.xsl, not the schema.
                throw new UserError("The schema could not be compiled: " + format(e, false, halted));
            }

            // 3. Compile it. Errors are in the schema's XPath (rule contexts,
            // tests, lets); their line numbers would point into the generated
            // stylesheet, so they are left out.
            final List<String> compileErrors = new ArrayList<>();
            final Set<String> seen = new LinkedHashSet<>();
            ErrorReporter collector = error -> {
                if (error == null || error.isWarning()) return;
                StringBuilder sb = new StringBuilder();
                QName code = error.getErrorCode();
                if (code != null) sb.append(code.getLocalName()).append(": ");
                String msg = error.getMessage();
                sb.append(msg != null ? msg : "static error");
                if (seen.add(sb.toString())) compileErrors.add(sb.toString());
            };
            try {
                XsltCompiler compiler = proc.newXsltCompiler();
                compiler.setErrorReporter(new Runner.DeduplicatingErrorReporter(collector));
                exec = compiler.compile(validator.asSource());
            } catch (SaxonApiException e) {
                // A syntax error in one of the schema's expressions is the
                // usual cause; point at it in the schema, with its line.
                String located = locateXPathError(proc, schemaDoc);
                if (located != null) throw new UserError(located);
                throw new UserError(!compileErrors.isEmpty()
                        ? String.join("\n", compileErrors)
                        : format(e, false));
            }

            cacheValidator(cacheKey, exec);
            }

            // 4. The document to validate.
            if (source == null || source.trim().isEmpty()) {
                throw new UserError("No input XML was provided. Paste the XML document to validate "
                        + "into the Input XML pane.");
            }
            XdmNode doc;
            try {
                doc = proc.newDocumentBuilder().build(new StreamSource(new StringReader(source)));
            } catch (SaxonApiException e) {
                throw new UserError("The input XML is not well-formed: " + format(e, true));
            }

            // 5. Validate.
            try {
                Xslt30Transformer vt = exec.load30();
                quiet(proc, vt, halted);
                Map<QName, XdmValue> lets = new LinkedHashMap<>();
                for (Map.Entry<String, String> e : params.entrySet()) {
                    if (!isNCName(e.getKey())) continue;
                    lets.put(new QName(e.getKey()), letValue(e.getValue()));
                }
                for (Map.Entry<String, String> e : fileParams.entrySet()) {
                    if (!isNCName(e.getKey())) continue;
                    String val = e.getValue().trim();
                    lets.put(new QName(e.getKey()), val.startsWith("<")
                            ? proc.newDocumentBuilder().build(new StreamSource(new StringReader(val)))
                            : letValue(val));
                }
                vt.setStylesheetParameters(lets);
                vt.setGlobalContextItem(doc);
                XdmDestination svrl = new XdmDestination();
                vt.applyTemplates(doc, svrl);

                StringWriter sw = new StringWriter();
                Serializer ser = proc.newSerializer(sw);
                ser.setOutputProperty(Serializer.Property.METHOD, "xml");
                ser.setOutputProperty(Serializer.Property.INDENT, "yes");
                ser.setOutputProperty(Serializer.Property.OMIT_XML_DECLARATION, "yes");
                ser.serializeNode(svrl.getXdmNode());
                return sw.toString();
            } catch (SaxonApiException e) {
                throw new UserError(format(e, false, halted));
            }
        }

        private static void checkRoot(XdmNode schemaDoc) throws UserError {
            XdmNode root = null;
            for (XdmNode child : schemaDoc.children()) {
                if (child.getNodeKind() == XdmNodeKind.ELEMENT) { root = child; break; }
            }
            if (root == null) throw new UserError("The schema has no root element");
            QName name = root.getNodeName();
            String ns = name.getNamespace();
            if (SCH_NS.equals(ns) && "schema".equals(name.getLocalName())) return;
            if (OLD_SCH_NS.equals(ns)) {
                throw new UserError("This is a Schematron 1.5 schema (namespace " + OLD_SCH_NS
                        + "). Only ISO Schematron is supported: change the namespace to " + SCH_NS + ".");
            }
            StringBuilder sb = new StringBuilder("Not a Schematron schema: the root element is <")
                    .append(name.toString()).append(">");
            if (!ns.isEmpty()) sb.append(" in the namespace ").append(ns);
            sb.append(", and a schema starts with <sch:schema> in the namespace ").append(SCH_NS).append(".");
            if (XSLT_NS.equals(ns)) sb.append(" This is an XSLT stylesheet: pick an XSLT version in the menu.");
            throw new UserError(sb.toString());
        }

        private static final Set<String> XPATH_ATTRIBUTES = new HashSet<>(Arrays.asList(
                "assert/test", "report/test", "let/value", "param/value", "value-of/select",
                "name/path", "pattern/documents", "rule/context"));

        /**
         * Finds the first schema expression with a syntax or namespace-prefix
         * error, compiling each on its own. Variables and functions are not
         * judged (a let or an xsl:function declares them elsewhere), only
         * XPST0003, XPST0081 and XTSE0340 (a rule context that is not a pattern).
         */
        static String locateXPathError(Processor proc, XdmNode schemaDoc) {
            XPathCompiler xpc = proc.newXPathCompiler();
            xpc.setAllowUndeclaredVariables(true);
            List<XdmNode> elements = new ArrayList<>();
            collectElements(schemaDoc, elements);
            for (XdmNode el : elements) {
                QName n = el.getNodeName();
                if (SCH_NS.equals(n.getNamespace()) && "ns".equals(n.getLocalName())) {
                    String prefix = el.getAttributeValue(new QName("prefix"));
                    String uri = el.getAttributeValue(new QName("uri"));
                    if (prefix != null && uri != null && !prefix.isEmpty()) xpc.declareNamespace(prefix, uri);
                }
            }
            for (XdmNode el : elements) {
                QName n = el.getNodeName();
                if (!SCH_NS.equals(n.getNamespace())) continue;
                for (XdmSequenceIterator<XdmNode> it = el.axisIterator(Axis.ATTRIBUTE); it.hasNext(); ) {
                    XdmNode attr = it.next();
                    String key = n.getLocalName() + "/" + attr.getNodeName().getLocalName();
                    if (!XPATH_ATTRIBUTES.contains(key) || !attr.getNodeName().getNamespace().isEmpty()) continue;
                    String expr = attr.getStringValue();
                    try {
                        if (key.equals("rule/context")) xpc.compilePattern(expr);
                        else xpc.compile(expr);
                    } catch (SaxonApiException e) {
                        QName code = e.getErrorCode();
                        String local = code != null ? code.getLocalName() : "";
                        if (!local.equals("XPST0003") && !local.equals("XPST0081") && !local.equals("XTSE0340")) continue;
                        String msg = e.getMessage() != null ? e.getMessage() : e.toString();
                        if (msg.startsWith(local)) msg = msg.substring(local.length()).replaceFirst("^:\\s*", "");
                        StringBuilder sb = new StringBuilder(local).append(": ").append(msg)
                                .append(" in <sch:").append(n.getLocalName()).append(" ")
                                .append(attr.getNodeName().getLocalName()).append("=\"").append(expr).append("\">");
                        if (el.getLineNumber() > 0) sb.append(" (line ").append(el.getLineNumber()).append(")");
                        return sb.toString();
                    }
                }
            }
            return null;
        }

        private static void collectElements(XdmNode node, List<XdmNode> out) {
            for (XdmNode child : node.children()) {
                if (child.getNodeKind() == XdmNodeKind.ELEMENT) {
                    out.add(child);
                    collectElements(child, out);
                }
            }
        }

        /**
         * No console output, and xsl:result-document never reaches a file.
         * The text of a terminating xsl:message is kept in `halted`: SchXslt2
         * reports what went wrong that way (a dynamic error in a rule, an
         * unsupported construct), and Saxon's exception only says "terminated
         * by xsl:message".
         */
        private static void quiet(Processor proc, Xslt30Transformer t, StringBuilder halted) {
            t.setMessageHandler(message -> {
                if (message.isTerminate()) {
                    halted.setLength(0);
                    halted.append(message.getStringValue().trim());
                }
            });
            t.setResultDocumentHandler(uri -> proc.newSerializer(new StringWriter()));
        }

        /**
         * A parameter row as the value of a schema-level sch:let. The let
         * becomes an xsl:param, usually without a type, so the value keeps
         * the type it is given: a number when it reads as one (a tolerance,
         * a limit, compared with le/gt), a string otherwise (a code).
         */
        static XdmAtomicValue letValue(String v) {
            String t = v.trim();
            try {
                if (t.matches("[+-]?\\d+")) return new XdmAtomicValue(new java.math.BigInteger(t).longValueExact());
                if (t.matches("[+-]?(\\d+\\.\\d*|\\.\\d+)")) return new XdmAtomicValue(new java.math.BigDecimal(t));
            } catch (ArithmeticException | NumberFormatException ignored) {
                // too big for a long: keep it as text
            }
            return new XdmAtomicValue(v);
        }

        private static boolean isNCName(String s) {
            return s != null && net.sf.saxon.om.NameChecker.isValidNCName(s);
        }

        static String format(SaxonApiException e, boolean withLine) {
            return format(e, withLine, null);
        }

        /** "CODE: message (line N)", the shape every other error has. */
        static String format(SaxonApiException e, boolean withLine, CharSequence halted) {
            StringBuilder sb = new StringBuilder();
            QName code = e.getErrorCode();
            String msg = e.getMessage() != null ? e.getMessage() : e.toString();
            if (halted != null && halted.length() > 0) {
                msg = halted.toString();
                // A dynamic error in a rule: "Running the ISO Schematron
                // validation failed with a dynamic error. Error code: err:X
                // Reason: Y" reads better as "X: Y".
                java.util.regex.Matcher m = DYNAMIC_ERROR.matcher(msg);
                if (m.find()) return m.group(1) + ": " + m.group(2);
            }
            if (code != null && !msg.startsWith(code.getLocalName())) {
                sb.append(code.getLocalName()).append(": ");
            }
            sb.append(msg);
            if (withLine && e.getLineNumber() > 0) sb.append(" (line ").append(e.getLineNumber()).append(")");
            return sb.toString();
        }
    }
}
