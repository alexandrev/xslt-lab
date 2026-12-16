// FatturaPA XML -> a plain data model that the HTML view and the PDF both
// draw from. Elements are matched by local name, so the root can carry any
// prefix (p:, ns2:, a default namespace or none). Every field is optional
// here: a missing element gives an empty string or an empty list, never an
// exception, and the view shows what there is.

import { FatturaError } from "./input.js";

export const SUPPORTED_FORMATS = ["FPR12", "FPA12", "FSM10"];

const SDI_MESSAGES = new Set([
  "RicevutaConsegna",
  "NotificaMancataConsegna",
  "NotificaScarto",
  "NotificaEsito",
  "NotificaEsitoCommittente",
  "NotificaDecorrenzaTermini",
  "AttestazioneTrasmissioneFattura",
  "ScartoEsitoCommittente",
  "MetadatiInvioFile",
]);

// --- DOM helpers (by local name, element children only) ---------------------

const kids = (el, name) => (el ? Array.from(el.children).filter((c) => c.localName === name) : []);
const kid = (el, name) => kids(el, name)[0] || null;
const at = (el, path) => (path ? path.split("/").reduce((e, n) => (e ? kid(e, n) : null), el) : el);
const all = (el, path) => {
  const parts = path.split("/");
  const last = parts.pop();
  return kids(at(el, parts.join("/")), last);
};
const txt = (el, path = "") => {
  const e = at(el, path);
  return e ? e.textContent.trim() : "";
};
const first = (el, ...paths) => {
  for (const p of paths) {
    const e = at(el, p);
    if (e) return e;
  }
  return null;
};

// --- pieces ------------------------------------------------------------------

function idFiscale(el) {
  if (!el) return null;
  const paese = txt(el, "IdPaese");
  const codice = txt(el, "IdCodice");
  return paese || codice ? { paese, codice } : null;
}

function indirizzo(el) {
  if (!el) return null;
  const a = {
    indirizzo: txt(el, "Indirizzo"),
    numeroCivico: txt(el, "NumeroCivico"),
    cap: txt(el, "CAP"),
    comune: txt(el, "Comune"),
    provincia: txt(el, "Provincia"),
    nazione: txt(el, "Nazione"),
  };
  return Object.values(a).some(Boolean) ? a : null;
}

function anagrafica(el) {
  return {
    denominazione: txt(el, "Denominazione"),
    nome: txt(el, "Nome"),
    cognome: txt(el, "Cognome"),
    titolo: txt(el, "Titolo"),
  };
}

// Cedente, cessionario, rappresentante fiscale, terzo intermediario: the same
// shape across FPR12/FPA12 (DatiAnagrafici/Anagrafica) and FSM10 (fields
// directly under the party, or under IdentificativiFiscali and
// AltriDatiIdentificativi).
function party(el) {
  if (!el) return null;
  const dati = kid(el, "DatiAnagrafici");
  const ids = kid(el, "IdentificativiFiscali");
  const altri = kid(el, "AltriDatiIdentificativi");
  const anag = first(el, "DatiAnagrafici/Anagrafica", "AltriDatiIdentificativi", "Anagrafica") || el;
  const a = anagrafica(anag);
  const rea = kid(el, "IscrizioneREA");
  const contatti = kid(el, "Contatti");
  const rapp = first(el, "RappresentanteFiscale", "AltriDatiIdentificativi/RappresentanteFiscale");
  const p = {
    ...a,
    partitaIva: idFiscale(first(el, "DatiAnagrafici/IdFiscaleIVA", "IdFiscaleIVA", "IdentificativiFiscali/IdFiscaleIVA")),
    codiceFiscale: txt(dati, "CodiceFiscale") || txt(el, "CodiceFiscale") || txt(ids, "CodiceFiscale"),
    regimeFiscale: txt(dati, "RegimeFiscale") || txt(el, "RegimeFiscale"),
    albo: dati
      ? {
          albo: txt(dati, "AlboProfessionale"),
          provincia: txt(dati, "ProvinciaAlbo"),
          numero: txt(dati, "NumeroIscrizioneAlbo"),
          data: txt(dati, "DataIscrizioneAlbo"),
        }
      : null,
    sede: indirizzo(kid(el, "Sede") || kid(altri, "Sede")),
    stabileOrganizzazione: indirizzo(kid(el, "StabileOrganizzazione") || kid(altri, "StabileOrganizzazione")),
    rea: rea
      ? {
          ufficio: txt(rea, "Ufficio"),
          numero: txt(rea, "NumeroREA"),
          capitaleSociale: txt(rea, "CapitaleSociale"),
          socioUnico: txt(rea, "SocioUnico"),
          statoLiquidazione: txt(rea, "StatoLiquidazione"),
        }
      : null,
    contatti: contatti
      ? { telefono: txt(contatti, "Telefono"), fax: txt(contatti, "Fax"), email: txt(contatti, "Email") }
      : null,
    riferimentoAmministrazione: txt(el, "RiferimentoAmministrazione"),
    rappresentanteFiscale: null,
  };
  if (p.albo && !Object.values(p.albo).some(Boolean)) p.albo = null;
  if (rapp && rapp !== el) {
    const r = party(rapp);
    if (r) {
      r.rappresentanteFiscale = null;
      p.rappresentanteFiscale = r;
    }
  }
  return p;
}

