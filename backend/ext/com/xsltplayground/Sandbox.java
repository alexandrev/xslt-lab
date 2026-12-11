package com.xsltplayground;

import javax.xml.transform.Source;
import javax.xml.transform.TransformerException;
import javax.xml.transform.URIResolver;
import java.net.URI;

/**
 * Keeps user stylesheets away from the container's filesystem. Everything a
 * stylesheet can fetch (doc(), document(), unparsed-text(), collection(),
 * xsl:include/import, DTDs) must be http or https; file:, jar:, ftp: and the
 * rest are refused. Only JDK types here, so every daemon can use it whatever
 * Saxon version it is compiled against.
 */
final class Sandbox {
    private Sandbox() {}

    /** JDK-wide JAXP limits: no external DTDs or schemas, stylesheets only over http(s). */
    static void lockDownJaxp() {
        System.setProperty("javax.xml.accessExternalDTD", "");
        System.setProperty("javax.xml.accessExternalSchema", "");
        System.setProperty("javax.xml.accessExternalStylesheet", "http,https");
    }

    static void check(String href, String base) throws TransformerException {
        String scheme = null;
        try {
            URI uri = (base != null && !base.isEmpty()) ? new URI(base).resolve(href) : new URI(href);
            scheme = uri.getScheme();
        } catch (Exception e) {
            // unparseable: refuse below
        }
        if (scheme == null || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) {
            throw new TransformerException("Access to \"" + href + "\" is not allowed: only http and https URLs can be loaded");
        }
    }

    /** Wraps a resolver (or the JDK default when null) so only http(s) gets through. */
    static URIResolver guard(URIResolver delegate) {
        return (href, base) -> {
            check(href, base);
            return delegate != null ? delegate.resolve(href, base) : null;
        };
    }
}
