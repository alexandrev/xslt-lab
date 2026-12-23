// The /visualizza-fattura-elettronica/ page. Everything happens in this
// browser tab: the file is read with FileReader, parsed with DOMParser and
// drawn with the DOM. Nothing about the invoice is sent anywhere, and the
// analytics events carry only the format and the kind of error.

import "./fattura.css";
import { readInvoiceBytes, FatturaError } from "./input.js";
import { parseFattura } from "./parse.js";
import { renderInvoice, documentTitle } from "./render.js";
import { safeFilePart } from "./format.js";
import { SAMPLE_XML } from "./sample.js";

const TOOL_URL = "https://xsltplayground.com/visualizza-fattura-elettronica/";
const MAX_BYTES = 50 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
const els = {
  drop: $("dropzone"),
  input: $("file-input"),
  sample: $("load-sample"),
  error: $("load-error"),
  viewer: $("viewer"),
  paper: $("invoice-paper"),
  sampleNote: $("sample-note"),
  status: $("action-status"),
  pdf: $("btn-pdf"),
  share: $("btn-share"),
  print: $("btn-print"),
  another: $("btn-another"),
  title: $("viewer-title"),
};

let current = null; // { model, pdf: Blob|null, pdfName }

function track(event, props) {
  try {
    if (window.umami && typeof window.umami.track === "function") window.umami.track(event, props);
    if (typeof window.gtag === "function") window.gtag("event", event.replace(/-/g, "_"), props);
  } catch {
    /* analytics never breaks the page */
  }
}

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = false;
}

function setStatus(message) {
  els.status.textContent = message;
  els.status.hidden = !message;
}

function show(model, { sample = false, p7m = false } = {}) {
  current = { model, pdf: null, pdfName: null };
  els.error.hidden = true;
  setStatus("");
  els.paper.replaceChildren(renderInvoice(model, { onAttachment: downloadAttachment }));
  els.sampleNote.hidden = !sample;
  const g = model.bodies[0].generali;
  els.title.textContent = `${documentTitle(g)}${g.numero ? ` n. ${g.numero}` : ""}`;
  els.viewer.hidden = false;
  document.body.classList.add("has-invoice");
  // Scroll to the ad slot just above the invoice, not to the invoice itself, so
  // the ad and the toolbar are both on screen when the invoice opens.
  (document.querySelector(".ea-slot") ?? els.viewer).scrollIntoView({ behavior: "smooth", block: "start" });
  els.title.focus({ preventScroll: true });
  track("fattura-aperta", { format: model.formato.toLowerCase(), p7m });
}

function fail(err) {
  const kind = err instanceof FatturaError ? err.kind : "interno";
  const message =
    err instanceof FatturaError ? err.message : "Non è stato possibile leggere il file. Se è una fattura elettronica, prova a scaricarla di nuovo.";
  if (!(err instanceof FatturaError)) console.error(err);
  showError(message);
  track("fattura-errore", { kind });
}

