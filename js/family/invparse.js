// Investments: reading the brokers' download files in the browser. Nothing here leaves the
// device: the parsed holdings are shown for checking, and only ticker/ISIN, name, quantity,
// price, value, cost and the account's *name* are saved (never account or client numbers).
//
//   Fidelity: Accounts & Trade → Portfolio → Positions → Download (CSV)
//   Zerodha:  console.zerodha.com → Portfolio → Holdings → Download (XLSX or CSV); Kite's
//             holdings CSV works too.
// Column names are matched loosely, so small format changes don't break the import.

const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
// "$1,234.56", "+$12.00", "(45.00)", "--", "n/a", "1,23,456.7" → number or null
export function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").trim();
  if (!s || /^(--|n\/a|na|-)$/i.test(s)) return null;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s.replace(/^[+$₹\s]+/, ""));
  s = s.replace(/[()$₹,%+\s]/g, "").replace(/^-/, "");
  const n = parseFloat(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

export function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  text = String(text).replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/* ── a small XLSX reader (zip + XML), using the browser's own inflate ── */
async function unzip(buf) {
  const dv = new DataView(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("This doesn't look like an Excel file.");
  const n = dv.getUint16(e + 10, true), files = {};
  let p = dv.getUint32(e + 16, true);
  const dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    files[dec.decode(new Uint8Array(buf, p + 46, nl))] = { method, csize, lho };
    p += 46 + nl + xl + cl;
  }
  const read = async (name) => {
    const f = files[name];
    if (!f) return null;
    const off = f.lho + 30 + dv.getUint16(f.lho + 26, true) + dv.getUint16(f.lho + 28, true);
    const data = new Uint8Array(buf, off, f.csize);
    if (f.method === 0) return dec.decode(data);
    if (f.method !== 8 || typeof DecompressionStream === "undefined") throw new Error("This browser can't open Excel files. Download the CSV instead.");
    const out = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer();
    return dec.decode(out);
  };
  return { names: Object.keys(files), read };
}
const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
const xml = (s) => new DOMParser().parseFromString(s, "application/xml");
const kids = (el, tag) => [...el.getElementsByTagName(tag)];

// → { <sheet name>: rows[][] }
export async function readXlsx(buf) {
  const z = await unzip(buf);
  const wb = xml(await z.read("xl/workbook.xml"));
  const rels = xml((await z.read("xl/_rels/workbook.xml.rels")) || "<Relationships/>");
  const target = Object.fromEntries(kids(rels, "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  const ssx = await z.read("xl/sharedStrings.xml");
  const strings = ssx ? kids(xml(ssx), "si").map((si) => kids(si, "t").map((t) => t.textContent).join("")) : [];
  const out = {};
  for (const sh of kids(wb, "sheet")) {
    const rid = sh.getAttribute("r:id") || sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    let path = target[rid] || "";
    path = path.startsWith("/") ? path.slice(1) : path.startsWith("xl/") ? path : `xl/${path}`;
    const sx = await z.read(path);
    if (!sx) continue;
    const rows = [];
    for (const r of kids(xml(sx), "row")) {
      const row = [];
      for (const c of kids(r, "c")) {
        const t = c.getAttribute("t"), v = c.getElementsByTagName("v")[0]?.textContent;
        const val = t === "s" ? strings[+v] : t === "inlineStr" ? kids(c, "t").map((x) => x.textContent).join("") : t === "b" ? v === "1" : v ?? "";
        row[colIndex(c.getAttribute("r") || "A")] = val;
      }
      rows[(+r.getAttribute("r") || rows.length + 1) - 1] = Array.from(row, (x) => x ?? "");
    }
    out[sh.getAttribute("name")] = Array.from(rows, (x) => x || []);
  }
  return out;
}

// The header row: the first row holding every one of `must` (and the column map for it).
function header(rows, must) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const cols = (rows[i] || []).map(norm);
    if (must.every((m) => cols.some((c) => (m instanceof RegExp ? m.test(c) : c === m)))) {
      const at = (...names) => { for (const n of names) { const j = cols.findIndex((c) => (n instanceof RegExp ? n.test(c) : c === n)); if (j >= 0) return j; } return -1; };
      return { i, at };
    }
  }
  return null;
}
const isoDay = (d) => d.toISOString().slice(0, 10);

/* ── Fidelity positions CSV ── */
export function parseFidelity(text, today = isoDay(new Date())) {
  const rows = parseCSV(text);
  const h = header(rows, ["symbol", /^(current value|quantity)$/]);
  if (!h) {
    // A positions file saved from another view (Performance, Fund details…) has the accounts and
    // symbols but no quantities or values.
    if (header(rows, ["symbol", "account name"])) throw new Error("This file has no quantities or values: it was downloaded from another view of Positions. On Fidelity's Positions page, switch the view (top left) to Overview, or any view showing Quantity and Current value, then download again.");
    throw new Error("Couldn't find Fidelity's positions table. Download it from Portfolio → Positions → Download.");
  }
  const c = { acctNo: h.at("account number"), acct: h.at("account name", "account"), sym: h.at("symbol"), desc: h.at("description"), qty: h.at("quantity"), price: h.at("last price"),
    value: h.at("current value"), cost: h.at("cost basis total", "cost basis"), type: h.at("type"),
    r1: h.at("1 year"), r3: h.at("3 year"), r5: h.at("5 year"), rating: h.at("morningstar overall rating"), income: h.at("est. annual income") };
  let asOf = today;
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  for (const r of rows) {
    const line = (r || []).join(" ");
    const m = line.match(/date downloaded\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i), m2 = line.match(/date downloaded\s+([a-z]{3})[a-z]*[- ](\d{1,2})[-, ]+(\d{4})/i);
    if (m) asOf = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    else if (m2 && MON[m2[1].toLowerCase()]) asOf = `${m2[3]}-${String(MON[m2[1].toLowerCase()]).padStart(2, "0")}-${m2[2].padStart(2, "0")}`;
  }
  const positions = [], warnings = [];
  for (const r of rows.slice(h.i + 1)) {
    if (!r || r.length < 4) continue;
    const symRaw = String(r[c.sym] ?? "").trim(), desc = String(r[c.desc] ?? "").trim();
    if (!symRaw && !desc) continue;
    if (/^pending activity/i.test(symRaw) || /^(the data|brokerage services|date downloaded)/i.test(String(r[0] ?? ""))) continue;
    const value = num(r[c.value]);
    if (value == null || value === 0) continue;
    // 401(k) plan-only funds have no ticker: they're known by their name
    const symbol = symRaw.replace(/\*+$/, "") || desc.toUpperCase();
    const cash = /\*\*$/.test(symRaw) || /money market|core position|fdic|^cash$/i.test(desc);
    const qty = cash ? value : num(r[c.qty]), price = cash ? 1 : num(r[c.price]) ?? (qty ? value / qty : null);
    // Only the last 4 characters of the account number are kept (as Fidelity's own screens show
    // them), to tell apart two accounts with the same name. The full number is never kept.
    const tail = c.acctNo >= 0 ? String(r[c.acctNo] ?? "").replace(/[^0-9A-Z]/gi, "").slice(-4).toUpperCase() : "";
    positions.push({ broker: "fidelity", accountName: String(r[c.acct] ?? "").trim() || "Fidelity", ...(tail.length === 4 ? { acctTail: tail } : {}), symbol, name: desc || symbol,
      kind: cash ? "cash" : fidelityKind(symbol, desc), currency: "USD", country: "US",
      quantity: round(qty, 4), price: round(price, 4), value: round(value, 2), cost: c.cost >= 0 ? round(num(r[c.cost]), 2) : null, asOf,
      ...(c.r1 >= 0 && num(r[c.r1]) != null ? { r1y: num(r[c.r1]) } : {}), ...(c.r3 >= 0 && num(r[c.r3]) != null ? { r3y: num(r[c.r3]) } : {}), ...(c.r5 >= 0 && num(r[c.r5]) != null ? { r5y: num(r[c.r5]) } : {}),
      ...(c.rating >= 0 && /^\d/.test(String(r[c.rating] ?? "").trim()) ? { rating: +String(r[c.rating]).trim()[0] } : {}), ...(c.income >= 0 && num(r[c.income]) ? { income: round(num(r[c.income]), 2) } : {}) });
  }
  if (!positions.length) warnings.push("No holdings found in this file.");
  return { broker: "fidelity", asOf, positions, warnings };
}
function fidelityKind(sym, desc) {
  if (/\bETF\b|ISHARES|SPDR|SELECT SECTOR/i.test(desc)) return "etf";
  if (/^[0-9A-Z]{9}$/.test(sym) && /\d/.test(sym)) return "fund"; // a CUSIP: 401(k) plan funds
  if (sym === desc.toUpperCase() || / ACCOUNT$| ACCT$|COMMINGLED|STABLE VALUE|BROKERAGELINK/i.test(desc)) return "fund"; // plan-only funds (no ticker)
  if (/^[A-Z]{4}X$/.test(sym)) return "fund"; // US mutual fund tickers end in X
  if (/\b(FUND|INDEX|IDX|ADMIRAL|ADM|INSTL|LIFEPATH|FREEDOM 20)\b/i.test(desc) && !/\b(INC|CORP|CORPORATION|COM|LTD|PLC|INCORPORATED)\b/i.test(desc)) return "fund";
  return "stock";
}

/* ── Zerodha: Console holdings (XLSX/CSV, Equity + Mutual Funds) or Kite's holdings CSV ── */
export async function parseZerodha(file, today = isoDay(new Date())) {
  const isX = /\.xlsx$/i.test(file.name) || (file.type || "").includes("spreadsheet");
  const sheets = isX ? await readXlsx(await file.arrayBuffer()) : { [file.name]: parseCSV(await file.text()) };
  const positions = [], warnings = [];
  let asOf = today;
  // Console's file has Equity, Mutual Funds and a "Combined" sheet repeating both: skip Combined
  // whenever the others are there, so nothing counts twice.
  const names = Object.keys(sheets), parts = names.filter((n) => /equity|mutual/i.test(n));
  for (const [name, rows] of Object.entries(sheets)) {
    if (/combined/i.test(name) && parts.length) continue;
    for (const r of rows.slice(0, 20)) { const m = (r || []).join(" ").match(/as on (\d{4}-\d{2}-\d{2})/i); if (m) asOf = m[1]; }
    const h = header(rows, [/^(symbol|instrument)$/, /^(average price|avg\. cost|avg cost|average cost)$/]);
    if (!h) continue;
    const mfSheet = /mutual/i.test(name);
    const qcols = ["quantity available", "quantity discrepant", "quantity pledged (margin)", "quantity pledged (loan)"].map((n) => h.at(n)).filter((j) => j >= 0);
    const c = { sym: h.at("symbol", "instrument"), isin: h.at("isin"), sector: h.at("sector"), itype: h.at("instrument type"), qty: h.at("quantity", "qty.", "qty"),
      avg: h.at("average price", "avg. cost", "avg cost", "average cost"), price: h.at("previous closing price", "ltp", "last price", "closing price", "nav", "current price"),
      value: h.at("cur. val", "current value", "present value") };
    for (const r of rows.slice(h.i + 1)) {
      const sym = String(r?.[c.sym] ?? "").trim();
      if (!sym || /^total/i.test(sym)) continue;
      const qty = qcols.length ? qcols.reduce((t, j) => t + (num(r[j]) || 0), 0) : num(r[c.qty]);
      const avg = num(r[c.avg]), price = num(r[c.price]);
      const value = num(r[c.value]) ?? (qty != null && price != null ? qty * price : null);
      if (!qty || value == null) continue;
      const itype = String(r[c.itype] ?? ""), sector = String(r[c.sector] ?? "");
      const mf = mfSheet || /fund|mutual/i.test(itype) || /^INF/i.test(String(r[c.isin] ?? "")) && /fund|plan|growth|direct/i.test(sym);
      const isin = String(r[c.isin] ?? "").trim();
      if (isin && positions.some((x) => x.isin === isin)) continue; // the same holding on two sheets
      positions.push({ broker: "zerodha", accountName: mf ? "Zerodha Coin · mutual funds" : "Zerodha · demat", symbol: sym, isin: String(r[c.isin] ?? "").trim() || undefined,
        name: sym, kind: mf ? "mf" : /BEES$|ETF|IETF$|^N100$|^MON100$/i.test(sym) || /etf/i.test(sector) ? "etf" : "stock", sector: sector || undefined,
        currency: "INR", country: "IN", quantity: round(qty, 4), price: round(price ?? value / qty, 4), value: round(value, 2), cost: avg ? round(avg * qty, 2) : null, asOf });
    }
  }
  if (!positions.length) warnings.push("Couldn't find Zerodha's holdings table. Download it from Console → Portfolio → Holdings.");
  for (const p of positions) p.asOf = asOf;
  return { broker: "zerodha", asOf, positions, warnings };
}

const round = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

/* ── what kind of investment each holding is ── */
export const CLASSES = [["us", "US stocks"], ["intl", "International stocks"], ["india", "India stocks"], ["employer", "Employer stock"],
  ["mixed", "Mixed funds (target-date)"], ["bond", "Bonds"], ["cash", "Cash"], ["other", "Other (gold etc.)"]];
export const CLASS_LABEL = Object.fromEntries(CLASSES);

export function classify(p, policy, overrides = {}) {
  const key = p.isin || p.symbol;
  if (overrides[key]) return overrides[key];
  if (policy?.employer && p.symbol?.toUpperCase() === policy.employer.toUpperCase()) return "employer";
  if (p.kind === "cash") return "cash";
  // A single company's stock is a stock, whatever its name says ("Target Corp", "Royal Gold",
  // "Mastercard Incorporated"). Only funds and ETFs are read from their names.
  if (p.kind === "stock") return p.country === "IN" ? "india" : "us";
  const t = `${p.symbol} ${p.name} ${p.sector || ""}`.toUpperCase();
  if (/LIQUID|OVERNIGHT|MONEY MARKET|LIQUIDBEES|CASH RESERVE|FDIC|SWEEP/.test(t)) return "cash";
  if (/GOLD|SILVER|\bSGB/.test(t)) return "other";
  if (/TARGET|FREEDOM 20|RETIREMENT 20|LIFECYCLE|LIFEPATH|LPATH|TRGT|BALANCED|HYBRID|ALLOCATION|MULTI ASSET|\b20[2-7][05]\b/.test(t)) return "mixed";
  const incomeFund = /INCOME FUND/.test(t) && !/EQUITY|DIVIDEND|STOCK/.test(t); // "Equity Income Fund" is stocks
  if (incomeFund || /STABLE VALUE|BOND|\bBD\b|\bAGG\b|TREASUR|TREAS\b|FIXED INC|GILT|DEBT|CORPORATE BOND|BANKING (&|AND) PSU|SHORT TERM|SHORT DURATION|DURATION|\bBND\b|\bTIPS\b|CREDIT RISK|PIMCO TOTAL RETURN|TOTAL RETURN BOND/.test(t)) return "bond";
  if (p.country === "IN") {
    if (/\bUS\b|NASDAQ|S&P 500|FEEDER|OVERSEAS|INTERNATIONAL|GLOBAL|MON100|^N100|MAFANG|HNGSNG|FOF/.test(t)) return "intl";
    return "india";
  }
  if (/INDIA|\bINDA\b|\bEPI\b|\bSMIN\b|\bINDY\b/.test(t)) return "india";
  if (/INTL|INTERNATIONAL|INTERNATL|INTERNTL|EX[- ]?US|EMERGING|DEVELOPED|\bWORLD|GLOBAL|EUROPE|PACIFIC|ACWI|VXUS|IXUS|\bVEA\b|\bVWO\b|\bEFA\b|\bEEM\b/.test(t)) return "intl";
  return "us";
}

// Account type from Fidelity's account name.
export function accountType(name) {
  const n = String(name).toUpperCase();
  if (/BROKERAGELINK|401\s*\(?K\)?|403\s*\(?B\)?|SAVINGS PLAN|RETIREMENT PLAN/.test(n)) return "401k";
  if (/ROTH/.test(n)) return "roth";
  if (/IRA|ROLLOVER|SEP/.test(n)) return "ira";
  if (/HSA|HEALTH SAVINGS/.test(n)) return "hsa";
  if (/YOUTH|CUSTODIAL|UTMA|UGMA/.test(n)) return "youth";
  if (/ESPP|STOCK PLAN|STOCK PURCHASE/.test(n)) return "espp";
  if (/COIN|MUTUAL FUNDS/.test(n)) return "mf";
  if (/ZERODHA/.test(n)) return "demat";
  return "taxable";
}
export const ACCOUNT_TYPES = { youth: "Youth / custodial", "401k": "401(k)", roth: "Roth IRA", ira: "IRA", hsa: "HSA", espp: "ESPP", taxable: "Taxable", demat: "Demat", mf: "Mutual funds" };
