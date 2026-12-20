// Investments: every number on the Investments tab, computed from the saved holdings, the
// latest prices (the Sunday routine, Mode P) and the policy. AI reads, code computes.
import { CLASSES, classify } from "./invparse.js";

const ageOn = (birthYear, today) => +today.slice(0, 4) - birthYear;

// A starting policy, until they approve their own: bonds grow with age, the rest stays stocks.
export function suggestedPolicy(cfg, today) {
  const me = (cfg?.finance?.retirement?.people || []).find((p) => p.id === "lokesh");
  const age = me?.birthYear ? ageOn(me.birthYear, today) : 45;
  const bond = Math.min(40, Math.max(10, Math.round((age - 30) / 5) * 5));
  const cash = 3, india = 12, intl = 15, us = 100 - bond - cash - india - intl;
  const band = (t, w) => ({ target: t, min: Math.max(0, t - w), max: t + w });
  return {
    status: "suggested", employer: "", usTaxpayer: true,
    targets: [
      { class: "us", ...band(us, 5) }, { class: "intl", ...band(intl, 5) }, { class: "india", ...band(india, 4) },
      { class: "bond", ...band(bond, 5) }, { class: "cash", target: cash, min: 2, max: 6 },
      { class: "employer", target: 0, min: 0, max: 10 }, { class: "mixed", target: 0, min: 0, max: 100 }, { class: "other", target: 0, min: 0, max: 5 },
    ],
    rules: { maxSingleStock: 10, indiaMin: 8, indiaMax: 20 },
  };
}

// The newest price for a holding: the routine's (if newer than the upload), else the file's.
function priced(p, prices) {
  const q = prices?.prices?.[p.isin] || prices?.prices?.[p.symbol];
  if (q && q.price != null && q.date && q.date > (p.asOf || "") && p.kind !== "cash") return { ...p, price: q.price, value: Math.round(q.price * p.quantity * 100) / 100, priceDate: q.date };
  return { ...p, priceDate: p.asOf };
}

export function fxOf(D) {
  const a = D.invPrices?.fx, b = D.inv?.fx;
  const best = [a, b].filter((x) => x?.usdInr).sort((x, y) => ((x.date || "") < (y.date || "") ? 1 : -1))[0];
  return best || null;
}

