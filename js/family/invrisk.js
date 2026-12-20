// Investments → Risk review and Research desk: the numbers code works out (never the AI), for
// everything or just the US or India holdings: the mix by kind, concentration, where the money
// can be reached, stress tests, the what-if, the profile that fills the prompts' [brackets], and
// the frozen inputs each research request carries to the routine (Mode I in the Family repo).
import { CLASSES, CLASS_LABEL, ACCOUNT_TYPES } from "./invparse.js";

export const SCOPES = [["all", "Everything"], ["us", "US only"], ["in", "India only"]];
export const SCOPE_LABEL = Object.fromEntries(SCOPES);
const LT = ["us", "intl", "bond", "cash", "other"];
export const RETIREMENT = new Set(["401k", "roth", "ira", "hsa"]);
const inScope = (scope) => (p) => (scope === "us" ? p.country !== "IN" : scope === "in" ? p.country === "IN" : true);
// The same key computeInvest gives a merged holding (the managed basket is one holding).
export const holdingKey = (C, p) => (C.inBasket(p) ? `managed:${p.acct.key}` : p.isin || `${p.currency}:${p.symbol}`);

// History, rounded, applied to today's mix: a guide to size, not a forecast. Returns by kind of
// investment over the period, in each market's own currency, and the rupee against the dollar.
// "Other" (mostly gold) is held flat: gold rose in both periods, so this errs on the cautious side.
export const STRESS = [
  { id: "gfc", name: "2008-style financial crisis", when: "Oct 2007 – Mar 2009, peak to trough",
    r: { us: -55, employer: -55, intl: -60, india: -60, bond: 5, cash: 0, other: 0 }, inrUsd: -20,
    src: "S&P 500 (total return), MSCI ACWI ex-US, Nifty 50, Bloomberg US Aggregate, and the ₹/$ rate over those months, rounded" },
  { id: "rates", name: "2022 rate shock", when: "calendar year 2022",
    r: { us: -19.5, employer: -19.5, intl: -16, india: 5.7, bond: -13, cash: 1.5, other: 0 }, inrUsd: -10,
    src: "CRSP US Total Market, MSCI ACWI ex-US, Nifty 50 TRI, Bloomberg US Aggregate, and the ₹/$ rate in 2022, rounded" },
];

// Every position as pieces by kind of investment (target-date funds looked through), in the
// scope's currency: dollars, or rupees for India only.
export function bucketsOf(C, scope, only) {
  const base = scope === "in" ? "INR" : "USD", out = [];
  for (const p of C.pos.filter(inScope(scope)).filter((p) => !only || only(p))) {
    const amt = base === "INR" ? p.value : p.usd;
    if (!amt) continue;
    const lt = p.cls === "mixed" ? C.ltOf(p) : null, inr = p.currency === "INR", key = holdingKey(C, p);
    if (lt) { for (const k of LT) if (lt[k]) out.push({ cls: k, amt: amt * lt[k] / 100, inr, key, p }); }
    else out.push({ cls: p.cls, amt, inr, key, p });
  }
  return { base, buckets: out };
}
const total = (bs) => bs.reduce((t, b) => t + b.amt, 0);
function mixOf(bs, policy, scope) {
  const T = total(bs) || 1, by = {};
  for (const b of bs) by[b.cls] = (by[b.cls] || 0) + b.amt;
  return CLASSES.map(([k, label]) => {
    const t = scope === "all" ? (policy.targets || []).find((x) => x.class === k) : null, pct = (by[k] || 0) / T * 100;
    return { cls: k, label, amt: by[k] || 0, pct, target: t && t.max < 100 ? t : null, status: !t || t.max >= 100 ? "none" : pct > t.max + 0.05 ? "over" : pct < t.min - 0.05 ? "under" : "ok" };
  }).filter((m) => m.pct >= 0.05 || m.target?.target > 0);
}
// A scenario's change for the whole scope, as % and money, with each kind's part.
function stressOf(bs, s, base) {
  const T = total(bs) || 1;
  let d = 0;
  for (const b of bs) {
    const r = (s.r[b.cls] ?? 0) / 100;
    d += b.amt * (b.inr && base === "USD" ? (1 + r) * (1 + s.inrUsd / 100) - 1 : r);
  }
  return { pct: d / T * 100, amt: d };
}

