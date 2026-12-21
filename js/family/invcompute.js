// Investments: every number on the Investments tab, computed from the saved holdings, the
// latest prices (the Sunday routine, Mode P) and the policy. AI reads, code computes.
import { CLASSES, classify } from "./invparse.js";

const ageOn = (birthYear, today) => +today.slice(0, 4) - birthYear;

// A starting policy, until they approve their own: bonds grow with age, the rest stays stocks.
// US stocks include employer stock; the employer row is only its cap (target 0, not part of the 100).
// India starts from where you are today (how much to keep in rupees is your call, not a formula).
export function suggestedPolicy(cfg, today, H = null, fx = null) {
  const me = (cfg?.finance?.retirement?.people || []).find((p) => p.id === "lokesh");
  const age = me?.birthYear ? ageOn(me.birthYear, today) : 45;
  const bond = Math.min(40, Math.max(10, Math.round((age - 30) / 5) * 5));
  let india = 12;
  if (H?.positions?.length && fx) {
    const usdOf = (p) => (p.currency === "INR" ? p.value / fx : p.value), all = H.positions.reduce((t, p) => t + usdOf(p), 0);
    if (all) india = Math.round(H.positions.filter((p) => p.country === "IN").reduce((t, p) => t + usdOf(p), 0) / all * 100);
  }
  const cash = 3, intl = 15, us = 100 - bond - cash - india - intl;
  const band = (t, w) => ({ target: t, min: Math.max(0, t - w), max: t + w });
  return {
    status: "suggested", employer: "", usTaxpayer: true,
    targets: [
      { class: "us", ...band(us, 5) }, { class: "intl", ...band(intl, 5) }, { class: "india", ...band(india, india < 5 ? 3 : 4) },
      { class: "bond", ...band(bond, 5) }, { class: "cash", target: cash, min: 2, max: 6 },
      { class: "employer", target: 0, min: 0, max: 10 }, { class: "mixed", target: 0, min: 0, max: 100 }, { class: "other", target: 0, min: 0, max: 5 },
    ],
    rules: { maxSingleStock: 10, indiaMin: Math.max(0, india - (india < 5 ? 3 : 4)), indiaMax: india + (india < 5 ? 3 : 8) },
  };
}

// The newest price for a holding: the routine's (if newer than the upload), else the file's.
function priced(p, prices) {
  const q = prices?.prices?.[p.isin] || prices?.prices?.[p.symbol];
  if (q && q.price != null && q.date && q.date > (p.asOf || "") && p.kind !== "cash" && p.quantity && (!q.currency || q.currency === p.currency)) return { ...p, price: q.price, value: Math.round(q.price * p.quantity * 100) / 100, priceDate: q.date };
  return { ...p, priceDate: p.asOf };
}

export function fxOf(D) {
  const a = D.invPrices?.fx, b = D.inv?.fx;
  const best = [a, b].filter((x) => x?.usdInr).sort((x, y) => ((x.date || "") < (y.date || "") ? 1 : -1))[0];
  return best || null;
}

// The policy the dashboard measures against: the approved one, else a fresh suggestion from
// today's holdings (a saved suggestion would freeze, e.g. an India target from the first upload),
// keeping the employer ticker and tax setting already chosen.
export function currentPolicy(D, today, rate = fxOf(D)?.usdInr) {
  const P = D.invPolicy;
  if (P?.status === "approved" && P.targets) return P;
  return { ...suggestedPolicy(D.config, today, D.inv, rate), ...(P?.employer ? { employer: P.employer } : {}), ...(P?.usTaxpayer === false ? { usTaxpayer: false } : {}) };
}

// The mix by kind, against the policy. Employer stock is a US stock: it counts inside "US stocks"
// (the policy's US range includes it) and shows again beneath it, against its own cap.
export const notEmployer = (t) => t.class !== "employer";
export function mixRows(by, T, policy, withTargets) {
  const amt = (k) => (k === "us" ? (by.us || 0) + (by.employer || 0) : by[k] || 0), D = T || 1;
  const order = ["us", "employer", ...CLASSES.map(([k]) => k).filter((k) => k !== "us" && k !== "employer")];
  const label = Object.fromEntries(CLASSES);
  return order.map((k) => {
    const v = amt(k), pct = v / D * 100, t = withTargets ? (policy.targets || []).find((x) => x.class === k) || null : null;
    const status = !t ? "none" : pct > t.max + 0.05 ? "over" : pct < t.min - 0.05 ? "under" : "ok";
    return { cls: k, label: k === "employer" ? `of which ${policy.employer || "employer stock"}` : k === "us" && v && by.employer ? `US stocks (incl. ${policy.employer || "employer"})` : label[k],
      name: k === "employer" ? `Employer stock${policy.employer ? ` (${policy.employer})` : ""}` : label[k], pct, value: v, amt: v, target: t, status, ...(k === "employer" ? { within: "us" } : {}) };
  });
}