async function openFile(file) {
  if (!file) return;
  try {
    if (file.size > MAX_BYTES) throw new FatturaError("troppo-grande", "Il file è troppo grande (oltre 50 MB) per essere una fattura elettronica.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { xml, p7m } = readInvoiceBytes(bytes);
    show(parseFattura(xml), { p7m });
  } catch (e) {
    fail(e);
  }
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const MIME = { PDF: "application/pdf", TXT: "text/plain", XML: "application/xml", ZIP: "application/zip", JPG: "image/jpeg", JPEG: "image/jpeg", PNG: "image/png" };

function downloadAttachment(a) {
  try {
    const bin = atob(a.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const fmt = (a.formato || "").toUpperCase();
    let name = a.nome || "allegato";
    const ext = /\.([A-Za-z0-9]{1,5})$/.exec(name);
    const base = safeFilePart(ext ? name.slice(0, -ext[0].length) : name, 80) || "allegato";
    const extension = ext ? ext[1] : fmt ? fmt.toLowerCase() : "bin";
    name = `${base}.${safeFilePart(extension, 5) || "bin"}`;
    saveBlob(new Blob([bytes], { type: MIME[fmt] || MIME[extension.toUpperCase()] || "application/octet-stream" }), name);
  } catch {
    showError("L'allegato non si può estrarre: il suo contenuto nel file XML è danneggiato.");
    track("fattura-errore", { kind: "allegato" });
  }
}

async function getPdf() {
  if (current.pdf) return current;
  const { makePdf, pdfFileName } = await import("./pdf.js");
  const model = current.model;
  const blob = await makePdf(model);
  if (current.model === model) {
    current.pdf = blob;
    current.pdfName = pdfFileName(model);
  }
  return { pdf: blob, pdfName: pdfFileName(model) };
}

async function withBusy(button, fn) {
  if (button.disabled) return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    await fn();
  } catch (e) {
    console.error(e);
    setStatus("Non è stato possibile creare il PDF. Riprova, oppure usa «Stampa» e scegli «Salva come PDF».");
    track("fattura-errore", { kind: "pdf" });
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

async function copyToolLink() {
  try {
    await navigator.clipboard.writeText(TOOL_URL);
    return true;
  } catch {
    return false;
  }
}

els.pdf.addEventListener("click", () =>
  withBusy(els.pdf, async () => {
    setStatus("Sto creando il PDF…");
    const { pdf, pdfName } = await getPdf();
    saveBlob(pdf, pdfName);
    setStatus(`PDF scaricato: ${pdfName}`);
    track("fattura-pdf");
  }),
);

els.share.addEventListener("click", () =>
  withBusy(els.share, async () => {
    setStatus("Sto preparando il PDF da condividere…");
    const { pdf, pdfName } = await getPdf();
    const file = new File([pdf], pdfName, { type: "application/pdf" });
    if (navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: pdfName });
        setStatus("");
        track("fattura-condividi", { method: "share" });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") {
          setStatus("");
          return;
        }
        if (e && e.name === "NotAllowedError") {
          // Creating the PDF took longer than the browser's grace period for
          // the tap; the PDF is ready now, so a second tap shares at once.
          setStatus("Il PDF è pronto: tocca di nuovo «Condividi».");
          return;
        }
      }
    }
    saveBlob(pdf, pdfName);
    const copied = await copyToolLink();
    setStatus(
      `Abbiamo scaricato il PDF (${pdfName}): allegalo a un'email o a un messaggio. ` +
        (copied
          ? "Abbiamo anche copiato il link a questo strumento, così chi lo riceve può aprire da sé le sue fatture: il link porta allo strumento, non alla tua fattura, che resta solo sul tuo computer."
          : `Per far provare lo strumento a qualcuno, mandagli ${TOOL_URL} (il link porta allo strumento, non alla tua fattura).`),
    );
    track("fattura-condividi", { method: "download" });
  }),
);

els.print.addEventListener("click", () => {
  track("fattura-stampa");
  window.print();
});

els.another.addEventListener("click", () => els.input.click());

els.input.addEventListener("change", () => {
  const file = els.input.files && els.input.files[0];
  openFile(file).finally(() => {
    els.input.value = "";
  });
});

els.sample.addEventListener("click", () => {
  try {
    show(parseFattura(SAMPLE_XML), { sample: true });
    track("fattura-esempio");
  } catch (e) {
    fail(e);
  }
});

// Dropping a file anywhere on the page opens it; without this the browser
// would navigate away to show the dropped file.
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
  dragDepth++;
  els.drop.classList.add("dragging");
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els.drop.classList.remove("dragging");
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.drop.classList.remove("dragging");
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) openFile(file);
});
els.drop.addEventListener("keydown", (e) => {
  if (e.target === els.drop && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    els.input.click();
  }
});
