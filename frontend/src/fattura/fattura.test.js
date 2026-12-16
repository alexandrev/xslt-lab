import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { readInvoiceBytes, decodeXml, FatturaError } from "./input.js";
import { extractSignedContent } from "./p7m.js";
import { parseFattura, partyName } from "./parse.js";
import { renderInvoice } from "./render.js";
import { buildPdfDefinition, pdfFileName, BRAND_LINE } from "./pdf.js";
import { TIPO_DOCUMENTO, MODALITA_PAGAMENTO, NATURA, REGIME_FISCALE, CONDIZIONI_PAGAMENTO, label, withLabel } from "./labels.js";
import { money, quantity, price, date, vat, safeFilePart } from "./format.js";
import { SAMPLE_XML } from "./sample.js";

const fixture = (name) => new Uint8Array(readFileSync(join(__dirname, "__fixtures__", name)));
const utf8 = (s) => new TextEncoder().encode(s);
const latin1 = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const nbsp = (s) => s.replace(/ | /g, " ");
const open = (bytes) => parseFattura(readInvoiceBytes(bytes).xml);
const errorOf = (fn) => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("no error thrown");
};

// FPA12 to a public body, default namespace prefix "ns2", ISO-8859-1, with
// CIG/CUP, a withholding, a pension fund, split payment and no total.
const FPA12_LATIN1 = `<?xml version="1.0" encoding="ISO-8859-1"?>
<ns2:FatturaElettronica xmlns:ns2="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2" versione="FPA12">
<FatturaElettronicaHeader>
  <DatiTrasmissione><IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>99999999999</IdCodice></IdTrasmittente><ProgressivoInvio>00007</ProgressivoInvio><FormatoTrasmissione>FPA12</FormatoTrasmissione><CodiceDestinatario>UFABCD</CodiceDestinatario></DatiTrasmissione>
  <CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>99999999999</IdCodice></IdFiscaleIVA><CodiceFiscale>VRDGPP70A01H501Z</CodiceFiscale><Anagrafica><Nome>Giuseppe</Nome><Cognome>Verdi</Cognome><Titolo>Ing.</Titolo></Anagrafica><AlboProfessionale>Ingegneri</AlboProfessionale><ProvinciaAlbo>RM</ProvinciaAlbo><NumeroIscrizioneAlbo>A123</NumeroIscrizioneAlbo><RegimeFiscale>RF01</RegimeFiscale></DatiAnagrafici>
    <Sede><Indirizzo>Piazza della Libertà</Indirizzo><CAP>00100</CAP><Comune>Roma</Comune><Provincia>RM</Provincia><Nazione>IT</Nazione></Sede></CedentePrestatore>
  <CessionarioCommittente><DatiAnagrafici><CodiceFiscale>80000000000</CodiceFiscale><Anagrafica><Denominazione>Comune di Città Immaginaria</Denominazione></Anagrafica></DatiAnagrafici>
    <Sede><Indirizzo>Via del Municipio 1</Indirizzo><CAP>00010</CAP><Comune>Città Immaginaria</Comune><Nazione>IT</Nazione></Sede></CessionarioCommittente>
</FatturaElettronicaHeader>
<FatturaElettronicaBody>
  <DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD06</TipoDocumento><Divisa>EUR</Divisa><Data>2026-10-15</Data><Numero>12/PA</Numero>
    <DatiRitenuta><TipoRitenuta>RT01</TipoRitenuta><ImportoRitenuta>208.00</ImportoRitenuta><AliquotaRitenuta>20.00</AliquotaRitenuta><CausalePagamento>A</CausalePagamento></DatiRitenuta>
    <DatiCassaPrevidenziale><TipoCassa>TC04</TipoCassa><AlCassa>4.00</AlCassa><ImportoContributoCassa>40.00</ImportoContributoCassa><ImponibileCassa>1000.00</ImponibileCassa><AliquotaIVA>22.00</AliquotaIVA></DatiCassaPrevidenziale>
    <Causale>Progettazione è conclusa</Causale></DatiGeneraliDocumento>
    <DatiContratto><IdDocumento>Rep. 55</IdDocumento><CodiceCUP>J11B00000000000</CodiceCUP><CodiceCIG>Z0000000AA</CodiceCIG></DatiContratto></DatiGenerali>
  <DatiBeniServizi>
    <DettaglioLinee><NumeroLinea>1</NumeroLinea><Descrizione>Progettazione impianto</Descrizione><PrezzoUnitario>1000.00</PrezzoUnitario><PrezzoTotale>1000.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA><Ritenuta>SI</Ritenuta></DettaglioLinee>
    <DatiRiepilogo><AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>1040.00</ImponibileImporto><Imposta>228.80</Imposta><EsigibilitaIVA>S</EsigibilitaIVA></DatiRiepilogo>
  </DatiBeniServizi>
  <DatiPagamento><CondizioniPagamento>TP02</CondizioniPagamento><DettaglioPagamento><ModalitaPagamento>MP05</ModalitaPagamento><ImportoPagamento>832.00</ImportoPagamento><IBAN>IT60 X054 2811 1010 0000 0123 456</IBAN></DettaglioPagamento></DatiPagamento>
</FatturaElettronicaBody>
</ns2:FatturaElettronica>`;