export function scopeView(C, D, scope) {
  const { base, buckets } = bucketsOf(C, scope), T = total(buckets);
  if (!T) return { scope, base, empty: true };
  const amtOf = (h) => (base === "INR" ? h.value : h.usd);
  const holdings = C.holdings.filter((h) => (scope === "us" ? h.country !== "IN" : scope === "in" ? h.country === "IN" : true) && amtOf(h))
    .map((h) => ({ ...h, amt: amtOf(h), pct: amtOf(h) / T * 100 })).sort((a, b) => b.amt - a.amt);
  const single = holdings.filter((h) => !h.basket && (h.kind === "stock" || h.cls === "employer"));
  const employer = holdings.filter((h) => h.cls === "employer");
  const pos = C.pos.filter(inScope(scope)), amtP = (p) => (base === "INR" ? p.value : p.usd) || 0;
  const share = (f) => pos.filter(f).reduce((t, p) => t + amtP(p), 0) / T * 100;
  const liquidity = [
    { k: "retire", label: "Retirement accounts (401(k), IRA, Roth, HSA)", pct: share((p) => RETIREMENT.has(p.acct.type)), note: "locked until 59½ without a penalty, except Roth contributions" },
    { k: "taxable", label: "US taxable and ESPP", pct: share((p) => p.country !== "IN" && !RETIREMENT.has(p.acct.type)), note: "sell any day; gains taxed" },
    { k: "india", label: "India (Zerodha)", pct: share((p) => p.country === "IN"), note: "sell any day; moving money out of India takes paperwork" },
  ].filter((x) => x.pct > 0.05);
  const stress = STRESS.map((s) => ({ ...s, ...stressOf(buckets, s, base) }));
  const big = employer[0] || single[0];
  if (big && big.pct >= 2) stress.push({ id: "single", name: `${employer[0] ? `Employer stock (${big.symbol})` : big.symbol} falls 40%, alone`, when: "one company's bad year: it has happened to strong companies", pct: -0.4 * big.pct, amt: -0.4 * big.amt, src: "A what-if, not history" });
  const inrShare = buckets.filter((b) => b.inr).reduce((t, b) => t + b.amt, 0) / T * 100;
  if (base === "USD" && inrShare > 0.05) stress.push({ id: "inr", name: "Rupee falls 10% against the dollar", when: "about two years of its long-run slide, at once", pct: -0.1 * inrShare, amt: -0.001 * inrShare * T, src: "A what-if, not history" });
  return {
    scope, base, total: T, totalUsd: base === "INR" ? (C.rate ? T / C.rate : null) : T, totalInr: base === "INR" ? T : C.rate ? T * C.rate : null,
    mix: mixOf(buckets, C.policy, scope), holdings, buckets,
    conc: { count: holdings.length, top10: holdings.slice(0, 10).reduce((t, h) => t + h.pct, 0), largest: single[0] || null, singlePct: single.reduce((t, h) => t + h.pct, 0), employerPct: employer.reduce((t, h) => t + h.pct, 0), basket: holdings.find((h) => h.basket) || null, maxSingle: C.policy.rules?.maxSingleStock ?? 10 },
    liquidity, stress, inrShare,
  };
}

