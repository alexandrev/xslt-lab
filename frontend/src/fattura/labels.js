// Human labels for the codes of the FatturaPA format (specifiche tecniche
// 1.9, tabelle dei codici). The invoice shows the code and the label next to
// it, so an unknown code (a newer version of the tables) still reads fine.

export const TIPO_DOCUMENTO = {
  TD01: "Fattura",
  TD02: "Acconto/anticipo su fattura",
  TD03: "Acconto/anticipo su parcella",
  TD04: "Nota di credito",
  TD05: "Nota di debito",
  TD06: "Parcella",
  TD07: "Fattura semplificata",
  TD08: "Nota di credito semplificata",
  TD09: "Nota di debito semplificata",
  TD16: "Integrazione fattura reverse charge interno",
  TD17: "Integrazione/autofattura per acquisto servizi dall'estero",
  TD18: "Integrazione per acquisto di beni intracomunitari",
  TD19: "Integrazione/autofattura per acquisto di beni ex art. 17 c. 2 DPR 633/72",
  TD20: "Autofattura per regolarizzazione e integrazione delle fatture",
  TD21: "Autofattura per splafonamento",
  TD22: "Estrazione beni da deposito IVA",
  TD23: "Estrazione beni da deposito IVA con versamento dell'IVA",
  TD24: "Fattura differita (art. 21, c. 4, lett. a)",
  TD25: "Fattura differita (art. 21, c. 4, terzo periodo, lett. b)",
  TD26: "Cessione di beni ammortizzabili e passaggi interni",
  TD27: "Fattura per autoconsumo o cessioni gratuite senza rivalsa",
  TD28: "Acquisti da San Marino con IVA (fattura cartacea)",
  TD29: "Comunicazione per omessa o irregolare fatturazione",
};

export const MODALITA_PAGAMENTO = {
  MP01: "Contanti",
  MP02: "Assegno",
  MP03: "Assegno circolare",
  MP04: "Contanti presso Tesoreria",
  MP05: "Bonifico",
  MP06: "Vaglia cambiario",
  MP07: "Bollettino bancario",
  MP08: "Carta di pagamento",
  MP09: "RID",
  MP10: "RID utenze",
  MP11: "RID veloce",
  MP12: "RIBA",
  MP13: "MAV",
  MP14: "Quietanza erario",
  MP15: "Giroconto su conti di contabilità speciale",
  MP16: "Domiciliazione bancaria",
  MP17: "Domiciliazione postale",
  MP18: "Bollettino di c/c postale",
  MP19: "SEPA Direct Debit",
  MP20: "SEPA Direct Debit CORE",
  MP21: "SEPA Direct Debit B2B",
  MP22: "Trattenuta su somme già riscosse",
  MP23: "PagoPA",
};

export const CONDIZIONI_PAGAMENTO = {
  TP01: "Pagamento a rate",
  TP02: "Pagamento completo",
  TP03: "Anticipo",
};

export const NATURA = {
  N1: "Escluse ex art. 15 DPR 633/72",
  N2: "Non soggette",
  "N2.1": "Non soggette ad IVA (artt. da 7 a 7-septies DPR 633/72)",
  "N2.2": "Non soggette – altri casi",
  N3: "Non imponibili",
  "N3.1": "Non imponibili – esportazioni",
  "N3.2": "Non imponibili – cessioni intracomunitarie",
  "N3.3": "Non imponibili – cessioni verso San Marino",
  "N3.4": "Non imponibili – operazioni assimilate alle cessioni all'esportazione",
  "N3.5": "Non imponibili – a seguito di dichiarazioni d'intento",
  "N3.6": "Non imponibili – altre operazioni che non concorrono al plafond",
  N4: "Esenti",
  N5: "Regime del margine / IVA non esposta in fattura",
  N6: "Inversione contabile (reverse charge)",
  "N6.1": "Inversione contabile – rottami e altri materiali di recupero",
  "N6.2": "Inversione contabile – oro e argento",
  "N6.3": "Inversione contabile – subappalto nel settore edile",
  "N6.4": "Inversione contabile – cessione di fabbricati",
  "N6.5": "Inversione contabile – cessione di telefoni cellulari",
  "N6.6": "Inversione contabile – cessione di prodotti elettronici",
  "N6.7": "Inversione contabile – comparto edile e settori connessi",
  "N6.8": "Inversione contabile – settore energetico",
  "N6.9": "Inversione contabile – altri casi",
  N7: "IVA assolta in altro Stato UE",
};