// FSM10, no prefix: the root carries the namespace as default.
const FSM10 = `<?xml version="1.0" encoding="UTF-8"?>
<FatturaElettronicaSemplificata xmlns="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.0" versione="FSM10">
<FatturaElettronicaHeader>
  <DatiTrasmissione><IdTrasmittente><IdPaese>IT</IdPaese><IdCodice>11111111111</IdCodice></IdTrasmittente><ProgressivoInvio>1</ProgressivoInvio><FormatoTrasmissione>FSM10</FormatoTrasmissione><CodiceDestinatario>0000000</CodiceDestinatario></DatiTrasmissione>
  <CedentePrestatore><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>11111111111</IdCodice></IdFiscaleIVA><Denominazione>Bar Centrale di Prova</Denominazione><Sede><Indirizzo>Corso Italia 3</Indirizzo><CAP>20100</CAP><Comune>Milano</Comune><Provincia>MI</Provincia><Nazione>IT</Nazione></Sede><RegimeFiscale>RF19</RegimeFiscale></CedentePrestatore>
  <CessionarioCommittente><IdentificativiFiscali><CodiceFiscale>RSSMRA80A01F205X</CodiceFiscale></IdentificativiFiscali><AltriDatiIdentificativi><Nome>Mario</Nome><Cognome>Rossi</Cognome><Sede><Indirizzo>Via Verdi 2</Indirizzo><CAP>20100</CAP><Comune>Milano</Comune><Nazione>IT</Nazione></Sede></AltriDatiIdentificativi></CessionarioCommittente>
</FatturaElettronicaHeader>
<FatturaElettronicaBody>
  <DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD07</TipoDocumento><Divisa>EUR</Divisa><Data>2026-11-30</Data><Numero>S-9</Numero></DatiGeneraliDocumento></DatiGenerali>
  <DatiBeniServizi><Descrizione>Catering riunione</Descrizione><Importo>122.00</Importo><DatiIVA><Imposta>22.00</Imposta></DatiIVA></DatiBeniServizi>
  <DatiBeniServizi><Descrizione>Coperti</Descrizione><Importo>11.00</Importo><DatiIVA><Aliquota>10.00</Aliquota></DatiIVA></DatiBeniServizi>
</FatturaElettronicaBody>
</FatturaElettronicaSemplificata>`;

const body = (numero, totale) => `<FatturaElettronicaBody><DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD24</TipoDocumento><Divisa>EUR</Divisa><Data>2026-12-0${numero}</Data><Numero>${numero}</Numero><ImportoTotaleDocumento>${totale}</ImportoTotaleDocumento></DatiGeneraliDocumento></DatiGenerali><DatiBeniServizi><DettaglioLinee><NumeroLinea>1</NumeroLinea><Descrizione>Riga ${numero}</Descrizione><PrezzoTotale>${totale}</PrezzoTotale><AliquotaIVA>0.00</AliquotaIVA><Natura>N2.2</Natura></DettaglioLinee></DatiBeniServizi></FatturaElettronicaBody>`;
const LOTTO = `<FatturaElettronica versione="FPR12"><FatturaElettronicaHeader><CedentePrestatore><DatiAnagrafici><Anagrafica><Denominazione>Lotti S.p.A.</Denominazione></Anagrafica></DatiAnagrafici></CedentePrestatore></FatturaElettronicaHeader>${body(1, "10.00")}${body(2, "20.00")}${body(3, "30.00")}</FatturaElettronica>`;

