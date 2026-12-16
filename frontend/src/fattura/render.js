// Data model -> DOM. Every value from the file goes in as text (textContent),
// never as markup, so an invoice cannot inject anything into the page.

import {
  TIPO_DOCUMENTO,
  MODALITA_PAGAMENTO,
  CONDIZIONI_PAGAMENTO,
  REGIME_FISCALE,
  TIPO_RITENUTA,
  TIPO_CASSA,
  ESIGIBILITA_IVA,
  TIPO_CESSIONE,
  SCONTO_MAGGIORAZIONE,
  SOGGETTO_EMITTENTE,
  FORMATO,
  label,
  withLabel,
} from "./labels.js";
import { money, price, quantity, percent, date, vat, naturaLabel, address, idIva, fileSize } from "./format.js";
import { partyName } from "./parse.js";

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false || c === "") continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// "IT60X0542811101000000123456" -> "IT60 X054 2811 1010 0000 0123 456"
export const groupIban = (iban) => (iban || "").replace(/(.{4})(?=.)/g, "$1 ");

// A table cell whose content sits in one box, so the stacked mobile layout
// (label on the left, value on the right) keeps a value and its note together.
const td = (attrs, ...children) => h("td", attrs, h("div", { class: "cell" }, ...children));

const kv = (rows) => {
  const shown = rows.filter(([, v]) => v);
  if (!shown.length) return null;
  return h("dl", { class: "kv" }, shown.map(([k, v]) => [h("dt", null, k), h("dd", null, v)]));
};

const section = (title, ...content) => {
  const body = content.flat(Infinity).filter(Boolean);
  if (!body.length) return null;
  return h("section", { class: "inv-section" }, h("h3", null, title), body);
};

export function documentTitle(generali) {
  return label(TIPO_DOCUMENTO, generali.tipoDocumento) || "Documento";
}

function partyBlock(title, p, { showRegime = false } = {}) {
  if (!p) return null;
  const name = partyName(p);
  const rea = p.rea && (p.rea.ufficio || p.rea.numero) ? `${p.rea.ufficio ? p.rea.ufficio + " " : ""}${p.rea.numero}` : "";
  const extra = [];
  if (p.rea?.capitaleSociale) extra.push(["Capitale sociale", money(p.rea.capitaleSociale)]);
  if (p.rea?.socioUnico) extra.push(["Soci", p.rea.socioUnico === "SU" ? "Socio unico" : "Più soci"]);
  if (p.rea?.statoLiquidazione) extra.push(["Liquidazione", p.rea.statoLiquidazione === "LS" ? "In liquidazione" : "Non in liquidazione"]);
  return h(
    "div",
    { class: "party" },
    h("h3", null, title),
    h("p", { class: "party-name" }, name || "—"),
    address(p.sede).map((l) => h("p", { class: "party-line" }, l)),
    kv([
      ["Partita IVA", idIva(p.partitaIva)],
      ["Codice fiscale", p.codiceFiscale],
      ["Regime fiscale", showRegime ? withLabel(REGIME_FISCALE, p.regimeFiscale) : ""],
      ["REA", rea],
      ...extra,
      ["Albo", p.albo ? [p.albo.albo, p.albo.provincia, p.albo.numero].filter(Boolean).join(" ") : ""],
      ["Stabile organizzazione", address(p.stabileOrganizzazione).join(", ")],
      ["Telefono", p.contatti?.telefono],
      ["Email", p.contatti?.email],
      ["Rif. amministrazione", p.riferimentoAmministrazione],
      [
        "Rappresentante fiscale",
        p.rappresentanteFiscale
          ? [partyName(p.rappresentanteFiscale), idIva(p.rappresentanteFiscale.partitaIva)].filter(Boolean).join(" · ")
          : "",
      ],
    ]),
  );
}

function scontiText(sconti) {
  return sconti
    .map((s) => {
      const what = s.percentuale ? percent(s.percentuale) : s.importo ? money(s.importo) : "";
      return `${s.tipo === "MG" ? "+" : "−"}${what}`;
    })
    .join(" ");
}