// Try a change before acting: sell part of one holding and put the money into another kind of
// investment. Shows the mix, the largest stock and the 2008-style test before and after, and a
// rough federal tax on the gain (taxable accounts only; nothing inside 401(k)s and IRAs).
export const WI_TO = { all: ["us", "intl", "india", "bond", "cash"], us: ["us", "intl", "bond", "cash"], in: ["india", "bond", "cash", "other"] };
export function whatIf(C, V, w) {
  const h = V.holdings.find((x) => x.key === w.from);
  if (!h) return null;
  const f = Math.min(100, Math.max(0, +w.pct || 0)) / 100, to = WI_TO[V.scope].includes(w.to) ? w.to : WI_TO[V.scope][0];
  const sold = V.buckets.filter((b) => b.key === h.key).map((b) => ({ ...b, amt: -b.amt * f }));
  const amt = -total(sold);
  const after = [...V.buckets, ...sold, { cls: to, amt, inr: to === "india", key: "new" }];
  // tax: each position of the holding, by its own account and cost
  let gain = 0, unknown = false, sheltered = 0;
  for (const p of C.pos.filter((p) => holdingKey(C, p) === h.key && inScope(V.scope)(p))) {
    const a = (V.base === "INR" ? p.value : p.usd) * f;
    if (RETIREMENT.has(p.acct.type)) { sheltered += a; continue; }
    if (p.cost == null || !p.value) { unknown = true; continue; }
    gain += Math.max(0, a * (1 - p.cost / p.value));
  }
  const gfc = STRESS[0], before = stressOf(V.buckets, gfc, V.base), aft = stressOf(after, gfc, V.base);
  const T = V.total, newH = h.pct * (1 - f);
  const single = V.holdings.filter((x) => !x.basket && (x.kind === "stock" || x.cls === "employer")).map((x) => (x.key === h.key ? { ...x, pct: newH } : x)).sort((a, b) => b.pct - a.pct);
  return { h, f, to, amt, pctOfAll: amt / T * 100, mixBefore: V.mix, mixAfter: mixOf(after, C.policy, V.scope), holdingAfter: newH,
    largestAfter: single[0] || null, gfcBefore: before.pct, gfcAfter: aft.pct,
    tax: { gain, low: gain * 0.15, high: gain * 0.238, unknown, sheltered, india: V.base === "INR" || h.currency === "INR" },
    text: `Sell ${Math.round(f * 100)}% of ${h.basket ? "the managed basket" : h.symbol} (about ${V.base === "INR" ? `₹${Math.round(amt).toLocaleString("en-IN")}` : `$${Math.round(amt).toLocaleString("en-US")}`}, ${(amt / T * 100).toFixed(1)}% of ${V.scope === "all" ? "everything" : SCOPE_LABEL[V.scope].replace(" only", "")}) and put it into ${CLASS_LABEL[to].toLowerCase()}` };
}

// The profile the prompts' [brackets] are filled from: from the Money tab's retirement plan, the
// paystubs, the policy and the holdings. Code fills it, so they never type it.
const PER_MONTH = { semimonthly: 2, biweekly: 26 / 12, monthly: 1, weekly: 52 / 12 };
export const RISK_LEVELS = [["conservative", "Conservative"], ["moderate", "Moderate"], ["growth", "Growth"], ["aggressive", "Aggressive growth"]];
export function profileOf(D, C, V, today) {
  const R = D.config?.finance?.retirement || {}, yr = +today.slice(0, 4), me = (R.people || []).find((p) => p.id === "lokesh");
  const pr = D.invPolicy?.profile || {}, P = C.policy;
  const ages = (R.people || []).filter((p) => p.birthYear).map((p) => `${p.name} ${yr - p.birthYear}`).join(", ");
  const retireYear = me?.birthYear && R.retireAge ? me.birthYear + R.retireAge : null;
  const adds = (D.config?.finance?.payFirst?.contributions || []).reduce((t, c) => t + (+c.perPaycheck || 0) * (PER_MONTH[c.schedule] || 0), 0);
  const t = Object.fromEntries((P.targets || []).map((x) => [x.class, x.target || 0]));
  const stocks = (t.us || 0) + (t.intl || 0) + (t.india || 0) + (t.employer || 0) + (t.mixed || 0);
  const risk = pr.risk ? (RISK_LEVELS.find(([k]) => k === pr.risk) || [, pr.risk])[1] : stocks >= 85 ? "Aggressive growth" : stocks >= 70 ? "Growth" : stocks >= 45 ? "Moderate" : "Conservative";
  const types = [...new Set(C.pos.filter(inScope(V.scope)).map((p) => ACCOUNT_TYPES[p.acct.type] || p.acct.type))];
  const money = (v) => (v == null ? "–" : V.base === "INR" ? `₹${Math.round(v).toLocaleString("en-IN")}` : `$${Math.round(v).toLocaleString("en-US")}`);
  const emp = V.holdings.find((h) => h.cls === "employer");
  const fields = [
    ["AGE", "Age", ages || "not set (Money → Retirement)"],
    ["TIME HORIZON", "Time horizon", retireYear ? `Lokesh retires at ${R.retireAge} in ${retireYear} (${retireYear - yr} years); the money then has to last 30+ years` : "not set"],
    ["GOALS", "Goal", R.monthlyGoal ? `$${R.monthlyGoal.toLocaleString("en-US")} a month in retirement, in today's dollars` : "not set"],
    ["SAVINGS", V.scope === "all" ? "Invested" : `Invested (${SCOPE_LABEL[V.scope].replace(" only", "")})`, `${money(V.total)}${V.scope === "all" && C.rate ? ` (${(100 - V.inrShare).toFixed(0)}% US / ${V.inrShare.toFixed(0)}% India)` : ""}`],
    ["AMOUNT TO INVEST", "New money", V.scope === "in" ? "not tracked for India (the paystub contributions go to the US accounts)" : adds ? `about $${Math.round(adds).toLocaleString("en-US")} a month (from the paystubs: 401(k), Roth, ESPP)` : "not known"],
    ["RISK TOLERANCE", "Risk", `${risk}${pr.risk ? "" : ` (from the policy: ${stocks}% stocks)`}`],
    ["ACCOUNT TYPE", "Accounts", types.join(", ")],
    ["TAX BRACKET", "Tax", `${P.usTaxpayer !== false ? "US tax residents" : "Not US tax residents"}${pr.taxBracket ? `, ${pr.taxBracket}% federal bracket` : ", bracket not set"}${V.inrShare > 0.05 ? "; Indian holdings also face Indian tax on Indian gains" : ""}`],
    ["INCOME", "Income", "not shared (only what goes in, above)"],
    ["AVOID", "Avoid", pr.avoid || (emp && emp.pct > (P.rules?.maxSingleStock ?? 10) ? `adding more ${emp.symbol}: it's ${emp.pct.toFixed(0)}% and Lokesh works there` : "nothing set")],
  ];
  return { asOf: today, scope: V.scope, fields: fields.map(([k, label, value]) => ({ k, label, value })) };
}

