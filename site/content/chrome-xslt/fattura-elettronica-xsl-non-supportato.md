---
title: "«XSL transformation is not supported by your browser»: come vedere la fattura elettronica"
seoTitle: "«XSL transformation is not supported by your browser»: cosa significa e come vedere la fattura"
description: "Da Chrome 158 (17 novembre 2026) il browser non applica più i fogli di stile XSL: la fattura elettronica XML si apre come codice o con questo messaggio. Cosa significa e come visualizzarla di nuovo."
date: 2026-12-08T00:00:00Z
lang: "it"
translations:
  en: "chrome-xslt/document-cannot-be-formatted/"
tags: ["xslt", "chrome", "fattura elettronica"]
---

Se apri una fattura elettronica XML nel browser e invece della fattura impaginata vedi questo messaggio, oppure solo tag e codice:

> XSL transformation is not supported by your browser

**In breve:** il file non è rovinato e il tuo computer funziona. La fattura XML è sempre la stessa; quello che manca è l'impaginazione. Dal **17 novembre 2026**, con **Chrome 158**, il browser non applica più i fogli di stile XSL, che servivano a trasformare l'XML della fattura in una pagina leggibile. Per vederla di nuovo, usa uno dei metodi qui sotto.

A seconda del sito o del programma, lo stesso problema compare con parole diverse: *«This document cannot be formatted as intended. It uses XSLT…»*, oppure l'avviso *«Questo sito utilizza XSLT; questa funzionalità verrà rimossa a breve da questo browser…»*. La causa e le soluzioni sono le stesse.

## Perché succede

La fattura elettronica è un file XML: contiene i dati (fornitore, importi, IVA), ma non dice come mostrarli. Per vederla come un documento serve un **foglio di stile XSL**, per esempio quello pubblicato per il formato FatturaPA. Per anni il browser lo applicava da solo all'apertura del file, o lo faceva la pagina dell'anteprima tramite il browser.

Chrome ha eliminato questa funzione nella versione 158. Anche gli altri browser hanno annunciato che la toglieranno. Per questo ora quell'anteprima mostra il messaggio d'errore o l'XML grezzo.

## Come vedere la fattura

In ordine di semplicità:

1. **Aprila con il nostro [visualizzatore di fatture elettroniche](https://xsltplayground.com/visualizza-fattura-elettronica/).** Trascini il file `.xml` o `.xml.p7m` e vedi la fattura impaginata, da scaricare in PDF o condividere. È gratuito e funziona nel browser: la fattura non viene caricata su nessun server.
2. **Usa il visualizzatore del tuo servizio di fatturazione.** Il portale *Fatture e Corrispettivi* dell'Agenzia delle Entrate e i programmi di fatturazione mostrano le fatture ricevute e inviate senza dipendere dal browser. Se il messaggio compare proprio lì, segnalalo all'assistenza del servizio: la correzione spetta a loro (vedi sotto).
3. **Installa l'estensione XSLT Polyfill.** Rimette nel browser la funzione mancante, solo per le pagine XML che ne hanno bisogno. Dopo averla installata, ricarica la pagina o riapri il file. [Come funziona l'estensione XSLT Polyfill](/blog/chrome-xslt/xslt-polyfill-extension/) (in inglese).
4. **Prova un altro browser.** Firefox e Safari mostrano ancora molte di queste pagine, ma hanno annunciato che toglieranno anche loro XSLT: è una soluzione provvisoria.

**Se il file finisce con `.xml.p7m`**, è firmato digitalmente. Prima va estratto l'XML dalla busta della firma, e solo dopo si può visualizzare. Il [visualizzatore di fatture](https://xsltplayground.com/visualizza-fattura-elettronica/) lo fa da solo: apri il `.p7m` come un normale XML.

## In azienda

Se Chrome è gestito dal reparto IT, esiste una policy aziendale, **`XSLTEnabled`**, che mantiene XSLT attivo fino a **Chrome 176 (17 agosto 2027)**. Dopo quella data smetterà di funzionare anche così. La imposta l'IT dall'[elenco delle policy di Chrome Enterprise](https://chromeenterprise.google/policies/). Per gli utenti normali non c'è un'opzione in `chrome://flags`.

Usa questo tempo per passare a uno strumento che non dipende dal browser: la policy è un ponte, non una soluzione.

## Se sviluppi il software di fatturazione

Il messaggio viene dalla tua anteprima: probabilmente una riga `<?xml-stylesheet?>` nel file servito al browser, oppure una chiamata a `XSLTProcessor` in JavaScript, che in Chrome 158 non esiste più. La soluzione stabile è fare la trasformazione **sul server** e mandare al browser HTML (o un PDF) già pronto, invece dell'XML con il foglio di stile.

Prima di spostarla, verifica che il foglio di stile produca lo stesso risultato fuori dal browser: il browser usava XSLT 1.0, con le sue tolleranze. Puoi provarlo su [XSLT Playground](https://xsltplayground.com/?template=xml-to-html) con un processore XSLT 1.0 vero, incollando il foglio di stile e una fattura **di prova**, non una con dati reali. Le opzioni (server, compilazione anticipata, polyfill JavaScript) sono spiegate in inglese in [Chrome removed XSLT: what breaks and what to do](/blog/posts/chrome-removing-xslt-what-to-do/).