// Display name: Denominazione, or Titolo Nome Cognome.
export function partyName(p) {
  if (!p) return "";
  if (p.denominazione) return p.denominazione;
  return [p.titolo, p.nome, p.cognome].filter(Boolean).join(" ");
}

function documentoCorrelato(el, tipo) {
  return {
    tipo,
    riferimentoLinee: kids(el, "RiferimentoNumeroLinea").map((e) => txt(e)),
    idDocumento: txt(el, "IdDocumento"),
    data: txt(el, "Data"),
    numItem: txt(el, "NumItem"),
    codiceCommessa: txt(el, "CodiceCommessaConvenzione"),
    cup: txt(el, "CodiceCUP"),
    cig: txt(el, "CodiceCIG"),
  };
}

const CORRELATI = [
  ["DatiOrdineAcquisto", "Ordine d'acquisto"],
  ["DatiContratto", "Contratto"],
  ["DatiConvenzione", "Convenzione"],
  ["DatiRicezione", "Ricezione"],
  ["DatiFattureCollegate", "Fattura collegata"],
];

function scontiMaggiorazioni(el) {
  return kids(el, "ScontoMaggiorazione").map((s) => ({
    tipo: txt(s, "Tipo"),
    percentuale: txt(s, "Percentuale"),
    importo: txt(s, "Importo"),
  }));
}