describe("labels", () => {
  it("names the document types, including the 2021+ TD codes", () => {
    expect(label(TIPO_DOCUMENTO, "TD01")).toBe("Fattura");
    expect(label(TIPO_DOCUMENTO, "TD04")).toBe("Nota di credito");
    expect(label(TIPO_DOCUMENTO, "TD24")).toMatch(/^Fattura differita/);
    expect(label(TIPO_DOCUMENTO, "TD07")).toBe("Fattura semplificata");
  });
  it("names payment methods, conditions, natura and regimes", () => {
    expect(label(MODALITA_PAGAMENTO, "MP05")).toBe("Bonifico");
    expect(label(MODALITA_PAGAMENTO, "MP23")).toBe("PagoPA");
    expect(label(CONDIZIONI_PAGAMENTO, "TP01")).toBe("Pagamento a rate");
    expect(label(NATURA, "N2.2")).toBe("Non soggette – altri casi");
    expect(label(NATURA, "N6.3")).toMatch(/subappalto/);
    expect(label(REGIME_FISCALE, "RF19")).toBe("Regime forfettario");
  });
  it("keeps an unknown code readable", () => {
    expect(label(TIPO_DOCUMENTO, "TD99")).toBe("");
    expect(withLabel(TIPO_DOCUMENTO, "TD99")).toBe("TD99");
    expect(withLabel(MODALITA_PAGAMENTO, "MP08")).toBe("MP08 – Carta di pagamento");
    expect(withLabel(MODALITA_PAGAMENTO, "")).toBe("");
  });
});

describe("format", () => {
  it("formats Italian amounts, prices, quantities and dates", () => {
    expect(nbsp(money("1234.5"))).toBe("1.234,50 €");
    expect(nbsp(money("10", "USD"))).toMatch(/10,00/);
    expect(price("12.34567800")).toBe("12,345678");
    expect(price("12")).toBe("12,00");
    expect(quantity("2.00000000")).toBe("2");
    expect(quantity("2.5")).toBe("2,5");
    expect(date("2026-12-01")).toBe("01/12/2026");
    expect(date("2026-12-01T10:30:00")).toBe("01/12/2026 10:30");
    expect(vat("22.00", "")).toBe("22%");
    expect(vat("0.00", "N4")).toBe("N4");
    expect(money("abc")).toBe("abc");
  });
  it("makes safe file name parts", () => {
    expect(safeFilePart("Città & Co. S.r.l./../x")).toBe("Citta_Co_S_r_l_x");
    expect(safeFilePart("")).toBe("");
  });
});

describe("parseFattura: FPR12", () => {
  const m = parseFattura(SAMPLE_XML);
  const b = m.bodies[0];
  it("reads header, parties and transmission data", () => {
    expect(m.formato).toBe("FPR12");
    expect(partyName(m.cedente)).toBe("Termoclima Esempio S.r.l.");
    expect(m.cedente.partitaIva).toEqual({ paese: "IT", codice: "01234567890" });
    expect(m.cedente.regimeFiscale).toBe("RF01");
    expect(m.cedente.sede.comune).toBe("Bologna");
    expect(m.cedente.rea.numero).toBe("000000");
    expect(partyName(m.cessionario)).toBe("Laura Bianchi");
    expect(m.cessionario.codiceFiscale).toBe("BNCLRA80A41A944X");
    expect(m.trasmissione.pecDestinatario).toBe("laura.bianchi@pec.esempio.it");
    expect(m.trasmissione.codiceDestinatario).toBe("0000000");
  });
  it("reads the document, lines, VAT summary, payment and attachment", () => {
    expect(b.generali).toMatchObject({ tipoDocumento: "TD01", numero: "2026/0142", data: "2026-12-01", divisa: "EUR" });
    expect(b.generali.bollo).toEqual({ virtuale: "SI", importo: "2.00" });
    expect(b.generali.documentiCorrelati[0]).toMatchObject({ tipo: "Ordine d'acquisto", idDocumento: "77" });
    expect(b.linee).toHaveLength(5);
    expect(b.linee[1].sconti).toEqual([{ tipo: "SC", percentuale: "10.00", importo: "" }]);
    expect(b.linee[1].codici).toEqual([{ tipo: "INTERNO", valore: "FLT-F7" }]);
    expect(b.linee[3]).toMatchObject({ natura: "N4", aliquotaIVA: "0.00" });
    expect(b.riepilogo.map((r) => r.imponibile)).toEqual(["281.60", "250.00", "2.00"]);
    expect(b.totale).toBe("595.55");
    expect(b.totaleCalcolato).toBe(false);
    expect(b.daPagare).toBe("595.55");
    expect(b.pagamenti[0].dettagli[0]).toMatchObject({ modalita: "MP05", iban: "IT60X0542811101000000123456", dataScadenza: "2026-12-31" });
    expect(b.allegati).toHaveLength(1);
    expect(b.allegati[0]).toMatchObject({ nome: "Rapportino_intervento_esempio.pdf", formato: "PDF", size: 710 });
    expect(atob(b.allegati[0].base64).slice(0, 5)).toBe("%PDF-");
  });
});

