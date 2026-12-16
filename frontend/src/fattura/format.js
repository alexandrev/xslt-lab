// Italian formatting for amounts, quantities, dates and addresses. Values
// that do not parse come back unchanged, so the view never hides data.

import { NATURA, label } from "./labels.js";

const num = (s) => {
  if (s === null || s === undefined || String(s).trim() === "") return null;
  const n = Number(String(s).trim());
  return Number.isFinite(n) ? n : null;
};

// "1234.5" -> "1.234,50"
export function amount(s, minDigits = 2, maxDigits = 2) {
  const n = num(s);
  if (n === null) return s ? String(s) : "";
  return new Intl.NumberFormat("it-IT", { useGrouping: "always", minimumFractionDigits: minDigits, maximumFractionDigits: maxDigits }).format(n);
}

// "1234.5", "EUR" -> "1.234,50 €"
export function money(s, divisa = "EUR") {
  const n = num(s);
  if (n === null) return s ? String(s) : "";
  try {
    return new Intl.NumberFormat("it-IT", { style: "currency", currency: divisa || "EUR", useGrouping: "always", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${amount(s)} ${divisa}`;
  }
}

// Unit prices can have up to 8 decimals: show at least 2, at most what the file has.
export function price(s) {
  const decimals = (String(s).split(".")[1] || "").length;
  return amount(s, 2, Math.min(8, Math.max(2, decimals)));
}

// Quantities: no trailing zeros ("2.00000000" -> "2", "2.5" -> "2,5").
export function quantity(s) {
  return amount(s, 0, 8);
}

export function percent(s) {
  const n = num(s);
  if (n === null) return s ? String(s) : "";
  return `${amount(s, 0, 2)}%`;
}

// "2026-12-01" -> "01/12/2026"; "2026-12-01T10:00:00" keeps the time.
export function date(s) {
  if (!s) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
  if (!m) return s;
  const d = `${m[3]}/${m[2]}/${m[1]}`;
  return m[4] ? `${d} ${m[4]}:${m[5]}` : d;
}

// VAT column: "22%" or the natura code ("N4") when the rate is zero.
export function vat(aliquota, natura) {
  const n = num(aliquota);
  if (natura && (n === null || n === 0)) return natura;
  return aliquota ? percent(aliquota) : natura || "";
}

export function naturaLabel(code) {
  return label(NATURA, code);
}

export function address(a) {
  if (!a) return [];
  const street = [a.indirizzo, a.numeroCivico].filter(Boolean).join(", ");
  const city = [a.cap, a.comune, a.provincia ? `(${a.provincia})` : ""].filter(Boolean).join(" ");
  const lines = [street, city];
  if (a.nazione && a.nazione !== "IT") lines.push(a.nazione);
  return lines.filter(Boolean);
}

export function idIva(id) {
  if (!id) return "";
  return `${id.paese || ""}${id.codice || ""}`;
}

export function fileSize(bytes) {
  if (bytes < 1024) return `${bytes} byte`;
  if (bytes < 1024 * 1024) return `${amount(bytes / 1024, 0, 0)} KB`;
  return `${amount(bytes / 1024 / 1024, 1, 1)} MB`;
}

// Keeps letters, digits, dash and underscore; everything else becomes "_".
export function safeFilePart(s, max = 40) {
  return (
    String(s || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/_+/g, "_")
      .slice(0, max)
      .replace(/_+$/, "") || ""
  );
}