function datiGenerali(dg) {
  const doc = kid(dg, "DatiGeneraliDocumento");
  const bollo = kid(doc, "DatiBollo");
  const g = {
    tipoDocumento: txt(doc, "TipoDocumento"),
    divisa: txt(doc, "Divisa") || "EUR",
    data: txt(doc, "Data"),
    numero: txt(doc, "Numero"),
    importoTotaleDocumento: txt(doc, "ImportoTotaleDocumento"),
    arrotondamento: txt(doc, "Arrotondamento"),
    art73: txt(doc, "Art73"),
    causale: kids(doc, "Causale").map((c) => txt(c)).filter(Boolean),
    ritenute: kids(doc, "DatiRitenuta").map((r) => ({
      tipo: txt(r, "TipoRitenuta"),
      importo: txt(r, "ImportoRitenuta"),
      aliquota: txt(r, "AliquotaRitenuta"),
      causalePagamento: txt(r, "CausalePagamento"),
    })),
    bollo: bollo
      ? { virtuale: txt(bollo, "BolloVirtuale"), importo: txt(bollo, "ImportoBollo") }
      : txt(doc, "BolloVirtuale")
        ? { virtuale: txt(doc, "BolloVirtuale"), importo: "" }
        : null,
    cassa: kids(doc, "DatiCassaPrevidenziale").map((c) => ({
      tipo: txt(c, "TipoCassa"),
      aliquota: txt(c, "AlCassa"),
      importo: txt(c, "ImportoContributoCassa"),
      imponibile: txt(c, "ImponibileCassa"),
      aliquotaIVA: txt(c, "AliquotaIVA"),
      ritenuta: txt(c, "Ritenuta"),
      natura: txt(c, "Natura"),
      riferimentoAmministrazione: txt(c, "RiferimentoAmministrazione"),
    })),
    scontiMaggiorazioni: scontiMaggiorazioni(doc),
    documentiCorrelati: [],
    ddt: kids(dg, "DatiDDT").map((d) => ({
      numero: txt(d, "NumeroDDT"),
      data: txt(d, "DataDDT"),
      riferimentoLinee: kids(d, "RiferimentoNumeroLinea").map((e) => txt(e)),
    })),
    trasporto: null,
    fatturaPrincipale: null,
    fatturaRettificata: null,
  };
  for (const [name, tipo] of CORRELATI) {
    for (const el of kids(dg, name)) g.documentiCorrelati.push(documentoCorrelato(el, tipo));
  }
  const tr = kid(dg, "DatiTrasporto");
  if (tr) {
    const vettore = party(kid(tr, "DatiAnagraficiVettore"));
    const t = {
      vettore: vettore ? partyName(vettore) : "",
      mezzo: txt(tr, "MezzoTrasporto"),
      causale: txt(tr, "CausaleTrasporto"),
      numeroColli: txt(tr, "NumeroColli"),
      descrizione: txt(tr, "Descrizione"),
      pesoLordo: txt(tr, "PesoLordo"),
      pesoNetto: txt(tr, "PesoNetto"),
      dataRitiro: txt(tr, "DataOraRitiro"),
      dataConsegna: txt(tr, "DataOraConsegna"),
      resa: txt(tr, "TipoResa"),
    };
    if (Object.values(t).some(Boolean)) g.trasporto = t;
  }
  const fp = kid(dg, "FatturaPrincipale");
  if (fp) g.fatturaPrincipale = { numero: txt(fp, "NumeroFatturaPrincipale"), data: txt(fp, "DataFatturaPrincipale") };
  const fr = kid(dg, "DatiFatturaRettificata");
  if (fr) {
    g.fatturaRettificata = {
      numero: txt(fr, "NumeroFR"),
      data: txt(fr, "DataFR"),
      elementi: txt(fr, "ElementiRettificati"),
    };
  }
  return g;
}

function linea(el) {
  return {
    numero: txt(el, "NumeroLinea"),
    tipoCessione: txt(el, "TipoCessionePrestazione"),
    codici: kids(el, "CodiceArticolo").map((c) => ({ tipo: txt(c, "CodiceTipo"), valore: txt(c, "CodiceValore") })),
    descrizione: txt(el, "Descrizione"),
    quantita: txt(el, "Quantita"),
    unita: txt(el, "UnitaMisura"),
    dataInizio: txt(el, "DataInizioPeriodo"),
    dataFine: txt(el, "DataFinePeriodo"),
    prezzoUnitario: txt(el, "PrezzoUnitario"),
    sconti: scontiMaggiorazioni(el),
    prezzoTotale: txt(el, "PrezzoTotale"),
    aliquotaIVA: txt(el, "AliquotaIVA"),
    natura: txt(el, "Natura"),
    ritenuta: txt(el, "Ritenuta"),
    riferimentoAmministrazione: txt(el, "RiferimentoAmministrazione"),
    altriDati: kids(el, "AltriDatiGestionali").map((a) => ({
      tipo: txt(a, "TipoDato"),
      testo: txt(a, "RiferimentoTesto"),
      numero: txt(a, "RiferimentoNumero"),
      data: txt(a, "RiferimentoData"),
    })),
  };
}

// FSM10: one DatiBeniServizi per line; Importo includes VAT.
function lineaSemplificata(el, i) {
  return {
    numero: String(i + 1),
    descrizione: txt(el, "Descrizione"),
    prezzoTotale: txt(el, "Importo"),
    aliquotaIVA: txt(el, "DatiIVA/Aliquota"),
    imposta: txt(el, "DatiIVA/Imposta"),
    natura: txt(el, "Natura"),
    riferimentoNormativo: txt(el, "RiferimentoNormativo"),
    codici: [],
    sconti: [],
    altriDati: [],
  };
}