export const REGIME_FISCALE = {
  RF01: "Ordinario",
  RF02: "Contribuenti minimi",
  RF04: "Agricoltura e attività connesse e pesca",
  RF05: "Vendita sali e tabacchi",
  RF06: "Commercio fiammiferi",
  RF07: "Editoria",
  RF08: "Gestione servizi telefonia pubblica",
  RF09: "Rivendita documenti di trasporto pubblico e di sosta",
  RF10: "Intrattenimenti, giochi e altre attività (DPR 640/72)",
  RF11: "Agenzie viaggi e turismo",
  RF12: "Agriturismo",
  RF13: "Vendite a domicilio",
  RF14: "Rivendita beni usati, oggetti d'arte, antiquariato o collezione",
  RF15: "Agenzie di vendite all'asta di oggetti d'arte, antiquariato o collezione",
  RF16: "IVA per cassa P.A.",
  RF17: "IVA per cassa",
  RF18: "Altro",
  RF19: "Regime forfettario",
  RF20: "Regime transfrontaliero di franchigia IVA",
};

export const TIPO_RITENUTA = {
  RT01: "Ritenuta persone fisiche",
  RT02: "Ritenuta persone giuridiche",
  RT03: "Contributo INPS",
  RT04: "Contributo ENASARCO",
  RT05: "Contributo ENPAM",
  RT06: "Altro contributo previdenziale",
};

export const TIPO_CASSA = {
  TC01: "Cassa nazionale previdenza e assistenza avvocati e procuratori legali",
  TC02: "Cassa previdenza dottori commercialisti",
  TC03: "Cassa previdenza e assistenza geometri",
  TC04: "Cassa nazionale previdenza e assistenza ingegneri e architetti liberi professionisti",
  TC05: "Cassa nazionale del notariato",
  TC06: "Cassa nazionale previdenza e assistenza ragionieri e periti commerciali",
  TC07: "ENASARCO",
  TC08: "ENPACL",
  TC09: "ENPAM",
  TC10: "ENPAF",
  TC11: "ENPAV",
  TC12: "ENPAIA",
  TC13: "Fondo previdenza impiegati imprese di spedizione e agenzie marittime",
  TC14: "INPGI",
  TC15: "ONAOSI",
  TC16: "CASAGIT",
  TC17: "EPPI",
  TC18: "EPAP",
  TC19: "ENPAB",
  TC20: "ENPAPI",
  TC21: "ENPAP",
  TC22: "INPS",
};

export const ESIGIBILITA_IVA = {
  I: "Immediata",
  D: "Differita",
  S: "Scissione dei pagamenti",
};

export const TIPO_CESSIONE = {
  SC: "Sconto",
  PR: "Premio",
  AB: "Abbuono",
  AC: "Spesa accessoria",
};

export const SCONTO_MAGGIORAZIONE = {
  SC: "Sconto",
  MG: "Maggiorazione",
};

export const SOGGETTO_EMITTENTE = {
  CC: "Cessionario/committente",
  TZ: "Terzo",
};

export const FORMATO = {
  FPR12: "Fattura ordinaria tra privati (FPR12)",
  FPA12: "Fattura verso la Pubblica Amministrazione (FPA12)",
  FSM10: "Fattura semplificata (FSM10)",
};

// "TD01" -> "Fattura"; an unknown code comes back as it is.
export function label(table, code) {
  if (code == null || code === "") return "";
  return table[code] || "";
}

// "TD01 – Fattura", or just the code when the table does not know it.
export function withLabel(table, code) {
  if (!code) return "";
  const l = label(table, code);
  return l ? `${code} – ${l}` : code;
}
