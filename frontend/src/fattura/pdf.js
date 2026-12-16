// Data model -> pdfmake document definition (vector text, real tables), and
// the lazy loader that turns it into a PDF file. pdfmake and its fonts are
// only fetched when someone asks for the PDF.

import {
  MODALITA_PAGAMENTO,
  CONDIZIONI_PAGAMENTO,
  REGIME_FISCALE,
  TIPO_RITENUTA,
  ESIGIBILITA_IVA,
  FORMATO,
  label,
  withLabel,
} from "./labels.js";
import { money, price, quantity, percent, date, vat, naturaLabel, address, idIva, safeFilePart } from "./format.js";
import { partyName } from "./parse.js";
import { documentTitle, groupIban } from "./render.js";

export const TOOL_URL = "https://xsltplayground.com/visualizza-fattura-elettronica/";
export const BRAND_LINE = "Generata con XSLT Playground · xsltplayground.com/visualizza-fattura-elettronica";
const BRAND_LINK = `${TOOL_URL}?utm_source=pdf&utm_medium=fattura&utm_campaign=fattura`;

// The logo, inlined so the PDF does not depend on a fetch. Same drawing as
// /logo.svg, without the translucent strokes pdfkit cannot paint.
export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">
<defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#07162f"/><stop offset="0.5" stop-color="#0c3264"/><stop offset="1" stop-color="#1480ff"/></linearGradient>
<linearGradient id="f" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe07d"/><stop offset="1" stop-color="#52f2c5"/></linearGradient></defs>
<rect width="48" height="48" rx="10" fill="url(#b)"/>
<g stroke="#8edfff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M15 10 L8.5 18 L15 26"/><path d="M15 22 L8.5 30 L15 38"/><path d="M33 10 L39.5 18 L33 26"/><path d="M33 22 L39.5 30 L33 38"/></g>
<path d="M18 15 L27 15 L35 24 L27 33 L18 33 L23 27 L17 27 L13 24 L17 21 L23 21 Z" fill="url(#f)"/>
<path d="M23 18 V30" stroke="#fff3d4" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

const C = { ink: "#0f172a", muted: "#64748b", line: "#cbd5e1", head: "#f1f5f9", brand: "#21426c", accent: "#1e5fa8" };