function pagamenti(body) {
  return kids(body, "DatiPagamento").map((p) => ({
    condizioni: txt(p, "CondizioniPagamento"),
    dettagli: kids(p, "DettaglioPagamento").map((d) => ({
      beneficiario: txt(d, "Beneficiario"),
      modalita: txt(d, "ModalitaPagamento"),
      dataRiferimentoTermini: txt(d, "DataRiferimentoTerminiPagamento"),
      giorniTermini: txt(d, "GiorniTerminiPagamento"),
      dataScadenza: txt(d, "DataScadenzaPagamento"),
      importo: txt(d, "ImportoPagamento"),
      ufficioPostale: txt(d, "CodUfficioPostale"),
      quietanzante: [txt(d, "NomeQuietanzante"), txt(d, "CognomeQuietanzante")].filter(Boolean).join(" "),
      istituto: txt(d, "IstitutoFinanziario"),
      iban: txt(d, "IBAN").replace(/\s+/g, ""),
      abi: txt(d, "ABI"),
      cab: txt(d, "CAB"),
      bic: txt(d, "BIC"),
      scontoAnticipato: txt(d, "ScontoPagamentoAnticipato"),
      dataLimiteAnticipato: txt(d, "DataLimitePagamentoAnticipato"),
      penale: txt(d, "PenalitaPagamentiRitardati"),
      codicePagamento: txt(d, "CodicePagamento"),
    })),
  }));
}

function allegati(body) {
  return kids(body, "Allegati").map((a) => {
    const data = txt(a, "Attachment");
    const clean = data.replace(/\s+/g, "");
    const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
    return {
      nome: txt(a, "NomeAttachment"),
      formato: txt(a, "FormatoAttachment"),
      compressione: txt(a, "AlgoritmoCompressione"),
      descrizione: txt(a, "DescrizioneAttachment"),
      base64: clean,
      size: Math.max(0, Math.floor((clean.length * 3) / 4) - pad),
    };
  });
}

