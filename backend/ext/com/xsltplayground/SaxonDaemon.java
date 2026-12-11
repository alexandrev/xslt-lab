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

            // XQuery requests carry "language":"xquery" and take their own path,
            // so nothing below changes for XSLT. The cheap contains() check keeps
            // XSLT requests from being parsed twice.
            if (body.contains("\"language\"")) {
                JsonObject peek = null;
                try { peek = GSON.fromJson(body, JsonObject.class); } catch (Exception ignored) { }
                if (peek != null && peek.has("language") && peek.get("language").isJsonPrimitive()
                        && "xquery".equals(peek.get("language").getAsString())) {
                    XQueryHandler.handle(exchange, peek);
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
}