function lineeTable(b, semplificata) {
  const divisa = b.generali.divisa;
  if (!b.linee.length) return null;
  if (semplificata) {
    return h(
      "table",
      { class: "inv-table lines simple" },
      h("thead", null, h("tr", null, h("th", null, "Descrizione"), h("th", { class: "num" }, "IVA"), h("th", { class: "num" }, "Imposta"), h("th", { class: "num" }, "Importo (IVA incl.)"))),
      h(
        "tbody",
        null,
        b.linee.map((l) =>
          h(
            "tr",
            null,
            td({ "data-label": "Descrizione", class: "desc" }, l.descrizione, l.riferimentoNormativo ? h("small", null, l.riferimentoNormativo) : null),
            td({ "data-label": "IVA", class: "num", title: naturaLabel(l.natura) || null }, vat(l.aliquotaIVA, l.natura)),
            td({ "data-label": "Imposta", class: "num" }, money(l.imposta, divisa)),
            td({ "data-label": "Importo", class: "num strong" }, money(l.prezzoTotale, divisa)),
          ),
        ),
      ),
    );
  }
  return h(
    "table",
    { class: "inv-table lines" },
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", { class: "n" }, "N."),
        h("th", null, "Descrizione"),
        h("th", { class: "num" }, "Quantità"),
        h("th", null, "U.M."),
        h("th", { class: "num" }, "Prezzo unitario"),
        h("th", { class: "num" }, "Sconto"),
        h("th", { class: "num" }, "Importo"),
        h("th", { class: "num" }, "IVA"),
      ),
    ),
    h(
      "tbody",
      null,
      b.linee.map((l) => {
        const notes = [];
        if (l.codici.length) notes.push(l.codici.map((c) => `${c.tipo ? c.tipo + ": " : ""}${c.valore}`).join(" · "));
        if (l.tipoCessione) notes.push(withLabel(TIPO_CESSIONE, l.tipoCessione));
        if (l.dataInizio || l.dataFine) notes.push(`Periodo: ${date(l.dataInizio)} – ${date(l.dataFine)}`);
        if (l.ritenuta === "SI") notes.push("Soggetta a ritenuta");
        for (const a of l.altriDati) notes.push([a.tipo, a.testo, a.numero, date(a.data)].filter(Boolean).join(": "));
        return h(
          "tr",
          null,
          td({ class: "n", "data-label": "N." }, l.numero),
          td({ class: "desc", "data-label": "Descrizione" }, l.descrizione, notes.map((n) => h("small", null, n))),
          td({ class: "num", "data-label": "Quantità" }, l.quantita ? quantity(l.quantita) : ""),
          td({ "data-label": "U.M." }, l.unita),
          td({ class: "num", "data-label": "Prezzo unitario" }, l.prezzoUnitario ? price(l.prezzoUnitario) : ""),
          td({ class: "num", "data-label": "Sconto" }, scontiText(l.sconti)),
          td({ class: "num strong", "data-label": "Importo" }, l.prezzoTotale ? price(l.prezzoTotale) : ""),
          td({ class: "num", "data-label": "IVA", title: naturaLabel(l.natura) || null }, vat(l.aliquotaIVA, l.natura)),
        );
      }),
    ),
  );
}

function riepilogoTable(b) {
  if (!b.riepilogo.length) return null;
  const divisa = b.generali.divisa;
  return h(
    "table",
    { class: "inv-table summary" },
    h(
      "thead",
      null,
      h("tr", null, h("th", null, "Aliquota / natura"), h("th", { class: "num" }, "Imponibile"), h("th", { class: "num" }, "Imposta"), h("th", null, "Esigibilità"), h("th", null, "Riferimento normativo")),
    ),
    h(
      "tbody",
      null,
      b.riepilogo.map((r) =>
        h(
          "tr",
          null,
          td({ "data-label": "Aliquota / natura" }, vat(r.aliquotaIVA, r.natura), r.natura ? h("small", null, naturaLabel(r.natura)) : null),
          td({ class: "num", "data-label": "Imponibile" }, money(r.imponibile, divisa), r.speseAccessorie ? h("small", null, `di cui spese accessorie ${money(r.speseAccessorie, divisa)}`) : null),
          td({ class: "num", "data-label": "Imposta" }, money(r.imposta, divisa)),
          td({ "data-label": "Esigibilità" }, label(ESIGIBILITA_IVA, r.esigibilita) || r.esigibilita),
          td({ "data-label": "Rif. normativo" }, r.riferimentoNormativo),
        ),
      ),
    ),
  );
}