export function computeInvest(D, today) {
  const H = D.inv, cfg = D.config;
  if (!H?.positions?.length) return null;
  const policy = D.invPolicy || suggestedPolicy(cfg, today);
  const fx = fxOf(D), rate = fx?.usdInr || null;
  const accts = Object.fromEntries((H.accounts || []).map((a) => [a.key, a]));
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
    return { value, cost, gain: cost != null ? valueWithCost - cost : null, gainPct: cost ? (valueWithCost - cost) / cost * 100 : null, count: list.length };
  };
  const total = { usd: sum(pos, "usd"), inr: rate ? sum(pos, "usd") * rate : null };
  const combined = side(pos, "USD");
  const T = total.usd || 1;

  // mix vs policy
  const byClass = Object.fromEntries(CLASSES.map(([k]) => [k, 0]));
  for (const p of pos) byClass[p.cls] += p.usd || 0;
  const mix = CLASSES.map(([k, label]) => {
    const pct = byClass[k] / T * 100, t = (policy.targets || []).find((x) => x.class === k);
    const status = !t ? "none" : pct > t.max + 0.05 ? "over" : pct < t.min - 0.05 ? "under" : "ok";
    return { cls: k, label, pct, value: byClass[k], target: t || null, status };
  }).filter((m) => m.value > 0 || (m.target && m.target.target > 0));

  // holdings: the same thing in several accounts counts once
  const merged = new Map();
  for (const p of pos) {
    const k = p.isin || `${p.currency}:${p.symbol}`;
    const m = merged.get(k) || { key: k, symbol: p.symbol, name: p.name, kind: p.kind, cls: p.cls, currency: p.currency, country: p.country, value: 0, usd: 0, cost: 0, costKnown: true, accounts: [] };
    m.value += p.value; m.usd += p.usd || 0; if (p.cost == null) m.costKnown = false; else m.cost += p.cost;
    if (!m.accounts.includes(p.acct.name)) m.accounts.push(p.acct.name);
    merged.set(k, m);
  }
  const holdings = [...merged.values()].map((m) => ({ ...m, share: m.usd / T * 100, gainPct: m.costKnown && m.cost ? (m.value - m.cost) / m.cost * 100 : null })).sort((a, b) => b.usd - a.usd);

  // accounts
  const accounts = Object.values(pos.reduce((o, p) => { const a = (o[p.acct.key] ||= { ...p.acct, usd: 0, inr: 0, currency: p.currency }); a.usd += p.usd || 0; if (p.currency === "INR") a.inr += p.value; return o; }, {}))
    .map((a) => ({ ...a, share: a.usd / T * 100 })).sort((a, b) => b.usd - a.usd);

  // checks: the policy's rules, then housekeeping
  const R = policy.rules || {}, rules = [], house = [];
  const singles = holdings.filter((h) => (h.kind === "stock" || h.cls === "employer") && h.share > (R.maxSingleStock ?? 10));
  rules.push(singles.length
    ? { level: "stop", title: `No single stock above ${R.maxSingleStock ?? 10}%`, text: singles.map((h) => `${h.symbol} is ${h.share.toFixed(0)}%`).join(" · ") }
    : { level: "ok", title: `No single stock above ${R.maxSingleStock ?? 10}%`, text: holdings.find((h) => h.kind === "stock") ? `Largest: ${holdings.find((h) => h.kind === "stock").symbol} ${holdings.find((h) => h.kind === "stock").share.toFixed(1)}%` : "No single stocks." });
  const inPct = side(ind, "USD").value / T * 100;
  if (R.indiaMin != null || R.indiaMax != null) rules.push({ level: rate == null ? "info" : inPct < (R.indiaMin ?? 0) || inPct > (R.indiaMax ?? 100) ? "warn" : "ok", title: `India between ${R.indiaMin ?? 0}% and ${R.indiaMax ?? 100}%`, text: rate == null ? "Needs the ₹/$ rate." : `${inPct.toFixed(0)}%.` });
  const off = mix.filter((m) => m.status === "over" || m.status === "under");
  rules.push(off.length ? { level: "warn", title: "Every kind of investment inside its range", text: off.map((m) => `${m.label} ${m.pct.toFixed(0)}% (${m.target.min}–${m.target.max})`).join(" · ") } : { level: "ok", title: "Every kind of investment inside its range", text: "Nothing to rebalance." });
  for (const [b, label] of [["fidelity", "Fidelity"], ["zerodha", "Zerodha"]]) {
    const s = H.sources?.[b];
    if (!s) continue;
    const age = Math.round((Date.parse(today) - Date.parse(s.asOf)) / 86400000);
    if (age > 35) house.push({ level: "warn", title: `${label} holdings are ${age} days old`, text: "Upload this month's file on Update holdings." });
  }
  if (policy.usTaxpayer !== false && pos.some((p) => p.country === "IN" && p.kind === "mf"))
    house.push({ level: "warn", title: "Indian mutual funds held by US taxpayers", text: "These are usually PFICs for US tax (Form 8621). Confirm the reporting with a cross-border tax adviser." });
  const inUsd = side(ind, "USD").value;
  if (policy.usTaxpayer !== false && inUsd > 10000)
    house.push({ level: "info", title: "FBAR / FATCA", text: "Indian accounts total over $10,000: FinCEN 114 (FBAR) is due April 15; check Form 8938 too." });
  if (!rate) house.push({ level: "warn", title: "No ₹/$ rate yet", text: "Add it on Update holdings so India counts in the totals." });

  // growth since an earlier snapshot, against the benchmarks (when the routine has priced them)
  const growth = growthFrom(D.invSnapshots?.snapshots || [], policy, today);

  return { policy, fx, rate, pos, total, combined, us: side(us, "USD"), india: { ...side(ind, "INR"), usd: side(ind, "USD").value }, mix, holdings, accounts, rules, house, growth, inPct };
}

