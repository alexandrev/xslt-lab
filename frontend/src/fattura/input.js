// From the bytes of a file to the text of the invoice XML: unwraps a .p7m
// (binary DER, or the same in base64 / PEM text), then decodes the text with
// its BOM or the encoding its XML declaration names.

import { extractSignedContent, looksLikeDer, P7mError } from "./p7m.js";

export class FatturaError extends Error {
  // kind is what analytics sees: never any content of the file.
  constructor(kind, message) {
    super(message);
    this.name = "FatturaError";
    this.kind = kind;
  }
}

const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;
const latin1 = (bytes, n) => {
  let s = "";
  const end = Math.min(bytes.length, n);
  for (let i = 0; i < end; i++) s += String.fromCharCode(bytes[i]);
  return s;
};

function base64ToBytes(text) {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, "");
  let bin;
  try {
    bin = atob(clean);
  } catch {
    return null;
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function startsWithXml(bytes) {
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  else if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return true;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x0a || bytes[i] === 0x0d || bytes[i] === 0x09)) i++;
  return bytes[i] === 0x3c; // "<"
}

// The XML bytes inside whatever the user dropped, and whether it was signed.
export function unwrap(bytes) {
  let data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!data.length) throw new FatturaError("vuoto", "Il file è vuoto.");
  let p7m = false;
  // A signed file can be signed again (more than one signature, one envelope
  // inside the other), and either envelope can be base64 text.
  for (let round = 0; round < 4; round++) {
    if (startsWithXml(data)) return { bytes: data, p7m };
    let der = null;
    if (looksLikeDer(data)) der = data;
    else {
      const head = latin1(data, 64).trimStart();
      const text = latin1(data, data.length);
      if (head.startsWith("-----BEGIN")) {
        const body = text.replace(/-----(BEGIN|END)[^-]*-----/g, "");
        der = base64ToBytes(body);
      } else if (BASE64_RE.test(text.slice(0, 4096)) && BASE64_RE.test(text)) {
        der = base64ToBytes(text);
      }
      if (der && !looksLikeDer(der)) der = null;
    }
    if (!der) {
      if (p7m) throw new FatturaError("p7m-danneggiato", "Il file .p7m non contiene un XML leggibile.");
      throw new FatturaError(
        "non-xml",
        "Il file non è un XML né un .p7m firmato. Controlla di aver scelto il file della fattura (.xml o .xml.p7m).",
      );
    }
    try {
      data = extractSignedContent(der);
    } catch (e) {
      if (e instanceof P7mError) {
        throw new FatturaError(e.reason === "detached" ? "p7m-detached" : "p7m-danneggiato", e.message);
      }
      throw e;
    }
    p7m = true;
  }
  throw new FatturaError("p7m-danneggiato", "Il file .p7m ha troppe buste di firma una dentro l'altra.");
}

// Text of the XML, honouring a BOM or the declared encoding. Files declared
// UTF-8 that are really windows-1252 (common with older software) are read
// as windows-1252 instead of showing replacement characters.
export function decodeXml(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  const decl = /^\s*<\?xml[^>]*?encoding\s*=\s*["']([A-Za-z0-9._:-]+)["']/.exec(latin1(bytes, 256));
  let label = decl ? decl[1].toLowerCase() : "utf-8";
  let decoder;
  try {
    decoder = new TextDecoder(label, { fatal: true });
  } catch {
    label = "utf-8";
    decoder = new TextDecoder("utf-8", { fatal: true });
  }
  try {
    return decoder.decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// bytes -> { xml, p7m }
export function readInvoiceBytes(bytes) {
  const { bytes: xmlBytes, p7m } = unwrap(bytes);
  return { xml: decodeXml(xmlBytes).replace(/^﻿/, ""), p7m };
}