// Amounts are decimal strings; sums are done in cents to avoid float drift.
export const toCents = (s) => {
  const n = Number.parseFloat(String(s).replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const fromCents = (c) => (c / 100).toFixed(2);

function body(el, semplificata) {
  const generali = datiGenerali(kid(el, "DatiGenerali"));
  const beni = semplificata ? null : kid(el, "DatiBeniServizi");
  const linee = semplificata ? all(el, "DatiBeniServizi").map(lineaSemplificata) : kids(beni, "DettaglioLinee").map(linea);
  const riepilogo = kids(beni, "DatiRiepilogo").map((r) => ({
    aliquotaIVA: txt(r, "AliquotaIVA"),
    natura: txt(r, "Natura"),
    speseAccessorie: txt(r, "SpeseAccessorie"),
    arrotondamento: txt(r, "Arrotondamento"),
    imponibile: txt(r, "ImponibileImporto"),
    imposta: txt(r, "Imposta"),
    esigibilita: txt(r, "EsigibilitaIVA"),
    riferimentoNormativo: txt(r, "RiferimentoNormativo"),
  }));
  const b = {
    generali,
    linee,
    riepilogo,
    pagamenti: pagamenti(el),
    allegati: allegati(el),
    totale: generali.importoTotaleDocumento,
    totaleCalcolato: false,
    daPagare: "",
  };
  // ImportoTotaleDocumento is optional; without it the total is worked out
  // from the VAT summary (or, in a simplified invoice, the line amounts, which
  // include VAT) and labelled as calculated.
  if (!b.totale) {
    let cents = null;
    if (riepilogo.length) cents = riepilogo.reduce((n, r) => n + toCents(r.imponibile) + toCents(r.imposta), 0);
    else if (semplificata && linee.length) cents = linee.reduce((n, l) => n + toCents(l.prezzoTotale), 0);
    if (cents !== null) {
      b.totale = fromCents(cents);
      b.totaleCalcolato = true;
    }
  }
  const rate = b.pagamenti.flatMap((p) => p.dettagli).filter((d) => d.importo);
  if (rate.length) b.daPagare = fromCents(rate.reduce((n, d) => n + toCents(d.importo), 0));
  return b;
}

// XML text -> model. Throws FatturaError with an Italian message.
export function parseFattura(xml) {
  let doc;
  try {
    doc = new DOMParser().parseFromString(xml, "application/xml");
  } catch {
    doc = null;
  }
  if (!doc || !doc.documentElement || doc.getElementsByTagName("parsererror").length) {
    throw new FatturaError(
      "xml-non-valido",
      "Il file non è un XML valido: potrebbe essere danneggiato o troncato. Prova a scaricarlo di nuovo.",
    );
  }
  const root = doc.documentElement;
  const name = root.localName;
  if (name === "FileMetadati") {
    throw new FatturaError(
      "metadati",
      "Questo è il file dei metadati inviato dal Sistema di Interscambio (nome con «_MT_»), non la fattura. Apri l'altro file, quello senza «_MT_» nel nome.",
    );
  }
  if (SDI_MESSAGES.has(name)) {
    throw new FatturaError(
      "ricevuta-sdi",
      "Questa è una ricevuta o notifica del Sistema di Interscambio, non una fattura. Apri il file XML della fattura.",
    );
  }
  if (name === "Invoice" || name === "CreditNote") {
    throw new FatturaError(
      "ubl",
      "Questa sembra una fattura europea UBL (Peppol), non una fattura elettronica italiana FatturaPA.",
    );
  }
  if (name !== "FatturaElettronica" && name !== "FatturaElettronicaSemplificata") {
    throw new FatturaError(
      "non-fattura",
      "Il file è un XML, ma non una fattura elettronica FatturaPA (manca l'elemento FatturaElettronica).",
    );
  }
  const header = kid(root, "FatturaElettronicaHeader");
  const trasm = kid(header, "DatiTrasmissione");
  const declared = (root.getAttribute("versione") || "").trim().toUpperCase();
  const formatoTrasmissione = txt(trasm, "FormatoTrasmissione").toUpperCase();
  let formato = declared || formatoTrasmissione || (name === "FatturaElettronicaSemplificata" ? "FSM10" : "FPR12");
  if (!SUPPORTED_FORMATS.includes(formato)) {
    throw new FatturaError(
      "versione",
      `Versione «${formato.slice(0, 20)}» non supportata. Il visualizzatore legge le fatture FPR12 (tra privati), FPA12 (verso la PA) e FSM10 (semplificate).`,
    );
  }
  const semplificata = formato === "FSM10" || name === "FatturaElettronicaSemplificata";
  const bodies = kids(root, "FatturaElettronicaBody").map((b) => body(b, semplificata));
  if (!bodies.length) {
    throw new FatturaError("senza-corpo", "La fattura non contiene nessun documento (manca FatturaElettronicaBody).");
  }
  return {
    formato,
    semplificata,
    trasmissione: {
      idTrasmittente: idFiscale(kid(trasm, "IdTrasmittente")),
      progressivo: txt(trasm, "ProgressivoInvio"),
      formato: formatoTrasmissione,
      codiceDestinatario: txt(trasm, "CodiceDestinatario"),
      pecDestinatario: txt(trasm, "PECDestinatario"),
      contatti: kid(trasm, "ContattiTrasmittente")
        ? { telefono: txt(trasm, "ContattiTrasmittente/Telefono"), email: txt(trasm, "ContattiTrasmittente/Email") }
        : null,
    },
    cedente: party(kid(header, "CedentePrestatore")) || party(doc.createElement("x")),
    cessionario: party(kid(header, "CessionarioCommittente")) || party(doc.createElement("x")),
    rappresentanteFiscale: party(kid(header, "RappresentanteFiscale")),
    terzoIntermediario: party(kid(header, "TerzoIntermediarioOSoggettoEmittente")),
    soggettoEmittente: txt(header, "SoggettoEmittente"),
    bodies,
  };
}