function totali(b) {
  const g = b.generali;
  const d = g.divisa;
  const rows = [];
  for (const c of g.cassa) {
    rows.push([`Cassa previdenziale ${c.tipo}${c.aliquota ? ` (${percent(c.aliquota)})` : ""}`, money(c.importo, d), label(TIPO_CASSA, c.tipo)]);
  }
  for (const s of g.scontiMaggiorazioni) {
    rows.push([s.tipo === "MG" ? "Maggiorazione" : "Sconto", s.percentuale ? percent(s.percentuale) : money(s.importo, d)]);
  }
  for (const r of g.ritenute) {
    rows.push([
      `${label(TIPO_RITENUTA, r.tipo) || "Ritenuta"}${r.aliquota ? ` (${percent(r.aliquota)})` : ""}`,
      money(r.importo, d),
      r.causalePagamento ? `Causale pagamento ${r.causalePagamento}` : "",
    ]);
  }
  if (g.bollo) rows.push(["Imposta di bollo", g.bollo.importo ? money(g.bollo.importo, d) : g.bollo.virtuale === "SI" ? "Assolta in modo virtuale" : g.bollo.virtuale]);
  if (g.arrotondamento) rows.push(["Arrotondamento", money(g.arrotondamento, d)]);
  return h(
    "div",
    { class: "totals" },
    rows.map(([k, v, note]) => h("div", { class: "tot-row" }, h("span", null, k, note ? h("small", null, note) : null), h("span", { class: "num" }, v))),
    b.totale
      ? h("div", { class: "tot-row grand" }, h("span", null, b.totaleCalcolato ? "Totale (calcolato)" : "Totale documento"), h("span", { class: "num", "data-testid": "totale" }, money(b.totale, d)))
      : null,
    b.daPagare && b.daPagare !== Number(b.totale || 0).toFixed(2)
      ? h("div", { class: "tot-row due" }, h("span", null, "Importo da pagare"), h("span", { class: "num" }, money(b.daPagare, d)))
      : null,
  );
}

function pagamentiBlock(b) {
  const d = b.generali.divisa;
  return b.pagamenti.map((p) =>
    h(
      "div",
      { class: "payment" },
      p.condizioni ? h("p", { class: "pay-cond" }, label(CONDIZIONI_PAGAMENTO, p.condizioni) || p.condizioni) : null,
      p.dettagli.map((x) =>
        kv([
          ["Modalità", withLabel(MODALITA_PAGAMENTO, x.modalita)],
          ["Importo", money(x.importo, d)],
          ["Scadenza", date(x.dataScadenza)],
          ["Termini", x.giorniTermini ? `${x.giorniTermini} giorni${x.dataRiferimentoTermini ? ` dal ${date(x.dataRiferimentoTermini)}` : ""}` : ""],
          ["Beneficiario", x.beneficiario],
          ["IBAN", x.iban ? groupIban(x.iban) : ""],
          ["Istituto", x.istituto],
          ["BIC", x.bic],
          ["ABI / CAB", x.abi || x.cab ? `${x.abi} / ${x.cab}` : ""],
          ["Codice pagamento", x.codicePagamento],
          ["Quietanzante", x.quietanzante],
          ["Sconto pagamento anticipato", x.scontoAnticipato ? `${money(x.scontoAnticipato, d)}${x.dataLimiteAnticipato ? ` entro il ${date(x.dataLimiteAnticipato)}` : ""}` : ""],
          ["Penale per ritardo", x.penale ? money(x.penale, d) : ""],
        ]),
      ),
    ),
  );
}

function riferimenti(g) {
  const rows = g.documentiCorrelati.map((c) => [
    c.tipo,
    [
      c.idDocumento ? `n. ${c.idDocumento}` : "",
      c.data ? `del ${date(c.data)}` : "",
      c.cig ? `CIG ${c.cig}` : "",
      c.cup ? `CUP ${c.cup}` : "",
      c.codiceCommessa ? `commessa ${c.codiceCommessa}` : "",
      c.riferimentoLinee.length ? `(linee ${c.riferimentoLinee.join(", ")})` : "",
    ]
      .filter(Boolean)
      .join(" "),
  ]);
  for (const d of g.ddt) rows.push(["DDT", [`n. ${d.numero}`, d.data ? `del ${date(d.data)}` : ""].filter(Boolean).join(" ")]);
  if (g.fatturaPrincipale) rows.push(["Fattura principale", `n. ${g.fatturaPrincipale.numero} del ${date(g.fatturaPrincipale.data)}`]);
  if (g.fatturaRettificata) {
    rows.push(["Fattura rettificata", [`n. ${g.fatturaRettificata.numero}`, g.fatturaRettificata.data ? `del ${date(g.fatturaRettificata.data)}` : "", g.fatturaRettificata.elementi].filter(Boolean).join(" – ")]);
  }
  if (g.art73 === "SI") rows.push(["Art. 73", "Documento emesso ai sensi dell'art. 73 DPR 633/72"]);
  return kv(rows);
}