describe("parseFattura: FPA12, ns2 prefix, ISO-8859-1", () => {
  const m = open(latin1(FPA12_LATIN1));
  const b = m.bodies[0];
  it("decodes the declared encoding", () => {
    expect(m.cedente.sede.indirizzo).toBe("Piazza della Libertà");
    expect(partyName(m.cessionario)).toBe("Comune di Città Immaginaria");
    expect(b.generali.causale).toEqual(["Progettazione è conclusa"]);
  });
  it("reads PA data, withholding, pension fund and split payment", () => {
    expect(m.formato).toBe("FPA12");
    expect(partyName(m.cedente)).toBe("Ing. Giuseppe Verdi");
    expect(m.cedente.albo).toMatchObject({ albo: "Ingegneri", numero: "A123" });
    expect(m.trasmissione.codiceDestinatario).toBe("UFABCD");
    expect(b.generali.documentiCorrelati[0]).toMatchObject({ tipo: "Contratto", cig: "Z0000000AA", cup: "J11B00000000000" });
    expect(b.generali.ritenute[0]).toMatchObject({ tipo: "RT01", importo: "208.00" });
    expect(b.generali.cassa[0]).toMatchObject({ tipo: "TC04", importo: "40.00" });
    expect(b.riepilogo[0].esigibilita).toBe("S");
    expect(b.pagamenti[0].dettagli[0].iban).toBe("IT60X0542811101000000123456");
  });
  it("calculates the total when ImportoTotaleDocumento is missing", () => {
    expect(b.totale).toBe("1268.80");
    expect(b.totaleCalcolato).toBe(true);
    expect(b.daPagare).toBe("832.00");
  });
});

describe("parseFattura: FSM10", () => {
  const m = parseFattura(FSM10);
  it("reads the simplified layout", () => {
    expect(m.formato).toBe("FSM10");
    expect(m.semplificata).toBe(true);
    expect(partyName(m.cedente)).toBe("Bar Centrale di Prova");
    expect(m.cedente.regimeFiscale).toBe("RF19");
    expect(m.cedente.partitaIva.codice).toBe("11111111111");
    expect(partyName(m.cessionario)).toBe("Mario Rossi");
    expect(m.cessionario.codiceFiscale).toBe("RSSMRA80A01F205X");
    expect(m.cessionario.sede.indirizzo).toBe("Via Verdi 2");
    const b = m.bodies[0];
    expect(b.linee.map((l) => [l.descrizione, l.prezzoTotale, l.imposta, l.aliquotaIVA])).toEqual([
      ["Catering riunione", "122.00", "22.00", ""],
      ["Coperti", "11.00", "", "10.00"],
    ]);
    expect(b.totale).toBe("133.00");
    expect(b.totaleCalcolato).toBe(true);
  });
});