export function computeInvest(D, today) {
  const H = D.inv, cfg = D.config;
  if (!H?.positions?.length) return null;
  const fx = fxOf(D), rate = fx?.usdInr || null;
  const policy = currentPolicy(D, today, rate);
  const nameCount = (H.accounts || []).reduce((o, a) => ((o[`${a.broker}:${a.name}`] = (o[`${a.broker}:${a.name}`] || 0) + 1), o), {});
  const accts = Object.fromEntries((H.accounts || []).map((a) => [a.key, a.last4 && nameCount[`${a.broker}:${a.name}`] > 1 ? { ...a, name: `${a.name} ··${a.last4}` } : a]));
  const pos = H.positions.map((p0) => {
    const p = priced(p0, D.invPrices);
    const cls = classify(p, policy, H.classOverrides || {});
    const usd = p.currency === "INR" ? (rate ? p.value / rate : null) : p.value;
    const costUsd = p.cost == null ? null : p.currency === "INR" ? (rate ? p.cost / rate : null) : p.cost;
    return { ...p, cls, usd, costUsd, acct: accts[p.account] || { key: p.account, name: p.account, owner: "lokesh", type: "taxable" } };
  });
  const sum = (list, k) => list.reduce((t, p) => t + (p[k] || 0), 0);
  const us = pos.filter((p) => p.country === "US"), ind = pos.filter((p) => p.country === "IN");
  const side = (list, cur) => {
    const value = sum(list, cur === "INR" ? "value" : "usd"), withCost = list.filter((p) => p.cost != null);
    const cost = withCost.length ? sum(withCost, cur === "INR" ? "cost" : "costUsd") : null;
    const valueWithCost = sum(withCost, cur === "INR" ? "value" : "usd");
    // costAll: lines with no cost basis (cash, fractional units) count at today's value, so money
    // moving into them reads as new money in the growth figures, not as a gain.
    return { value, cost, costAll: (cost || 0) + (value - valueWithCost), gain: cost != null ? valueWithCost - cost : null, gainPct: cost ? (valueWithCost - cost) / cost * 100 : null, count: list.length };
  };
  const total = { usd: sum(pos, "usd"), inr: rate ? sum(pos, "usd") * rate : null };
  // Target-date funds, looked through to what's inside (typed from the fact sheet, or the routine's)
  const LT = {};
  for (const src of [D.invPrices?.lookThrough || {}, H.lookThrough || {}]) for (const [k, v] of Object.entries(src)) if (!LT[k] || (v.asOf || "") >= (LT[k].asOf || "")) LT[k] = v;
  const ltOf = (p) => LT[p.isin || p.symbol] || null;
  const combined = side(pos, "USD");
  const T = total.usd || 1;

  // mix vs policy
  const byClass = Object.fromEntries(CLASSES.map(([k]) => [k, 0]));
  for (const p of pos) {
    const lt = p.cls === "mixed" ? ltOf(p) : null;
    if (lt) for (const k of ["us", "intl", "bond", "cash", "other"]) byClass[k] += (p.usd || 0) * (lt[k] || 0) / 100;
    else byClass[p.cls] += p.usd || 0;
  }
  const lookedThrough = pos.filter((p) => p.cls === "mixed" && ltOf(p)).reduce((t, p) => t + (p.usd || 0), 0);
  const mix = mixRows(byClass, T, policy, true).filter((m) => m.value > 0 || (m.target && m.target.target > 0));

  // holdings: the same thing in several accounts counts once
  const merged = new Map();
  const inBasket = (p) => p.acct.managed && p.kind === "stock" && p.cls !== "employer";
  for (const p of pos) {
    const basket = inBasket(p), k = basket ? `managed:${p.acct.key}` : p.isin || `${p.currency}:${p.symbol}`;
    const m = merged.get(k) || (basket ? { key: k, basket: true, symbol: "Fidelity managed", name: "FidFolios · direct indexing", kind: "basket", cls: "us", currency: p.currency, country: p.country, value: 0, usd: 0, cost: 0, costKnown: true, accounts: [], n: 0, r1w: 0, r1u: 0 }
      : { key: k, symbol: p.symbol, name: p.name, kind: p.kind, cls: p.cls, currency: p.currency, country: p.country, value: 0, usd: 0, cost: 0, costKnown: true, accounts: [], r1y: p.r1y ?? null, r3y: p.r3y ?? null, r5y: p.r5y ?? null });
    if (basket) { m.n++; if (p.r1y != null && p.usd) { m.r1w += p.usd / (1 + p.r1y / 100); m.r1u += p.usd; } }
    m.value += p.value; m.usd += p.usd || 0; if (p.cost == null) m.costKnown = false; else m.cost += p.cost;
    if (!m.accounts.includes(p.acct.name)) m.accounts.push(p.acct.name);
    merged.set(k, m);
  }
  const holdings = [...merged.values()].map((m) => ({ ...m, ...(m.basket ? { name: `FidFolios · ${m.n} stocks, managed by Fidelity`, r1y: m.r1w ? (m.r1u / m.r1w - 1) * 100 : null } : {}), share: m.usd / T * 100, gainPct: m.costKnown && m.cost ? (m.value - m.cost) / m.cost * 100 : null })).sort((a, b) => b.usd - a.usd);

  // The managed portfolio, judged against an S&P 500 index fund in the same file (same dates)
  const bpos = pos.filter(inBasket);
  const ref = pos.find((p) => /500 INDEX|S&P 500/i.test(p.name) && p.r1y != null && p.kind !== "stock");
  // Buy-and-hold return of today's basket: each stock's value n years ago is today's value / (1+r)^n,
  // so winners aren't over-weighted by today's prices. r3y and r5y are per-year rates.
  const wavg = (k, n) => { const w = bpos.filter((p) => p[k] != null && p.usd); if (!w.length) return null;
    const now = w.reduce((t, p) => t + p.usd, 0), then = w.reduce((t, p) => t + p.usd / (1 + p[k] / 100) ** n, 0);
    return then ? ((now / then) ** (1 / n) - 1) * 100 : null; };
  const managed = bpos.length ? (() => { const value = sum(bpos, "usd"), wc = bpos.filter((p) => p.costUsd != null), cost = sum(wc, "costUsd"), vwc = sum(wc, "usd");
    const top = [...bpos].sort((a, b) => b.usd - a.usd)[0];
    // Against the money put in, typed by the owner: in a direct-indexing account the cost basis
    // isn't what went in, because each harvested loss (sell below cost, buy a similar stock) lowers
    // it without any money leaving, and the fee comes out of the account.
    const macc = [...new Map(bpos.map((p) => [p.acct.key, p.acct])).values()], yr = today.slice(0, 4);
    const acctValue = pos.filter((p) => macc.some((a) => a.key === p.acct.key)).reduce((t, p) => t + (p.usd || 0), 0);
    const invested = macc.every((a) => a.invested > 0) ? macc.reduce((t, a) => t + a.invested, 0) : null;
    const harvested = macc.some((a) => a.harvested?.[yr] != null) ? macc.reduce((t, a) => t + (a.harvested?.[yr] || 0), 0) : null;
    return { value, cost, gain: vwc - cost, gainPct: cost ? (vwc - cost) / cost * 100 : null, count: bpos.length, keys: macc.map((a) => a.key), acctValue, invested, year: yr, harvested,
      vsIn: invested ? acctValue - invested : null, vsInPct: invested ? (acctValue - invested) / invested * 100 : null, accounts: [...new Set(bpos.map((p) => p.acct.name))], r1y: wavg("r1y", 1), r3y: wavg("r3y", 3), r5y: wavg("r5y", 5),
      ref: ref ? { name: ref.name, symbol: ref.symbol, r1y: ref.r1y, r3y: ref.r3y ?? null, r5y: ref.r5y ?? null } : null, feePct: 0.4, feeYear: value * 0.004, top: { symbol: top.symbol, pct: top.usd / value * 100 } }; })() : null;

  // Target-date funds: what's inside, and whether the year fits the retirement date
  const me = (cfg?.finance?.retirement?.people || []).find((x) => x.id === "lokesh"), retireYear = me?.birthYear && cfg.finance.retirement.retireAge ? me.birthYear + cfg.finance.retirement.retireAge : null;
  const targetDate = holdings.filter((h) => h.cls === "mixed").map((h) => { const p = pos.find((x) => (x.isin || x.symbol) === h.key || `${x.currency}:${x.symbol}` === h.key) || {};
    const year = +((h.name.match(/\b(20[2-7]\d)\b/) || [])[1]) || null, lt = ltOf(p);
    return { ...h, year, lt, retireYear, yearGap: year && retireYear ? year - retireYear : null, stocksPct: lt ? (lt.us || 0) + (lt.intl || 0) : null }; });

  // accounts
  const accounts = Object.values(pos.reduce((o, p) => { const a = (o[p.acct.key] ||= { ...p.acct, usd: 0, inr: 0, currency: p.currency, asOf: p.asOf }); a.usd += p.usd || 0; if (p.currency === "INR") a.inr += p.value; if ((p.asOf || "") < (a.asOf || "")) a.asOf = p.asOf; return o; }, {}))
    .map((a) => ({ ...a, share: a.usd / T * 100 })).sort((a, b) => b.usd - a.usd);

  // checks: the policy's rules, then housekeeping
  const R = policy.rules || {}, rules = [], house = [];
  const singles = holdings.filter((h) => (h.kind === "stock" || h.cls === "employer") && h.share > (R.maxSingleStock ?? 10));
  rules.push(singles.length
    ? { level: "stop", title: `No single stock above ${R.maxSingleStock ?? 10}%`, text: singles.map((h) => `${h.symbol} is ${h.share.toFixed(0)}%`).join(" · ") }
    : { level: "ok", title: `No single stock above ${R.maxSingleStock ?? 10}%`, text: holdings.find((h) => h.kind === "stock") ? `Largest: ${holdings.find((h) => h.kind === "stock").symbol} ${holdings.find((h) => h.kind === "stock").share.toFixed(1)}%` : "No single stocks." });
  const inPct = side(ind, "USD").value / T * 100;
  if (R.indiaMin != null || R.indiaMax != null) rules.push(!ind.length && !H.sources?.zerodha ? { level: "info", title: `India between ${R.indiaMin ?? 0}% and ${R.indiaMax ?? 100}%`, text: "Checked once the Zerodha holdings are uploaded." }
    : { level: rate == null ? "info" : inPct < (R.indiaMin ?? 0) || inPct > (R.indiaMax ?? 100) ? "warn" : "ok", title: `India between ${R.indiaMin ?? 0}% and ${R.indiaMax ?? 100}%`, text: rate == null ? "Needs the ₹/$ rate." : `${inPct.toFixed(0)}%.` });
  const off = mix.filter((m) => m.status === "over" || m.status === "under");
  rules.push(off.length ? { level: "warn", title: "Every kind of investment inside its range", text: off.map((m) => `${m.name} ${m.pct.toFixed(0)}% (${m.target.min}–${m.target.max})`).join(" · ") } : { level: "ok", title: "Every kind of investment inside its range", text: "Nothing to rebalance." });
  // Each account by its own upload date (two Fidelity logins are uploaded separately).
  const stale = accounts.filter((a) => a.asOf && (Date.parse(today) - Date.parse(a.asOf)) / 86400000 > 35);
  if (stale.length) house.push({ level: "warn", title: `${stale.length === 1 ? "An account's" : `${stale.length} accounts'`} holdings are over a month old`, text: `${stale.map((a) => `${a.name} (${Math.round((Date.parse(today) - Date.parse(a.asOf)) / 86400000)} days)`).join(", ")}: upload this month's file on Update holdings.` });
  // Indian mutual funds and Indian ETFs are both pooled funds: usually PFICs for US taxpayers.
  // Individual Indian company shares are not.
  const pfic = pos.filter((p) => p.country === "IN" && (p.kind === "mf" || p.kind === "etf"));
  if (policy.usTaxpayer !== false && pfic.length)
    house.push({ level: "warn", title: "Indian funds and ETFs held by US taxpayers", text: `${pfic.length} holding${pfic.length === 1 ? "" : "s"} (${pfic.slice(0, 4).map((p) => p.symbol).join(", ")}${pfic.length > 4 ? "…" : ""}) are Indian-domiciled funds, usually PFICs for US tax (Form 8621 each year). Individual Indian company shares aren't. Confirm with a cross-border tax adviser.` });
  const inUsd = side(ind, "USD").value;
  if (policy.usTaxpayer !== false && inUsd > 10000)
    house.push({ level: "info", title: "FBAR / FATCA", text: "Indian accounts total over $10,000: FinCEN 114 (FBAR) is due April 15; check Form 8938 too." });
  if (!rate) house.push({ level: "warn", title: "No ₹/$ rate yet", text: "Add it on Update holdings so India counts in the totals." });

  // growth since an earlier snapshot, against the benchmarks (when the routine has priced them)
  const growth = growthFrom(D.invSnapshots?.snapshots || [], policy, today);

  const tdNoMix = targetDate.filter((t) => !t.lt);
  if (tdNoMix.length) house.push({ level: "warn", title: "Target-date fund without its mix", text: `${tdNoMix.map((t) => t.name).join(", ")}: add today's stock/bond split from the fund's fact sheet (Update holdings), so the mix above counts it properly.` });
  return { policy, fx, rate, pos, inBasket, ltOf, total, combined, us: side(us, "USD"), india: { ...side(ind, "INR"), usd: side(ind, "USD").value }, mix, holdings, accounts, rules, house, growth, inPct, managed, targetDate, lookedThrough };
}

// What gets frozen each time (holdings saved, or new prices): totals, the benchmark levels, and a
// growth index per side, chained from the snapshot before.
//
// Growth is the same holdings revalued: the quantities held at the last snapshot, at today's
// prices, plus the dividends they paid meanwhile (Fidelity's estimated annual income, for the days
// between). Money added, holdings bought or sold, reinvested dividends and tax-loss swaps change
// the quantities, not the growth, because each period starts from the quantities held at its start.
// Collective trusts and target-date funds keep their dividends inside the price, so they need none.
const holdOf = (C) => C.pos.filter((p) => p.quantity && p.price != null).map((p) => [`${p.account}|${p.isin || p.symbol}`, p.country === "IN" ? "in" : "us", p.quantity, p.price, p.income || 0, C.inBasket?.(p) ? 1 : 0]);
function chain(prev, C, today) {
  const idx0 = prev?.idx, h0 = prev?.hold;
  if (!idx0 || !h0) return { all: 1, us: 1, in: 1, inUsd: 1, m: 1 };
  const now = new Map(holdOf(C).map((e) => [e[0], e]));
  const days = Math.max(0, (Date.parse(today) - Date.parse(prev.date)) / 86400000), fx0 = prev.fx || C.rate || 1, fx1 = C.rate || fx0;
  const t = { us: [0, 0], in: [0, 0], m: [0, 0] };
  for (const [k, side, q, p0, inc, m] of h0) {
    const e = now.get(k); if (!e) continue; // sold since: no end price to measure it by
    const a = q * p0, b = q * e[3] + inc * days / 365;
    t[side][0] += a; t[side][1] += b; if (m) { t.m[0] += a; t.m[1] += b; }
  }
  const g = ([a, b]) => (a > 0 ? b / a : 1);
  const all = t.us[0] + t.in[0] / fx0 > 0 ? (t.us[1] + t.in[1] / fx1) / (t.us[0] + t.in[0] / fx0) : 1;
  const inUsd = t.in[0] > 0 ? (t.in[1] / fx1) / (t.in[0] / fx0) : 1;
  return { all: idx0.all * all, us: idx0.us * g(t.us), in: idx0.in * g(t.in), inUsd: idx0.inUsd * inUsd, m: (idx0.m ?? 1) * g(t.m) };
}
export function snapshotOf(C, D, today, prev) {
  const b = D.invPrices?.benchmarks || {};
  return { date: today, fx: C.rate, totalUsd: Math.round(C.combined.value), costUsd: Math.round(C.combined.costAll),
    us: { value: Math.round(C.us.value), cost: Math.round(C.us.costAll) },
    india: { value: Math.round(C.india.value), cost: Math.round(C.india.costAll) },
    // the managed account: with the money put in typed, account value against it (flows = new money)
    ...(C.managed ? { managed: C.managed.invested ? { value: Math.round(C.managed.acctValue), cost: Math.round(C.managed.invested), basis: "in" } : { value: Math.round(C.managed.value), cost: Math.round(C.managed.cost) } } : {}),
    bench: Object.fromEntries(Object.entries(b).filter(([, v]) => v?.level != null).map(([k, v]) => [k, v.level])),
    idx: chain(prev, C, today), hold: holdOf(C) };
}
// Adds today's snapshot (replacing one already taken today, or `drop`), chained from the one
// before. Only the newest two keep their holdings: enough to chain the next one, or to redo today's.
export function withSnapshot(list, C, D, today, drop) {
  const rest = (list || []).filter((x) => x.date !== today && x.date !== drop).sort((a, b) => (a.date < b.date ? -1 : 1));
  const all = [...rest, snapshotOf(C, D, today, rest.at(-1))];
  return all.map((x, i) => (i < all.length - 2 && x.hold ? (({ hold, ...y }) => y)(x) : x));
}

// Growth from the first snapshot of the year (or the first ever) to the newest, from the chained
// indexes (see above), against benchmark levels chained the same way by the routine (total return).
// Benchmarks: US = the policy's US mix of index levels; India = Nifty 50 TRI in ₹; combined =
// both, weighted by your US/India split at the start, India converted to dollars.
export function growthFrom(snaps, policy, today) {
  const all = [...snaps].sort((a, b) => (a.date < b.date ? -1 : 1));
  // Only snapshots with benchmark levels and a growth index can be compared.
  const s = all.filter((x) => x.idx && x.bench && Object.keys(x.bench).length);
  if (s.length < 2) return { ready: false, since: s[0]?.date || all[0]?.date || null };
  const end = s.at(-1), jan = `${today.slice(0, 4)}-01-01`;
  const before = s.filter((x) => x.date <= jan), start = before.length ? before.at(-1) : s[0];
  if (start === end) return { ready: false, since: s[0].date };
  const gi = (k, a = start, z = end) => (a.idx?.[k] && z.idx?.[k] != null ? (z.idx[k] / a.idx[k] - 1) * 100 : null);
  const dietz = (a, b) => {
    if (!a?.value || b?.value == null) return null;
    const flow = a.cost != null && b.cost != null ? b.cost - a.cost : 0;
    return (b.value - a.value - flow) / (a.value + flow / 2) * 100;
  };
  const r = (k, a = start, z = end) => (a.bench?.[k] && z.bench?.[k] ? (z.bench[k] / a.bench[k] - 1) * 100 : null);
  const t = Object.fromEntries((policy.targets || []).map((x) => [x.class, x.target]));
  const parts = [["us_total", (t.us || 0) + (t.mixed || 0)] /* US stocks include employer stock */, ["intl", t.intl || 0], ["us_bonds", t.bond || 0]].filter(([, w]) => w > 0);
  const wsum = parts.reduce((a, [, w]) => a + w, 0);
  const usB = parts.every(([k]) => r(k) != null) && wsum ? parts.reduce((a, [k, w]) => a + r(k) * w / wsum, 0) : null;
  const inB = r("nifty50_tri"), fxMove = start.fx && end.fx ? (start.fx / end.fx - 1) * 100 : null;
  const inBusd = inB != null && fxMove != null ? ((1 + inB / 100) * (1 + fxMove / 100) - 1) * 100 : null;
  const wIn = start.totalUsd ? (start.india.value / (start.fx || 1)) / start.totalUsd : 0;
  const comB = usB != null && inBusd != null ? (1 - wIn) * usB + wIn * inBusd : null;
  // The managed account: against the money put in when both ends have it (the true account
  // return, harvesting swaps included); else the basket's chained index.
  const mBasis = end.managed?.basis === "in";
  const mStart = s.find((x) => x.managed && x.date >= start.date && (mBasis ? x.managed.basis === "in" : true)) || null;
  const managed = mStart && end.managed && mStart !== end ? { from: mStart.date, you: mBasis ? dietz(mStart.managed, end.managed) : gi("m", mStart), bench: r("us_total", mStart) } : null;
  return { ready: true, from: start.date, to: end.date, managed,
    us: { you: gi("us"), bench: usB }, india: { you: gi("in"), bench: inB, youUsd: gi("inUsd"), benchUsd: inBusd, fxMove },
    combined: { you: gi("all"), bench: comB } };
}