function trasportoBlock(t) {
  if (!t) return null;
  return kv([
    ["Vettore", t.vettore],
    ["Mezzo", t.mezzo],
    ["Causale", t.causale],
    ["Colli", t.numeroColli],
    ["Descrizione", t.descrizione],
    ["Peso lordo", t.pesoLordo],
    ["Peso netto", t.pesoNetto],
    ["Ritiro", date(t.dataRitiro)],
    ["Consegna", date(t.dataConsegna)],
    ["Resa", t.resa],
  ]);
}

function allegatiBlock(b, bi, onAttachment) {
  if (!b.allegati.length) return null;
  return h(
    "ul",
    { class: "attachments" },
    b.allegati.map((a, ai) =>
      h(
        "li",
        null,
        h(
          "button",
          { type: "button", class: "btn btn-small", "data-allegato": `${bi}-${ai}`, onclick: onAttachment ? () => onAttachment(a) : null },
          "Scarica ",
          a.nome || `allegato ${ai + 1}`,
        ),
        h("span", { class: "att-print-name" }, a.nome || `allegato ${ai + 1}`),
        h("span", { class: "att-meta" }, [a.formato, fileSize(a.size), a.compressione ? `compresso ${a.compressione}` : "", a.descrizione].filter(Boolean).join(" · ")),
      ),
    ),
  );
}

function bodyBlock(model, b, bi, n, onAttachment) {
  const g = b.generali;
  return h(
    "article",
    { class: "inv-body", "aria-label": `${documentTitle(g)} ${g.numero}` },
    n > 1 ? h("p", { class: "lotto" }, `Documento ${bi + 1} di ${n}`) : null,
    h(
      "div",
      { class: "doc-head" },
      h(
        "div",
        null,
        h("h2", { class: "doc-title" }, documentTitle(g)),
        h("p", { class: "doc-number" }, g.numero ? `N. ${g.numero}` : "Numero non indicato", g.data ? ` del ${date(g.data)}` : ""),
        h("p", { class: "doc-type" }, [g.tipoDocumento, g.divisa && g.divisa !== "EUR" ? `Divisa ${g.divisa}` : ""].filter(Boolean).join(" · ")),
      ),
      b.totale
        ? h("div", { class: "doc-total" }, h("span", null, b.totaleCalcolato ? "Totale (calcolato)" : "Totale documento"), h("strong", null, money(b.totale, g.divisa)))
        : null,
    ),
    g.causale.length ? h("div", { class: "causale" }, h("h3", null, "Causale"), g.causale.map((c) => h("p", null, c))) : null,
    section("Riferimenti", riferimenti(g)),
    section(model.semplificata ? "Beni e servizi" : "Dettaglio", lineeTable(b, model.semplificata)),
    section("Riepilogo IVA", riepilogoTable(b)),
    totali(b),
    section("Pagamento", pagamentiBlock(b)),
    section("Trasporto", trasportoBlock(g.trasporto)),
    section("Allegati", allegatiBlock(b, bi, onAttachment)),
  );
}

export function renderInvoice(model, { onAttachment } = {}) {
  const t = model.trasmissione;
  const n = model.bodies.length;
  return h(
    "div",
    { class: "invoice", "data-formato": model.formato },
    h(
      "div",
      { class: "parties" },
      partyBlock("Cedente / prestatore", model.cedente, { showRegime: true }),
      partyBlock("Cessionario / committente", model.cessionario),
    ),
    model.rappresentanteFiscale || model.terzoIntermediario
      ? h(
          "div",
          { class: "parties secondary" },
          partyBlock("Rappresentante fiscale", model.rappresentanteFiscale),
          partyBlock("Terzo intermediario / soggetto emittente", model.terzoIntermediario),
        )
      : null,
    model.bodies.map((b, bi) => bodyBlock(model, b, bi, n, onAttachment)),
    h(
      "section",
      { class: "inv-section transmission" },
      h("h3", null, "Dati di trasmissione"),
      kv([
        ["Formato", label(FORMATO, model.formato) || model.formato],
        ["Codice destinatario", t.codiceDestinatario],
        ["PEC destinatario", t.pecDestinatario],
        ["Trasmittente", idIva(t.idTrasmittente)],
        ["Progressivo invio", t.progressivo],
        ["Emessa da", label(SOGGETTO_EMITTENTE, model.soggettoEmittente)],
      ]),
    ),
  );
}
