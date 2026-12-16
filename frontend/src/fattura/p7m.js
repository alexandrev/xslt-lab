// Extracts the signed document from a CAdES envelope (.p7m).
//
// A .p7m is a CMS ContentInfo in DER (or BER, when the signing software
// streams it): ContentInfo -> [0] SignedData -> encapContentInfo -> [0]
// eContent. eContent is an OCTET STRING, either primitive or constructed from
// chunks (each chunk an OCTET STRING again, possibly nested), so the walker
// follows the structure instead of searching the bytes for "<?xml": a chunk
// boundary can fall in the middle of the invoice.

export class P7mError extends Error {
  constructor(message, reason = "danneggiato") {
    super(message);
    this.name = "P7mError";
    this.reason = reason;
  }
}

const OID_SIGNED_DATA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02];
const MAX_DEPTH = 64;

const fail = (why) => {
  throw new P7mError(`Il file .p7m è danneggiato o incompleto (${why}).`);
};

// One TLV at `pos`. Constructed values are parsed into `children`, which is
// also how the end of an indefinite-length value (BER) is found.
function readNode(buf, pos, limit, depth = 0) {
  if (depth > MAX_DEPTH) fail("struttura troppo profonda");
  if (pos + 2 > limit) fail("fine inattesa del file");
  const start = pos;
  const first = buf[pos++];
  const cls = first >> 6;
  const constructed = (first & 0x20) !== 0;
  let number = first & 0x1f;
  if (number === 0x1f) {
    number = 0;
    let b;
    do {
      if (pos >= limit) fail("tag troncato");
      b = buf[pos++];
      number = number * 128 + (b & 0x7f);
    } while (b & 0x80);
  }
  if (pos >= limit) fail("lunghezza mancante");
  let len = buf[pos++];
  let indefinite = false;
  if (len === 0x80) {
    if (!constructed) fail("lunghezza indefinita su un valore primitivo");
    indefinite = true;
    len = -1;
  } else if (len & 0x80) {
    const n = len & 0x7f;
    if (n > 4 || pos + n > limit) fail("lunghezza non valida");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[pos++];
  }
  const contentStart = pos;
  const node = { cls, constructed, number, tag: first, start, contentStart, children: null };
  if (!indefinite) {
    const end = contentStart + len;
    if (end > limit) fail("il contenuto supera la fine del file");
    node.end = end;
    node.next = end;
    if (constructed) {
      node.children = [];
      let p = contentStart;
      while (p < end) {
        const child = readNode(buf, p, end, depth + 1);
        node.children.push(child);
        p = child.next;
      }
    }
    return node;
  }
  node.children = [];
  let p = contentStart;
  for (;;) {
    if (p + 2 > limit) fail("manca la fine di un valore a lunghezza indefinita");
    if (buf[p] === 0 && buf[p + 1] === 0) {
      node.end = p;
      node.next = p + 2;
      return node;
    }
    const child = readNode(buf, p, limit, depth + 1);
    node.children.push(child);
    p = child.next;
  }
}

const isUniversal = (node, number) => node && node.cls === 0 && node.number === number;
const isContext0 = (node) => node && node.cls === 2 && node.number === 0 && node.constructed;

// The bytes of an OCTET STRING, joining the chunks of a constructed one.
function octets(buf, node, out) {
  if (!isUniversal(node, 4)) fail("il contenuto firmato non è un OCTET STRING");
  if (!node.constructed) {
    out.push(buf.subarray(node.contentStart, node.end));
    return;
  }
  for (const c of node.children) octets(buf, c, out);
}

// True when the bytes start like a DER/BER SEQUENCE, which is how every
// ContentInfo starts.
export function looksLikeDer(bytes) {
  return bytes.length > 2 && bytes[0] === 0x30 && (bytes[1] & 0x80) !== 0;
}

// The encapsulated content of a CMS SignedData, as bytes.
export function extractSignedContent(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!looksLikeDer(buf)) fail("non inizia con una struttura ASN.1");
  const root = readNode(buf, 0, buf.length);
  if (!isUniversal(root, 16)) fail("la radice non è una SEQUENCE");
  const [oid, explicit] = root.children;
  if (!isUniversal(oid, 6)) fail("manca il tipo di contenuto");
  const oidBytes = buf.subarray(oid.contentStart, oid.end);
  const isSigned = oidBytes.length === OID_SIGNED_DATA.length && OID_SIGNED_DATA.every((b, i) => oidBytes[i] === b);
  if (!isSigned) fail("non è una busta di firma CAdES/PKCS#7");
  if (!isContext0(explicit) || !isUniversal(explicit.children[0], 16)) fail("manca SignedData");
  const signedData = explicit.children[0];
  // version INTEGER, digestAlgorithms SET, encapContentInfo SEQUENCE, ...
  const encap = signedData.children.find((c, i) => i >= 2 && isUniversal(c, 16));
  if (!encap || !isUniversal(encap.children[0], 6)) fail("manca encapContentInfo");
  const eContent = encap.children[1];
  if (!eContent) {
    throw new P7mError(
      "Il file .p7m contiene solo la firma, non la fattura (firma «detached»). Ti serve il file XML che è stato firmato.",
      "detached",
    );
  }
  if (!isContext0(eContent) || !eContent.children.length) fail("eContent non valido");
  const parts = [];
  octets(buf, eContent.children[0], parts);
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}