// "Fattura_2026-0142_Termoclima_Esempio_S_r_l.pdf"
export function pdfFileName(model) {
  const b = model.bodies[0];
  const tipo = safeFilePart(documentTitle(b.generali).split(" ")[0]) || "Fattura";
  const numero = safeFilePart(b.generali.numero.replace(/\//g, "-"), 30) || "senza-numero";
  const cedente = safeFilePart(partyName(model.cedente), 40);
  return `${[tipo, numero, cedente].filter(Boolean).join("_")}.pdf`;
}

const small = (text, extra = {}) => ({ text, fontSize: 7.5, color: C.muted, ...extra });
const kvRows = (rows) =>
  rows
    .filter(([, v]) => v)
    .map(([k, v]) => ({ text: [{ text: `${k}: `, color: C.muted }, { text: String(v) }], fontSize: 8.5, margin: [0, 1, 0, 0] }));

function partyColumn(title, p, showRegime) {
  if (!p) return { text: "" };
  return {
    stack: [
      { text: title.toUpperCase(), fontSize: 7, bold: true, color: C.accent, characterSpacing: 0.5, margin: [0, 0, 0, 3] },
      { text: partyName(p) || "—", bold: true, fontSize: 10.5 },
      ...address(p.sede).map((l) => ({ text: l, fontSize: 8.5 })),
      ...kvRows([
        ["Partita IVA", idIva(p.partitaIva)],
        ["Codice fiscale", p.codiceFiscale],
        ["Regime fiscale", showRegime ? withLabel(REGIME_FISCALE, p.regimeFiscale) : ""],
        ["REA", p.rea && (p.rea.ufficio || p.rea.numero) ? `${p.rea.ufficio} ${p.rea.numero}`.trim() : ""],
        ["Email", p.contatti?.email],
        ["Rappresentante fiscale", p.rappresentanteFiscale ? partyName(p.rappresentanteFiscale) : ""],
      ]),
    ],
  };
}

const boxLayout = {
  hLineWidth: () => 0.6,
  vLineWidth: () => 0.6,
  hLineColor: () => C.line,
  vLineColor: () => C.line,
  paddingLeft: () => 8,
  paddingRight: () => 8,
  paddingTop: () => 6,
  paddingBottom: () => 6,
};

const gridLayout = {
  hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.4),
  vLineWidth: () => 0,
  hLineColor: () => C.line,
  fillColor: (row) => (row === 0 ? C.head : null),
  paddingLeft: () => 4,
  paddingRight: () => 4,
  paddingTop: () => 3,
  paddingBottom: () => 3,
};

const th = (text, alignment = "left") => ({ text, bold: true, fontSize: 7.5, color: C.brand, alignment });
const td = (text, alignment = "left", extra = {}) => ({ text: text || "", fontSize: 8.5, alignment, ...extra });

function linesTable(model, b) {
  const d = b.generali.divisa;
  if (!b.linee.length) return null;
  if (model.semplificata) {
    return {
      table: {
        headerRows: 1,
        widths: ["*", 50, 60, 80],
        body: [
          [th("Descrizione"), th("IVA", "right"), th("Imposta", "right"), th("Importo (IVA incl.)", "right")],
          ...b.linee.map((l) => [td(l.descrizione), td(vat(l.aliquotaIVA, l.natura), "right"), td(money(l.imposta, d), "right"), td(money(l.prezzoTotale, d), "right", { bold: true })]),
        ],
      },
      layout: gridLayout,
    };
  }
  return {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: [16, "*", 40, 28, 54, 36, 58, 30],
      body: [
        [th("N."), th("Descrizione"), th("Quantità", "right"), th("U.M."), th("Prezzo unit.", "right"), th("Sconto", "right"), th("Importo", "right"), th("IVA", "right")],
        ...b.linee.map((l) => {
          const notes = [];
          if (l.codici.length) notes.push(l.codici.map((c) => `${c.tipo ? c.tipo + ": " : ""}${c.valore}`).join(" · "));
          if (l.dataInizio || l.dataFine) notes.push(`Periodo: ${date(l.dataInizio)} – ${date(l.dataFine)}`);
          for (const a of l.altriDati) notes.push([a.tipo, a.testo, a.numero, date(a.data)].filter(Boolean).join(": "));
          const sconto = l.sconti.map((s) => `${s.tipo === "MG" ? "+" : "−"}${s.percentuale ? percent(s.percentuale) : money(s.importo, d)}`).join(" ");
          return [
            td(l.numero),
            { stack: [td(l.descrizione), ...notes.map((n) => small(n))] },
            td(l.quantita ? quantity(l.quantita) : "", "right"),
            td(l.unita),
            td(l.prezzoUnitario ? price(l.prezzoUnitario) : "", "right"),
            td(sconto, "right"),
            td(l.prezzoTotale ? price(l.prezzoTotale) : "", "right", { bold: true }),
            td(vat(l.aliquotaIVA, l.natura), "right"),
          ];
        }),
      ],
    },
    layout: gridLayout,
  };
}

function summaryTable(b) {
  if (!b.riepilogo.length) return null;
  const d = b.generali.divisa;
  return {
    table: {
      headerRows: 1,
      widths: [120, 70, 60, 60, "*"],
      body: [
        [th("Aliquota / natura"), th("Imponibile", "right"), th("Imposta", "right"), th("Esigibilità"), th("Riferimento normativo")],
        ...b.riepilogo.map((r) => [
          { stack: [td(vat(r.aliquotaIVA, r.natura)), ...(r.natura ? [small(naturaLabel(r.natura))] : [])] },
          td(money(r.imponibile, d), "right"),
          td(money(r.imposta, d), "right"),
          td(label(ESIGIBILITA_IVA, r.esigibilita) || r.esigibilita),
          td(r.riferimentoNormativo),
        ]),
      ],
    },
    layout: gridLayout,
  };
}