// What a research request carries: the code's numbers for that scope, frozen at the time asked.
export function researchInputs(D, C, V, today, plan) {
  const r = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
  return {
    asOf: today, scope: V.scope, currency: V.base, fx: C.rate ? { usdInr: r(C.rate, 2), date: C.fx?.date || null } : null,
    total: { [V.base === "INR" ? "inr" : "usd"]: Math.round(V.total), ...(V.base === "USD" && V.totalInr ? { inr: Math.round(V.totalInr) } : {}), ...(V.base === "INR" && V.totalUsd ? { usd: Math.round(V.totalUsd) } : {}) },
    mix: V.mix.map((m) => ({ class: m.cls, label: m.label, pct: r(m.pct), ...(m.target ? { target: m.target.target, min: m.target.min, max: m.target.max } : {}) })),
    holdings: V.holdings.slice(0, 30).map((h) => ({ name: h.basket ? h.name : h.name, symbol: h.basket ? "MANAGED" : h.symbol, ...(h.key && !h.basket && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(h.key) ? { isin: h.key } : {}), kind: h.kind, class: h.cls, pct: r(h.pct), value: Math.round(h.amt), r1y: r(h.r1y), gainPct: r(h.gainPct) })),
    more: Math.max(0, V.holdings.length - 30),
    concentration: { holdings: V.conc.count, top10Pct: r(V.conc.top10), singleStocksPct: r(V.conc.singlePct), employerPct: r(V.conc.employerPct), largest: V.conc.largest ? { symbol: V.conc.largest.symbol, pct: r(V.conc.largest.pct) } : null, maxSingleStock: V.conc.maxSingle },
    liquidity: V.liquidity.map((x) => ({ what: x.label, pct: r(x.pct) })),
    stress: V.stress.map((s) => ({ name: s.name, pct: r(s.pct), amount: Math.round(s.amt) })),
    policy: { status: C.policy.status || "approved", rules: C.policy.rules || {}, employer: C.policy.employer || "" },
    plan: (plan || []).filter((x) => x.status === "accepted" || x.status === "done").map((x) => ({ text: x.text, status: x.status, since: (x.at || "").slice(0, 10) })),
  };
}
