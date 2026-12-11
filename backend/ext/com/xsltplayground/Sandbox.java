package com.xsltplayground;

import javax.xml.transform.Source;
import javax.xml.transform.TransformerException;
import javax.xml.transform.URIResolver;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;

/**
 * Keeps user stylesheets away from the container's filesystem and from the
 * private network it sits on. Everything a stylesheet can fetch (doc(),
 * document(), unparsed-text(), collection(), xsl:include/import, DTDs) must be
 * http or https to a public address; file:, jar:, ftp: and the rest are
 * refused, and so are hosts that resolve to loopback, private, link-local or
 * other non-public ranges (the LAN behind the cluster has unauthenticated
 * services). Only JDK types here, so every daemon can use it whatever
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
        String host = null;
        try {
            URI uri = (base != null && !base.isEmpty()) ? new URI(base).resolve(href) : new URI(href);
            host = uri.getHost();
        } catch (Exception e) {
            // handled below
        }
        if (host == null || host.isEmpty()) {
            throw new TransformerException("Access to \"" + href + "\" is not allowed: the URL has no host");
        }
        InetAddress[] addresses;
        try {
            addresses = InetAddress.getAllByName(host);
        } catch (Exception e) {
            throw new TransformerException("Cannot resolve host \"" + host + "\"");
        }
        for (InetAddress a : addresses) {
            if (!isPublic(a)) {
                throw new TransformerException("Access to \"" + href + "\" is not allowed: only public internet addresses can be loaded");
            }
        }
    }

    static boolean isPublic(InetAddress a) {
        if (a.isAnyLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress()
                || a.isSiteLocalAddress() || a.isMulticastAddress()) {
            return false;
        }
        byte[] b = a.getAddress();
        if (b.length == 4) {
            int b0 = b[0] & 0xff, b1 = b[1] & 0xff;
            if (b0 == 0) return false;                               // 0.0.0.0/8
            if (b0 == 100 && b1 >= 64 && b1 <= 127) return false;    // 100.64.0.0/10 (CGNAT)
            if (b0 == 198 && (b1 == 18 || b1 == 19)) return false;   // 198.18.0.0/15
            if (b0 >= 240) return false;                             // reserved, broadcast
        } else if (a instanceof Inet6Address) {
            int b0 = b[0] & 0xff;
            if ((b0 & 0xfe) == 0xfc) return false;                   // fc00::/7 unique local
            // IPv4-mapped (::ffff:a.b.c.d): judge the embedded IPv4 address
            boolean mapped = true;
            for (int i = 0; i < 10; i++) if (b[i] != 0) { mapped = false; break; }
            if (mapped && (b[10] & 0xff) == 0xff && (b[11] & 0xff) == 0xff) {
                try {
                    return isPublic(InetAddress.getByAddress(new byte[]{b[12], b[13], b[14], b[15]}));
                } catch (Exception e) {
                    return false;
                }
            }
        }
        return true;
    }

    /** Wraps a resolver (or the JDK default when null) so only http(s) gets through. */
    static URIResolver guard(URIResolver delegate) {
        return (href, base) -> {
            check(href, base);
            return delegate != null ? delegate.resolve(href, base) : null;
        };
    }
}