function totalsTable(b) {
  const g = b.generali;
  const d = g.divisa;
  const rows = [];
  for (const c of g.cassa) rows.push([`Cassa previdenziale ${c.tipo}${c.aliquota ? ` (${percent(c.aliquota)})` : ""}`, money(c.importo, d)]);
  for (const s of g.scontiMaggiorazioni) rows.push([s.tipo === "MG" ? "Maggiorazione" : "Sconto", s.percentuale ? percent(s.percentuale) : money(s.importo, d)]);
  for (const r of g.ritenute) rows.push([`${label(TIPO_RITENUTA, r.tipo) || "Ritenuta"}${r.aliquota ? ` (${percent(r.aliquota)})` : ""}`, money(r.importo, d)]);
  if (g.bollo) rows.push(["Imposta di bollo", g.bollo.importo ? money(g.bollo.importo, d) : "Assolta in modo virtuale"]);
  if (g.arrotondamento) rows.push(["Arrotondamento", money(g.arrotondamento, d)]);
  const body = rows.map(([k, v]) => [td(k), td(v, "right")]);
  if (b.totale) body.push([td(b.totaleCalcolato ? "Totale (calcolato)" : "Totale documento", "left", { bold: true, fontSize: 10 }), td(money(b.totale, d), "right", { bold: true, fontSize: 10 })]);
  if (b.daPagare && b.daPagare !== Number(b.totale || 0).toFixed(2)) body.push([td("Importo da pagare", "left", { bold: true }), td(money(b.daPagare, d), "right", { bold: true })]);
  if (!body.length) return null;
  return {
    columns: [
      { width: "*", text: "" },
      {
        width: 230,
        table: { widths: ["*", 90], body },
        layout: { hLineWidth: (i, node) => (i === node.table.body.length - 1 && b.totale ? 0.8 : 0), vLineWidth: () => 0, hLineColor: () => C.brand, paddingTop: () => 3, paddingBottom: () => 3 },
      },
    ],
    margin: [0, 6, 0, 0],
  };
}

const heading = (text) => ({ text, bold: true, fontSize: 9, color: C.brand, margin: [0, 10, 0, 3] });

function bodyContent(model, b, bi, n) {
  const g = b.generali;
  const d = g.divisa;
  const out = [];
  if (n > 1) out.push({ text: `Documento ${bi + 1} di ${n}`, fontSize: 8, color: C.muted, margin: [0, bi ? 10 : 0, 0, 2], pageBreak: bi ? "before" : undefined });
  out.push({
    columns: [
      {
        width: "*",
        stack: [
          { text: documentTitle(g), fontSize: 18, bold: true, color: C.ink },
          { text: `${g.numero ? `N. ${g.numero}` : "Numero non indicato"}${g.data ? ` del ${date(g.data)}` : ""}`, fontSize: 11, margin: [0, 2, 0, 0] },
          small([g.tipoDocumento, g.divisa && g.divisa !== "EUR" ? `Divisa ${g.divisa}` : ""].filter(Boolean).join(" · ")),
        ],
      },
      b.totale
        ? {
            width: 150,
            table: { widths: ["*"], body: [[{ stack: [small(b.totaleCalcolato ? "Totale (calcolato)" : "Totale documento"), { text: money(b.totale, d), fontSize: 15, bold: true, color: C.brand }], alignment: "right" }]] },
            layout: boxLayout,
          }
        : { width: 0, text: "" },
    ],
    margin: [0, 10, 0, 6],
  });
  if (g.causale.length) out.push(heading("Causale"), ...g.causale.map((c) => ({ text: c, fontSize: 8.5 })));
  const refs = g.documentiCorrelati.map((c) => [c.tipo, [c.idDocumento ? `n. ${c.idDocumento}` : "", c.data ? `del ${date(c.data)}` : "", c.cig ? `CIG ${c.cig}` : "", c.cup ? `CUP ${c.cup}` : ""].filter(Boolean).join(" ")]);
  for (const x of g.ddt) refs.push(["DDT", `n. ${x.numero}${x.data ? ` del ${date(x.data)}` : ""}`]);
  if (g.fatturaRettificata) refs.push(["Fattura rettificata", `n. ${g.fatturaRettificata.numero} del ${date(g.fatturaRettificata.data)}`]);
  if (refs.length) out.push(heading("Riferimenti"), ...kvRows(refs));
  const lines = linesTable(model, b);
  if (lines) out.push(heading(model.semplificata ? "Beni e servizi" : "Dettaglio"), lines);
  const summary = summaryTable(b);
  if (summary) out.push(heading("Riepilogo IVA"), summary);
  const totals = totalsTable(b);
  if (totals) out.push(totals);
  if (b.pagamenti.length) {
    out.push(heading("Pagamento"));
    for (const p of b.pagamenti) {
      if (p.condizioni) out.push({ text: label(CONDIZIONI_PAGAMENTO, p.condizioni) || p.condizioni, fontSize: 8.5, bold: true });
      for (const x of p.dettagli) {
        out.push({
          stack: kvRows([
            ["Modalità", withLabel(MODALITA_PAGAMENTO, x.modalita)],
            ["Importo", money(x.importo, d)],
            ["Scadenza", date(x.dataScadenza)],
            ["Beneficiario", x.beneficiario],
            ["IBAN", groupIban(x.iban)],
            ["Istituto", x.istituto],
            ["BIC", x.bic],
            ["Codice pagamento", x.codicePagamento],
          ]),
          margin: [0, 0, 0, 4],
        });
      }
    }
  }
  if (b.allegati.length) {
    out.push(heading("Allegati presenti nel file"), ...b.allegati.map((a) => ({ text: `• ${a.nome || "allegato"}${a.descrizione ? ` – ${a.descrizione}` : ""}`, fontSize: 8.5 })));
  }
  return out;
}

