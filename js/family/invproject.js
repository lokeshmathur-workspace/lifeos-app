// Investments → "If you stay invested as you are": where today's holdings could be in 3 and 5 years.
// Code simulates 5,000 markets month by month from today's mix (target-date funds looked through),
// plus the yearly retirement contributions, using long-run assumptions the routine reads from a
// published capital-market outlook (prices.json → cma, Mode P), each with its source and date.
// Everything is in today's dollars, like the Money tab's retirement chart, whose "on track" path
// is the plan line here. Same inputs, same answer: the random numbers come from a fixed seed.
import { bucketsOf, RETIREMENT } from "./invrisk.js";
import { retireData } from "./retire.js";

const K = ["us", "intl", "india", "bond", "cash", "other"]; // correlated together; single stocks follow US by their beta
const PAIRS = [["us", "intl"], ["us", "india"], ["us", "bond"], ["intl", "india"], ["intl", "bond"], ["india", "bond"]];
const N = 5000, MONTHS = 60;

// The assumptions, checked: returns and volatility for the main kinds, the six correlations,
// inflation and the rupee's drift. Missing pieces → null (the tile says what's missing).
export function cmaOf(D) {
  const c = D.invPrices?.cma;
  if (!c?.classes) return null;
  const ok = (x) => x && Number.isFinite(+x.ret) && Number.isFinite(+x.vol) && +x.vol >= 0;
  const need = ["us", "intl", "india", "bond", "cash"];
  const cv = (a, b) => (c.corr || {})[`${a}|${b}`] ?? (c.corr || {})[`${b}|${a}`];
  const missing = [...need.filter((k) => !ok(c.classes[k])), ...PAIRS.filter(([a, b]) => cv(a, b) == null || !Number.isFinite(+cv(a, b))).map(([a, b]) => `${a}–${b} correlation`)];
  if (!Number.isFinite(+c.inflation)) missing.push("inflation");
  if (!Number.isFinite(+c.inrUsd?.drift)) missing.push("rupee drift");
  return { ...c, missing };
}