describe("parseFattura: structure and errors", () => {
  it("matches by local name whatever the prefix", () => {
    for (const root of ["p:FatturaElettronica", "ns2:FatturaElettronica", "FatturaElettronica"]) {
      const prefix = root.includes(":") ? root.split(":")[0] : "";
      const ns = prefix ? `xmlns:${prefix}="urn:x"` : 'xmlns="urn:x"';
      const m = parseFattura(`<${root} ${ns} versione="FPR12"><FatturaElettronicaHeader/>${body(1, "5.00")}</${root}>`);
      expect(m.bodies[0].totale).toBe("5.00");
    }
  });
  it("renders each body of a multi-document file", () => {
    const m = parseFattura(LOTTO);
    expect(m.bodies.map((b) => b.generali.numero)).toEqual(["1", "2", "3"]);
    expect(m.bodies.map((b) => b.totale)).toEqual(["10.00", "20.00", "30.00"]);
    const el = renderInvoice(m);
    expect(el.querySelectorAll(".inv-body")).toHaveLength(3);
    expect(el.textContent).toContain("Documento 3 di 3");
  });
  it("tolerates missing parts", () => {
    const m = parseFattura('<FatturaElettronica versione="FPR12"><FatturaElettronicaBody/></FatturaElettronica>');
    expect(m.cedente.denominazione).toBe("");
    expect(m.bodies[0].linee).toEqual([]);
    expect(m.bodies[0].totale).toBe("");
    expect(m.bodies[0].generali.divisa).toBe("EUR");
    const el = renderInvoice(m);
    expect(el.textContent).toContain("Numero non indicato");
    const def = buildPdfDefinition(m);
    expect(def.content.length).toBeGreaterThan(0);
    expect(pdfFileName(m)).toBe("Documento_senza-numero.pdf");
  });
  it("infers the format when versione is missing", () => {
    expect(parseFattura(`<FatturaElettronica><FatturaElettronicaHeader><DatiTrasmissione><FormatoTrasmissione>FPA12</FormatoTrasmissione></DatiTrasmissione></FatturaElettronicaHeader>${body(1, "1.00")}</FatturaElettronica>`).formato).toBe("FPA12");
    expect(parseFattura(`<FatturaElettronica>${body(1, "1.00")}</FatturaElettronica>`).formato).toBe("FPR12");
  });
  it.each([
    ["<html><body>no</body></html>", "non-fattura"],
    ["<FatturaElettronica versione='FPR12'><a></FatturaElettronica>", "xml-non-valido"],
    [`<FatturaElettronica versione="FPR11">${body(1, "1")}</FatturaElettronica>`, "versione"],
    ['<FatturaElettronica versione="FPR12"/>', "senza-corpo"],
    ['<FileMetadati xmlns="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.0"/>', "metadati"],
    ["<RicevutaConsegna/>", "ricevuta-sdi"],
    ['<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>', "ubl"],
  ])("rejects %s as %s", (xml, kind) => {
    const e = errorOf(() => parseFattura(xml));
    expect(e).toBeInstanceOf(FatturaError);
    expect(e.kind).toBe(kind);
    expect(e.message).toMatch(/[a-z]/);
  });
  it("names the unsupported version in Italian", () => {
    const e = errorOf(() => parseFattura(`<FatturaElettronica versione="FPR11">${body(1, "1")}</FatturaElettronica>`));
    expect(e.message).toMatch(/Versione «FPR11» non supportata/);
  });
});

describe("reading bytes", () => {
  it("strips a UTF-8 BOM", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8(SAMPLE_XML)]);
    const { xml, p7m } = readInvoiceBytes(bytes);
    expect(xml.startsWith("<?xml")).toBe(true);
    expect(p7m).toBe(false);
  });
  it("reads windows-1252 bytes that claim to be UTF-8", () => {
    const xml = decodeXml(latin1('<?xml version="1.0" encoding="UTF-8"?><a>Società</a>'));
    expect(xml).toContain("Società");
  });
  it("reads UTF-16 with a BOM", () => {
    const s = '<?xml version="1.0" encoding="UTF-16"?><a>è</a>';
    const bytes = new Uint8Array(2 + s.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let i = 0; i < s.length; i++) bytes[2 + i * 2] = s.charCodeAt(i);
    expect(decodeXml(bytes)).toBe(s);
  });
  it("rejects an empty file and a file that is neither XML nor p7m", () => {
    expect(errorOf(() => readInvoiceBytes(new Uint8Array())).kind).toBe("vuoto");
    expect(errorOf(() => readInvoiceBytes(utf8("%PDF-1.4 not an invoice"))).kind).toBe("non-xml");
  });
});