export function buildPdfDefinition(model) {
  const first = model.bodies[0].generali;
  const t = model.trasmissione;
  const n = model.bodies.length;
  return {
    pageSize: "A4",
    pageMargins: [36, 36, 36, 54],
    info: {
      title: `${documentTitle(first)} ${first.numero} – ${partyName(model.cedente)}`,
      creator: "XSLT Playground – xsltplayground.com/visualizza-fattura-elettronica",
      producer: "XSLT Playground",
    },
    defaultStyle: { font: "Roboto", fontSize: 9, color: C.ink, lineHeight: 1.15 },
    footer: (page, pages) => ({
      margin: [36, 18, 36, 0],
      columns: [
        { svg: LOGO_SVG, width: 11, height: 11 },
        { width: "*", text: BRAND_LINE, link: BRAND_LINK, fontSize: 7.5, color: C.accent, margin: [5, 1.5, 0, 0] },
        { width: 80, text: `Pagina ${page} di ${pages}`, fontSize: 7.5, color: C.muted, alignment: "right", margin: [0, 1.5, 0, 0] },
      ],
    }),
    content: [
      {
        table: { widths: ["*", "*"], body: [[partyColumn("Cedente / prestatore", model.cedente, true), partyColumn("Cessionario / committente", model.cessionario, false)]] },
        layout: boxLayout,
      },
      ...model.bodies.flatMap((b, bi) => bodyContent(model, b, bi, n)),
      heading("Dati di trasmissione"),
      ...kvRows([
        ["Formato", label(FORMATO, model.formato) || model.formato],
        ["Codice destinatario", t.codiceDestinatario],
        ["PEC destinatario", t.pecDestinatario],
        ["Progressivo invio", t.progressivo],
      ]),
      {
        text: "Copia di cortesia senza valore fiscale. Il documento valido è il file XML trasmesso tramite il Sistema di Interscambio.",
        fontSize: 7,
        color: C.muted,
        italics: true,
        margin: [0, 14, 0, 0],
      },
    ],
  };
}

let pdfMakePromise = null;
function loadPdfMake() {
  if (!pdfMakePromise) {
    pdfMakePromise = Promise.all([import("pdfmake/build/pdfmake"), import("pdfmake/build/vfs_fonts")]).then(([pm, fonts]) => {
      const pdfMake = pm.default || pm;
      const vfs = fonts.default || fonts;
      pdfMake.addVirtualFileSystem(vfs);
      return pdfMake;
    });
    pdfMakePromise.catch(() => {
      pdfMakePromise = null;
    });
  }
  return pdfMakePromise;
}

// model -> Blob (application/pdf)
export async function makePdf(model) {
  const pdfMake = await loadPdfMake();
  return pdfMake.createPdf(buildPdfDefinition(model)).getBlob();
}