function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function normals(rand) { let spare = null; return () => { if (spare != null) { const s = spare; spare = null; return s; } let u = 0, v = 0; while (u === 0) u = rand(); v = rand(); const r = Math.sqrt(-2 * Math.log(u)); spare = r * Math.sin(2 * Math.PI * v); return r * Math.cos(2 * Math.PI * v); }; }
// Cholesky; a matrix that isn't quite consistent is nudged toward no correlation until it is.
function chol(A) {
  for (let shrink = 0; shrink <= 1; shrink += 0.1) {
    const M = A.map((r, i) => r.map((v, j) => (i === j ? 1 : v * (1 - shrink)))), n = M.length, L = M.map(() => Array(n).fill(0));
    let bad = false;
    for (let i = 0; i < n && !bad; i++) for (let j = 0; j <= i; j++) {
      let s = M[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) { if (s <= 1e-9) { bad = true; break; } L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
    }
    if (!bad) return { L, shrink };
  }
  return { L: A.map((r, i) => r.map((_, j) => (i === j ? 1 : 0))), shrink: 1 };
}
const lnParams = (g, vol) => { const s2 = Math.log(1 + (vol / 100) ** 2 / (1 + g / 100) ** 2); return { mu: Math.log(1 + g / 100), sd: Math.sqrt(s2) }; };
const quant = (arr, q) => { const a = Float64Array.from(arr).sort(), i = (a.length - 1) * q, lo = Math.floor(i); return a[lo] + (a[Math.min(a.length - 1, lo + 1)] - a[lo]) * (i - lo); };

// One run: start values by state (kind × rupee or not), monthly contributions split by `cw`, and
// optionally a yearly rebalance to `tw`. Returns totals at each year end, per path.
function run(cma, start, cw, contribMonthly, tw) {
  const cls = start.map((s) => s.cls), P = Object.fromEntries([...K, "single"].map((k) => [k, k === "single" ? lnParams(+cma.classes.us.ret, +(cma.single?.vol ?? cma.classes.us.vol * 2)) : lnParams(+(cma.classes[k]?.ret ?? cma.classes.cash.ret), +(cma.classes[k]?.vol ?? cma.classes.cash.vol))]));
  const C = K.map((a) => K.map((b) => (a === b ? 1 : +((cma.corr || {})[`${a}|${b}`] ?? (cma.corr || {})[`${b}|${a}`] ?? 0)))), { L } = chol(C);
  const rho = Math.min(0.95, Math.max(0, (+cma.single?.beta || 1) * P.us.sd / (P.single.sd || 1)));
  const fx = lnParams(+cma.inrUsd.drift, +(cma.inrUsd.vol ?? 0)), defl = Math.log(1 + +cma.inflation / 100) / 12;
  const rnd = normals(mulberry32(20261220)), years = Array.from({ length: 6 }, () => new Float64Array(N)), m12 = Math.sqrt(12);
  const v = new Float64Array(start.length), z = new Float64Array(K.length), e = new Float64Array(K.length), idx = cls.map((c) => K.indexOf(c));
  const t0 = start.reduce((t, s) => t + s.amt, 0);
  for (let p = 0; p < N; p++) {
    for (let i = 0; i < start.length; i++) v[i] = start[i].amt;
    years[0][p] = t0;
    for (let m = 1; m <= MONTHS; m++) {
      for (let i = 0; i < K.length; i++) z[i] = rnd();
      for (let i = 0; i < K.length; i++) { let s = 0; for (let j = 0; j <= i; j++) s += L[i][j] * z[j]; e[i] = s; }
      const zs = rho * e[0] + Math.sqrt(1 - rho * rho) * rnd(), zf = rnd();
      const fxm = Math.exp(fx.mu / 12 + fx.sd / m12 * zf);
      for (let i = 0; i < start.length; i++) {
        const c = cls[i], q = P[c], shock = c === "single" ? zs : e[idx[i]];
        v[i] *= Math.exp(q.mu / 12 + q.sd / m12 * shock - defl) * (start[i].inr ? fxm : 1);
      }
      for (let i = 0; i < start.length; i++) v[i] += contribMonthly * cw[i];
      if (tw && m % 12 === 0) { let t = 0; for (let i = 0; i < start.length; i++) t += v[i]; for (let i = 0; i < start.length; i++) v[i] = t * tw[i]; }
      if (m % 12 === 0) { let t = 0; for (let i = 0; i < start.length; i++) t += v[i]; years[m / 12][p] = t; }
    }
  }
  return years;
}

// The holdings as states (kind × rupee or not), in dollars. Employer stock → single stock.
function statesOf(C, only) {
  const { buckets } = bucketsOf(C, "all", only), m = new Map();
  let guessed = 0;
  for (const b of buckets) {
    const parts = b.cls === "mixed" ? [["us", 0.6], ["bond", 0.4]] : [[b.cls === "employer" ? "single" : b.cls === "india" ? "india" : K.includes(b.cls) ? b.cls : "other", 1]];
    if (b.cls === "mixed") guessed += b.amt;
    for (const [c, w] of parts) { const k = `${c}|${b.inr ? 1 : 0}`, s = m.get(k) || { cls: c, inr: b.inr, amt: 0 }; s.amt += b.amt * w; m.set(k, s); }
  }
  return { states: [...m.values()].filter((s) => s.amt > 0), guessed };
}

const cache = new Map();
export function projection(D, C, today) {
  const cma = cmaOf(D);
  if (!cma) return { ready: false, reason: "none" };
  if (cma.missing.length) return { ready: false, reason: "incomplete", missing: cma.missing, cma };
  const R = retireData(D, today), yearly = R && !R.missing ? R.yearly || 0 : 0;
  const key = JSON.stringify([C.total.usd, C.mix.map((m) => m.pct), cma.asOf, cma.classes, cma.corr, cma.single, cma.inrUsd, cma.inflation, yearly, R?.target, C.policy.targets, today.slice(0, 7)]);
  if (cache.has(key)) return cache.get(key);
  const { states, guessed } = statesOf(C);
  const T = states.reduce((t, s) => t + s.amt, 0);
  // New money buys what the 401(k)s hold: the US-side funds, not employer stock or India.
  const cwRaw = states.map((s) => (!s.inr && s.cls !== "single" ? s.amt : 0)), cwT = cwRaw.reduce((a, b) => a + b, 0) || 1, cw = cwRaw.map((x) => x / cwT);
  const now = run(cma, states, cw, yearly / 12, null);
  // Rebalanced each year to the policy's targets, from the same markets.
  const tgt = Object.fromEntries((C.policy.targets || []).map((t) => [t.class, t.target || 0]));
  const want = { us: Math.max(0, (tgt.us || 0) - (tgt.employer || 0)) + (tgt.mixed || 0) * 0.6, intl: tgt.intl || 0, india: tgt.india || 0, bond: (tgt.bond || 0) + (tgt.mixed || 0) * 0.4, cash: tgt.cash || 0, single: tgt.employer || 0, other: tgt.other || 0 };
  const rs = [...K, "single"].filter((c) => want[c] > 0).map((c) => ({ cls: c, inr: c === "india", amt: 0 }));
  const wsum = rs.reduce((t, s) => t + want[s.cls], 0);
  let rebal = null;
  if (wsum > 0) {
    const tw = rs.map((s) => want[s.cls] / wsum), start = rs.map((s, i) => ({ ...s, amt: T * tw[i] }));
    const rcw = rs.map((s, i) => (s.cls === "india" || s.cls === "single" ? 0 : tw[i])), rcT = rcw.reduce((a, b) => a + b, 0) || 1;
    const yr = run(cma, start, rcw.map((x) => x / rcT), yearly / 12, tw);
    rebal = { p50: quant(yr[5], 0.5), p10: quant(yr[5], 0.1), p90: quant(yr[5], 0.9) };
  }
  const year0 = +today.slice(0, 4);
  const needAt = (y) => (R && !R.missing && R.target != null && R.pts[y] ? R.pts[y].needed : null);
  const years = now.map((arr, y) => { const need = needAt(y); return { y, year: year0 + y, p10: quant(arr, 0.1), p50: quant(arr, 0.5), p90: quant(arr, 0.9), need, chance: need != null && y ? arr.reduce((t, x) => t + (x >= need ? 1 : 0), 0) / N * 100 : null }; });
  // The Money tab counts the retirement accounts only (ESPP and taxable left out): the same view, for comparison.
  let retireOnly = null;
  const ro = statesOf(C, (p) => RETIREMENT.has(p.acct.type));
  if (ro.states.length && needAt(5) != null) {
    const rcw = ro.states.map((s) => (!s.inr && s.cls !== "single" ? s.amt : 0)), rt = rcw.reduce((a, b) => a + b, 0) || 1;
    const yr = run(cma, ro.states, rcw.map((x) => x / rt), yearly / 12, null);
    retireOnly = { now: ro.states.reduce((t, s) => t + s.amt, 0), p50: quant(yr[5], 0.5), chance: yr[5].reduce((t, x) => t + (x >= needAt(5) ? 1 : 0), 0) / N * 100 };
  }
  // Expected return a year (the outlook's compound returns, weighted by today's mix)
  const g = (c) => +(c === "single" ? cma.classes.us.ret : (cma.classes[c] || cma.classes.cash).ret);
  const nominal = states.reduce((t, s) => t + s.amt / T * (s.inr ? ((1 + g(s.cls) / 100) * (1 + +cma.inrUsd.drift / 100) - 1) * 100 : g(s.cls)), 0);
  const real = ((1 + nominal / 100) / (1 + +cma.inflation / 100) - 1) * 100;
  const at = years[5].chance ?? years[3].chance;
  const rating = at == null ? null : at >= 75 ? ["Ahead", "good"] : at >= 55 ? ["On track", "good"] : at >= 35 ? ["Behind", "warn"] : ["Off track", "bad"];
  const out = { ready: true, cma, years, ssOn: R?.ssOn, ssTotal: R?.ssTotal || 0, rebal, retireOnly, yearly, nominal, real, rating, guessed, target: R?.target ?? null, retireAge: R?.rc?.retireAge, goal: R?.rc?.monthlyGoal,
    inUsd: (1 + +cma.classes.india.ret / 100) * (1 + +cma.inrUsd.drift / 100) * 100 - 100 };
  cache.set(key, out);
  return out;
}

const big = (n) => (n == null ? "–" : `${n < 0 ? "−" : ""}$${Math.abs(n) >= 1e6 ? (Math.abs(n) / 1e6).toFixed(2) + "M" : Math.round(Math.abs(n) / 1e3) + "k"}`);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtD = (iso) => (iso ? new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

function fan(Pj) {
  // drawn at the width it's shown at, so the text stays readable on a phone
  const narrow = typeof window !== "undefined" && window.innerWidth < 600;
  const ys = Pj.years, W = narrow ? 360 : 640, H = narrow ? 230 : 250, L = narrow ? 44 : 60, Rt = narrow ? 92 : 128, T = 14, B = 28;
  const hi = Math.max(...ys.map((y) => Math.max(y.p90, y.need || 0))), lo = Math.min(...ys.map((y) => Math.min(y.p10, y.need ?? Infinity)));
  const step = [1e5, 2.5e5, 5e5, 1e6, 2e6].find((s) => (hi - lo) / s <= 5) || 5e6, y0 = Math.floor(lo * 0.95 / step) * step, y1 = Math.ceil(hi * 1.02 / step) * step;
  const x = (i) => L + i / 5 * (W - L - Rt), y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const ticks = []; for (let v = y0; v <= y1 + 1; v += step) ticks.push(v);
  const band = `M${ys.map((p, i) => `${x(i).toFixed(1)},${y(p.p90).toFixed(1)}`).join("L")}L${[...ys].reverse().map((p, i) => `${x(5 - i).toFixed(1)},${y(p.p10).toFixed(1)}`).join("L")}Z`;
  const line = (k) => ys.filter((p) => p[k] != null).map((p, i) => `${i ? "L" : "M"}${x(p.y).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const e = ys[5], labels = [["Good", e.p90, "lbl"], ["Likely", e.p50, "lbl mid"], ["Bad", e.p10, "lbl"], ...(e.need != null ? [[narrow ? "Plan" : "Plan needs", e.need, "lbl need"]] : [])].sort((a, b) => b[1] - a[1]);
  // stacked top to bottom, at least a line apart, and kept inside the drawing
  let lastY = -99; const ysPl = labels.map(([, v]) => { let yy = Math.max(T + 8, y(v) + 4); if (yy - lastY < 16) yy = lastY + 16; lastY = yy; return yy; });
  const over = Math.max(0, ysPl.at(-1) - (H - B)); const placed = labels.map(([t, v, c], i) => `<text class="${c}" x="${x(5) + 8}" y="${(ysPl[i] - over).toFixed(1)}">${t} ${big(v)}</text>`);
  return `<figure class="inv-fan${narrow ? " narrow" : ""}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Range of where the portfolio could be over the next 5 years">
    ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - Rt}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${big(v)}</text>`).join("")}
    ${ys.map((p, i) => `<text class="ax" x="${x(i)}" y="${H - 8}" text-anchor="middle">${i === 0 ? "Today" : p.year}</text>`).join("")}
    <path class="band" d="${band}"/><path class="mid" d="${line("p50")}"/>${e.need != null ? `<path class="need" d="${line("need")}"/>` : ""}
    <circle class="dot" cx="${x(0)}" cy="${y(ys[0].p50)}" r="4"/>${placed.join("")}</svg>
    <figcaption class="sub">The shaded range is the middle 80% of 5,000 simulated markets; the line is the middle one${e.need != null ? "; dashed is where the plan needs you to be" : ""}. In today's dollars.</figcaption></figure>`;
}

export function projectionHTML(D, C, today) {
  const Pj = projection(D, C, today);
  const head = `<span class="fm-kicker">If you stay invested as you are</span>`;
  if (!Pj.ready) return `<div class="fm-tile s4 inv-proj">${head}<h3 class="fm-name sm">The next 3 and 5 years</h3>
    <p class="sub">This needs long-run return and risk assumptions for each kind of investment, read from a published outlook (with its source and date) by the price routine. ${Pj.reason === "incomplete" ? `The last one was missing: ${esc(Pj.missing.join(", "))}.` : "There aren't any yet."}</p>
    <p><button class="fm-btn" data-iact="prices">Fetch them with the prices</button></p></div>`;
  const y3 = Pj.years[3], y5 = Pj.years[5], cma = Pj.cma;
  const row = (l, a, b, c = "") => `<tr><td>${l}</td><td class="n ${c}">${a}</td><td class="n ${c}">${b}</td></tr>`;
  const ch = (v) => (v == null ? "–" : `${Math.round(v)}%`);
  const rb = Pj.rebal, d50 = rb ? rb.p50 - y5.p50 : null, d10 = rb ? rb.p10 - y5.p10 : null;
  return `<div class="fm-tile s4 inv-proj"><div class="inv-projh">${head}${Pj.rating ? `<span class="inv-verdict ${Pj.rating[1] === "good" ? "good" : "bad"}">${Pj.rating[0]}</span>` : ""}</div>
    <h3 class="fm-name sm">${Pj.goal ? `For $${Pj.goal.toLocaleString("en-US")} a month at ${Pj.retireAge}: ${y5.chance != null ? `a ${Math.round(y5.chance)}% chance you're on the plan's path in 5 years` : "the plan line starts once the goal is set"}` : "The next 3 and 5 years"}</h3>
    <p class="sub">Today's holdings, mix unchanged, plus ${Pj.yearly ? `$${Math.round(Pj.yearly).toLocaleString("en-US")} a year going into the retirement accounts (this year's paycheck contributions)` : "no new money (none set on the Money tab)"}.</p>
    <div class="inv-projg">${fan(Pj)}
      <div class="fam-scroll"><table class="inv-table"><tr><th></th><th class="n">3 years · ${y3.year}</th><th class="n">5 years · ${y5.year}</th></tr>
        ${row("Likely (the middle)", big(y3.p50), big(y5.p50))}${row("Bad markets (1 in 10)", big(y3.p10), big(y5.p10), "down")}${row("Good markets (1 in 10)", big(y3.p90), big(y5.p90), "up")}
        ${y5.need != null ? row("Your plan needs", big(y3.need), big(y5.need)) + row("Chance you're at or above it", ch(y3.chance), ch(y5.chance)) : ""}</table></div></div>
    <p>Expected return: <b>${Pj.nominal.toFixed(1)}% a year</b> (${Pj.real.toFixed(1)}% after inflation), from the outlook's long-run returns for each kind, weighted by today's mix${C.inPct >= 0.5 ? `; India ${(+cma.classes.india.ret).toFixed(1)}% in ₹ ≈ ${Pj.inUsd.toFixed(1)}% in $` : ""}.</p>
    ${rb ? `<p>Rebalanced to your policy each year instead, from the same markets: the likely result is ${Math.abs(d50) < 5000 ? "about the same" : `${d50 > 0 ? "about" : "about"} ${big(Math.abs(d50))} ${d50 > 0 ? "more" : "less"}`} at 5 years, and in bad markets you'd have <b>${big(Math.abs(d10))} ${d10 >= 0 ? "more" : "less"}</b>${C.mix.find((m) => m.cls === "employer")?.status === "over" ? ", mostly because one stock widens the bad case" : ""}.${C.policy.status !== "approved" ? " (Your policy is still the suggested one.)" : ""}</p>` : ""}
    ${Pj.retireOnly ? `<p class="sub">The Money tab counts the retirement accounts only (${big(Pj.retireOnly.now)} here; ESPP and taxable left out). Counted that way: likely ${big(Pj.retireOnly.p50)} in 5 years, a ${Math.round(Pj.retireOnly.chance)}% chance of being on the path.</p>` : ""}
    <details class="inv-how"><summary>How the projection works, and how it's rated</summary><ul>
      <li><b>Assumptions:</b> ${esc(cma.source)}${cma.asOf ? `, ${fmtD(cma.asOf)}` : ""}${cma.horizon ? ` (${esc(cma.horizon)})` : ""}. Expected compound return a year / volatility: ${["us", "intl", "india", "bond", "cash"].map((k) => `${{ us: "US stocks", intl: "international", india: "India (₹)", bond: "bonds", cash: "cash" }[k]} ${(+cma.classes[k].ret).toFixed(1)}% / ${(+cma.classes[k].vol).toFixed(0)}%`).join(", ")}. Inflation ${(+cma.inflation).toFixed(1)}%. The rupee ${(+cma.inrUsd.drift).toFixed(1)}% a year against the dollar${cma.inrUsd.source ? ` (${esc(cma.inrUsd.source)})` : ""}.</li>
      <li><b>Employer and single stocks</b> expect the US market's return but swing more: ${cma.single?.vol ? `${(+cma.single.vol).toFixed(0)}% a year${cma.single.what ? ` (${esc(cma.single.what)})` : ""}` : "twice the market's volatility (no figure in the outlook)"}. That's why a large single position widens the bad case.</li>
      <li><b>New money</b> goes into the US-side funds you already hold, the way 401(k) contributions do; it keeps pace with inflation.</li>
      <li><b>The plan line</b> is the Money tab's "on track" path: what you'd need each year to reach the goal at ${Pj.retireAge ?? "retirement"} with the same contributions, at its ${D.config?.finance?.retirement?.realReturn != null ? (D.config.finance.retirement.realReturn * 100).toFixed(1) : "5"}% assumed return.${Pj.ssTotal ? ` Social Security counted: $${Math.round(Pj.ssTotal).toLocaleString("en-US")} a month.` : " Social Security isn't counted there (Money → Retirement → Goal and assumptions), so the plan line is higher than it will be once it is."}</li>
      <li><b>Rating:</b> Ahead if the chance of being at or above the plan line in 5 years is 75% or more; On track from 55%; Behind from 35%; Off track below.</li>
      ${Pj.guessed ? `<li>${big(Pj.guessed)} of target-date funds without their mix is counted as 60% US stocks, 40% bonds.</li>` : ""}
      <li>Code computes all of this, not AI, from a fixed random seed: the same inputs give the same answer. A projection isn't a forecast; it's the range to plan around.</li></ul></details></div>`;
}