// What gets frozen each time (holdings saved, or new prices): totals and the benchmark levels.
export function snapshotOf(C, D, today) {
  const b = D.invPrices?.benchmarks || {};
  return { date: today, fx: C.rate, totalUsd: Math.round(C.combined.value), costUsd: C.combined.cost != null ? Math.round(C.combined.cost) : null,
    us: { value: Math.round(C.us.value), cost: C.us.cost != null ? Math.round(C.us.cost) : null },
    india: { value: Math.round(C.india.value), cost: C.india.cost != null ? Math.round(C.india.cost) : null },
    bench: Object.fromEntries(Object.entries(b).filter(([, v]) => v?.level != null).map(([k, v]) => [k, v.level])) };
}

// Growth from the first snapshot of the year (or the first ever) to the newest. New money is
// the change in cost (what was bought), so deposits don't count as growth (Modified Dietz).
// Benchmarks: US = the policy's US mix of index levels; India = Nifty 50 TRI in ₹; combined =
// both, weighted by your US/India split at the start, India converted to dollars.
export function growthFrom(snaps, policy, today) {
  const s = [...snaps].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (s.length < 2) return { ready: false, since: s[0]?.date || null };
  const end = s.at(-1), jan = `${today.slice(0, 4)}-01-01`;
  const before = s.filter((x) => x.date <= jan), start = before.length ? before.at(-1) : s[0];
  if (start === end) return { ready: false, since: s[0].date };
  const dietz = (a, b) => {
    if (!a?.value || b?.value == null) return null;
    const flow = a.cost != null && b.cost != null ? b.cost - a.cost : 0;
    return (b.value - a.value - flow) / (a.value + flow / 2) * 100;
  };
  const r = (k) => (start.bench?.[k] && end.bench?.[k] ? (end.bench[k] / start.bench[k] - 1) * 100 : null);
  const t = Object.fromEntries((policy.targets || []).map((x) => [x.class, x.target]));
  const parts = [["us_total", (t.us || 0) + (t.employer || 0) + (t.mixed || 0)], ["intl", t.intl || 0], ["us_bonds", t.bond || 0]].filter(([, w]) => w > 0);
  const wsum = parts.reduce((a, [, w]) => a + w, 0);
  const usB = parts.every(([k]) => r(k) != null) && wsum ? parts.reduce((a, [k, w]) => a + r(k) * w / wsum, 0) : null;
  const inB = r("nifty50_tri"), fxMove = start.fx && end.fx ? (start.fx / end.fx - 1) * 100 : null;
  const inBusd = inB != null && fxMove != null ? ((1 + inB / 100) * (1 + fxMove / 100) - 1) * 100 : null;
  const wIn = start.totalUsd ? (start.india.value / (start.fx || 1)) / start.totalUsd : 0;
  const comB = usB != null && inBusd != null ? (1 - wIn) * usB + wIn * inBusd : null;
  const inYouInr = dietz(start.india, end.india);
  const inYouUsd = inYouInr != null && fxMove != null ? ((1 + inYouInr / 100) * (1 + fxMove / 100) - 1) * 100 : null;
  return { ready: true, from: start.date, to: end.date,
    us: { you: dietz(start.us, end.us), bench: usB }, india: { you: inYouInr, bench: inB, youUsd: inYouUsd, benchUsd: inBusd, fxMove },
    combined: { you: dietz({ value: start.totalUsd, cost: start.costUsd }, { value: end.totalUsd, cost: end.costUsd }), bench: comB } };
}