describe("p7m", () => {
  it("extracts the XML from a DER CAdES envelope", () => {
    const { xml, p7m } = readInvoiceBytes(fixture("sample.xml.p7m"));
    expect(p7m).toBe(true);
    expect(xml).toBe(SAMPLE_XML);
    expect(parseFattura(xml).bodies[0].totale).toBe("595.55");
  });
  it("joins the chunks of a streamed (BER, constructed OCTET STRING) envelope", () => {
    const der = fixture("sample-stream.xml.p7m");
    expect(der[1]).toBe(0x80); // indefinite length, as openssl -stream writes it
    const content = extractSignedContent(der);
    expect(new TextDecoder().decode(content)).toBe(SAMPLE_XML);
  });
  it("reads the same envelope as base64 text and as PEM", () => {
    expect(readInvoiceBytes(fixture("sample.xml.p7m.b64"))).toEqual({ xml: SAMPLE_XML, p7m: true });
    expect(readInvoiceBytes(fixture("sample.xml.p7m.pem"))).toEqual({ xml: SAMPLE_XML, p7m: true });
  });
  it("reads an envelope inside an envelope", () => {
    // Re-wrap: a minimal SignedData around the DER p7m, as a second signature would.
    const inner = fixture("sample.xml.p7m");
    const len = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
    const tlv = (tag, bytes) => [tag, ...len(bytes.length), ...bytes];
    const oidSigned = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02];
    const oidData = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01];
    const encap = tlv(0x30, [...oidData, ...tlv(0xa0, tlv(0x04, [...inner]))]);
    const signed = tlv(0x30, [0x02, 0x01, 0x01, 0x31, 0x00, ...encap, 0x31, 0x00]);
    const outer = new Uint8Array(tlv(0x30, [...oidSigned, ...tlv(0xa0, signed)]));
    expect(readInvoiceBytes(outer).xml).toBe(SAMPLE_XML);
  });
  it("says so when the envelope is damaged", () => {
    const der = fixture("sample.xml.p7m");
    const e = errorOf(() => readInvoiceBytes(der.slice(0, 2000)));
    expect(e.kind).toBe("p7m-danneggiato");
    expect(e.message).toMatch(/\.p7m è danneggiato/);
  });
  it("says so when the p7m holds only the signature", () => {
    const e = errorOf(() => readInvoiceBytes(fixture("detached.p7m")));
    expect(e.kind).toBe("p7m-detached");
    expect(e.message).toMatch(/solo la firma/);
  });
  it("does not take other DER for a signature", () => {
    const e = errorOf(() => readInvoiceBytes(new Uint8Array([0x30, 0x82, 0x00, 0x03, 0x02, 0x01, 0x00])));
    expect(e.kind).toBe("p7m-danneggiato");
  });
});

describe("renderInvoice", () => {
  it("shows the totals, labels and payment", () => {
    const el = renderInvoice(parseFattura(SAMPLE_XML));
    const text = nbsp(el.textContent);
    expect(text).toContain("Fattura");
    expect(text).toContain("N. 2026/0142 del 01/12/2026");
    expect(text).toContain("595,55 €");
    expect(text).toContain("MP05 – Bonifico");
    expect(text).toContain("IT60 X054 2811 1010 0000 0123 456");
    expect(text).toContain("Esente art. 10 DPR 633/72");
    expect(text).toContain("RF01 – Ordinario");
    expect(el.querySelector("[data-testid=totale]").textContent.replace(/\s/g, " ")).toBe("595,55 €");
    expect(el.querySelectorAll("button[data-allegato]")).toHaveLength(1);
  });
  it("puts file content in as text, never as markup", () => {
    const evil = SAMPLE_XML.replace("Gas refrigerante R32", "&lt;img src=x onerror=alert(1)&gt;");
    const el = renderInvoice(parseFattura(evil));
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("PDF definition", () => {
  const m = parseFattura(SAMPLE_XML);
  it("names the file after number and supplier", () => {
    expect(pdfFileName(m)).toBe("Fattura_2026-0142_Termoclima_Esempio_S_r_l.pdf");
  });
  it("carries the invoice data and the brand footer on every page", () => {
    const def = buildPdfDefinition(m);
    const json = nbsp(JSON.stringify(def.content));
    expect(json).toContain("595,55 €");
    expect(json).toContain("Termoclima Esempio S.r.l.");
    expect(json).toContain("IT60 X054 2811 1010 0000 0123 456");
    const footer = def.footer(2, 3);
    expect(JSON.stringify(footer)).toContain(BRAND_LINE);
    expect(JSON.stringify(footer)).toContain("Pagina 2 di 3");
    expect(footer.columns[0].svg).toMatch(/^<svg/);
  });
});
