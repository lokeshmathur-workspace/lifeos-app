// Family → Investments: a tab of its own (the Money tab is untouched). Five steps:
//   How we're doing · Risk review · Research desk (invresearch.js) · Update holdings (monthly
//   uploads from Fidelity and Zerodha) · Our policy.
// Data: investments/*.json in the private Family repo (shapes: the Family repo's CLAUDE.md).
import { parseFidelity, parseZerodha, classify, CLASSES, CLASS_LABEL, accountType, ACCOUNT_TYPES } from "./invparse.js";
import { computeInvest, currentPolicy, suggestedPolicy, withSnapshot, fxOf, notEmployer } from "./invcompute.js";
import { fireRoutine, RoutineError } from "../learning/routine.js";
import { projectionHTML } from "./invproject.js";
import { riskHTML, researchHTML, riskDue, researchClick, researchChange, researchInput } from "./invresearch.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtD = (iso) => (iso ? new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
export const usd = (n, compact) => {
  if (n == null) return "–";
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  if (compact && a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (compact && a >= 1e4) return `${s}$${Math.round(a / 1e3)}k`;
  return `${s}$${Math.round(a).toLocaleString("en-US")}`;
};
export const inr = (n) => {
  if (n == null) return "–";
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(1)} L`;
  return `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
};
// Whole rupees (₹1,06,330) for table rows, so one row in lakhs doesn't read like a different number.
const inrFull = (n) => (n == null ? "–" : `${n < 0 ? "−" : ""}₹${Math.round(Math.abs(n)).toLocaleString("en-IN")}`);
const pct = (v, d = 1, sign = true) => (v == null ? "–" : `${sign && v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
const pts = (a, b) => (a == null || b == null ? null : a - b);
const cls = (v) => (v == null ? "" : v >= 0 ? "up" : "down");
const STEPS = [["doing", "How we're doing"], ["risk", "Risk review"], ["research", "Research desk"], ["upload", "Update holdings"], ["policy", "Our policy"]];
const OWNERS = [["lokesh", "Lokesh"], ["archana", "Archana"], ["both", "Joint"]];
const SKIP = ["skip", "Leave out (not ours)"];
const LT_KEYS = [["us", "US stocks"], ["intl", "Intl stocks"], ["bond", "Bonds"], ["cash", "Cash"], ["other", "Other"]];
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Accounts are keyed by broker, name and the account number's last 4 (Fidelity), so one login's
// three "Individual - TOD" accounts stay apart and an account both logins can see counts once.
// Without the last 4 (Zerodha), by broker, owner and name, so two logins' "Traditional IRA" stay apart.
const nameKey = (b, name) => `${b}:${slug(name)}`;
const acctKey = (b, owner, name) => `${b}:${owner}:${slug(name)}`;
const keyFor = (b, owner, name, tail) => (tail ? `${b}:${slug(name)}:${tail.toLowerCase()}` : acctKey(b, owner, name));
const groupKey = (p) => (p.acctTail ? keyFor(p.broker, "", p.accountName, p.acctTail) : nameKey(p.broker, p.accountName));
const withTail = (name, tail) => (tail ? `${name} ··${tail}` : name);
// Saved before accounts carried their last 4: one entry may hold several same-named accounts.
const legacyOf = (H, b, name) => (H.accounts || []).filter((a) => a.broker === b && !a.last4 && slug(a.name) === slug(name) && b === "fidelity");
// Whose a new account is: the owner of the same saved account, else of a saved account with the
// same name, else the joint/youth guess, else whoever is uploading.
function defaultOwner(H, b, name, me, tail) {
  const skip = H.skipAccounts || [];
  if (skip.includes(nameKey(b, name)) || (tail && skip.includes(keyFor(b, "", name, tail)))) return "skip";
  const exact = tail && (H.accounts || []).find((a) => a.key === keyFor(b, "", name, tail));
  if (exact) return exact.owner;
  // With the last 4, a same-named account with other digits is a different account: no guessing
  // from names (it would let Archana's upload pick Lokesh's old entry and replace it).
  const same = tail ? [] : (H.accounts || []).filter((a) => a.broker === b && slug(a.name) === slug(name));
  if (same.length === 1) return same[0].owner;
  if (same.some((a) => a.owner === me)) return me;
  return accountType(name) === "youth" ? "skip" : /JOINT/i.test(name) ? "both" : me || "lokesh";
}

export function investHTML(D, F, today) {
  const C = computeInvest(D, today);
  const step = F.invStep || (C ? "doing" : "upload");
  const due = C && riskDue(D, today);
  const nav = `<div class="inv-steps" role="group" aria-label="Investments">${STEPS.map(([k, l]) => `<button data-iact="step" data-k="${k}" aria-pressed="${k === step}">${l}${k === "risk" && due ? ` <span class="inv-due">due</span>` : ""}</button>`).join("")}</div>`;
  const body = step === "upload" ? uploadHTML(D, F, today) : step === "policy" ? policyHTML(D, F, today)
    : !C ? doingHTML(D, C, F, today) : step === "risk" ? (F.invMemo ? researchHTML(D, C, F, today) : riskHTML(D, C, F, today)) : step === "research" ? researchHTML(D, C, F, today) : doingHTML(D, C, F, today);
  return `<div class="inv">${nav}${sourcesLine(D, C)}${body}</div>`;
}

function sourcesLine(D, C) {
  const s = D.inv?.sources || {}, fx = fxOf(D), pr = D.invPrices;
  const chip = (label, x, days) => { if (!x) return `<span class="inv-chip">${label} · not uploaded</span>`; const age = Math.round((Date.now() - Date.parse(x.asOf)) / 864e5); return `<span class="inv-chip ${age > days ? "warn" : "ok"}">${label} · ${fmtD(x.asOf)}${age > days ? ` · ${age} days old` : ""}</span>`; };
  return `<div class="inv-chips">${chip("Fidelity", s.fidelity, 35)}${chip("Zerodha", s.zerodha, 35)}${pr?.asOf ? `<span class="inv-chip ok">Prices · ${fmtD(pr.asOf)}</span>` : `<span class="inv-chip">Prices · from the uploads</span>`}${fx ? `<span class="inv-chip">₹${fx.usdInr.toFixed(2)}/$ · ${fmtD(fx.date)}</span>` : ""}</div>`;
}

/* ── How we're doing ── */
function doingHTML(D, C, F, today) {
  if (!C) return `<div class="fm-tile s4 inv-empty"><h3 class="fm-name">Nothing uploaded yet</h3><p>Download your holdings from Fidelity and Zerodha once a month and drop the files in. About two minutes.</p><button class="fm-btn pri" data-iact="step" data-k="upload">Update holdings</button></div>`;
  const G = C.growth, P = C.policy;
  const vs = (you, bench, label) => `<div class="inv-vs"><div><b class="${cls(you)}">${pct(you)}</b><span>you</span></div><div><b>${pct(bench)}</b><span>${label}</span></div><div><b class="${cls(pts(you, bench))}">${pts(you, bench) == null ? "–" : `${pts(you, bench) >= 0 ? "+" : "−"}${Math.abs(pts(you, bench)).toFixed(1)} pts`}</b><span>${pts(you, bench) == null ? "" : pts(you, bench) >= 0 ? "ahead" : "behind"}</span></div></div>`;
  const growthNote = G.ready ? `<span class="sub">Growth ${fmtD(G.from)} – ${fmtD(G.to)}</span>` : `<span class="sub">Growth against the benchmarks starts after the next Sunday price update${G.since ? ` (tracking since ${fmtD(G.since)})` : ""}.</span>`;
  const gain = (g, gp, money) => (g == null ? `<span class="sub">Cost not in the file</span>` : `<span class="inv-gain ${cls(g)}">${g > 0 ? "+" : ""}${money(g)} <small>(${pct(gp)})</small> on what you paid</span>`);
  const top = `<div class="fm-tile s4 inv-top">
    <div class="inv-box all"><div class="inv-amt"><span class="fm-kicker">Combined · in USD</span><b>${usd(C.total.usd)}</b><span class="sub">${C.total.inr != null ? `≈ ${inr(C.total.inr)} at ₹${C.rate.toFixed(2)}/$` : "India not converted: no ₹/$ rate yet"}</span>${gain(C.combined.gain, C.combined.gainPct, (v) => usd(v))}</div>
      ${G.ready ? vs(G.combined.you, G.combined.bench, "combined benchmark") : ""}</div>
    ${C.us.count && C.india.count ? `<div class="inv-two">
      ${C.us.count ? `<div class="inv-box us"><span class="fm-kicker">US · held in USD</span><b class="inv-big">${usd(C.us.value)}</b><span class="sub">${C.rate ? `≈ ${inr(C.us.value * C.rate)} · ` : ""}${(C.us.value / (C.total.usd || 1) * 100).toFixed(0)}% of total</span>${gain(C.us.gain, C.us.gainPct, (v) => usd(v))}${G.ready ? vs(G.us.you, G.us.bench, "US benchmark") : ""}</div>` : ""}
      ${C.india.count ? `<div class="inv-box in"><span class="fm-kicker">India · held in INR</span><b class="inv-big">${inr(C.india.value)}</b><span class="sub">${C.rate ? `≈ ${usd(C.india.usd)} · ${C.inPct.toFixed(0)}% of total` : "No ₹/$ rate yet"}</span>${gain(C.india.gain, C.india.gainPct, inr)}
        ${G.ready ? `${vs(G.india.you, G.india.bench, "India benchmark · in ₹")}${G.india.youUsd != null ? `<span class="sub">In dollars: you ${pct(G.india.youUsd)}, benchmark ${pct(G.india.benchUsd)} (the rupee ${G.india.fxMove >= 0 ? "rose" : "fell"} ${Math.abs(G.india.fxMove).toFixed(1)}% against the dollar).</span>` : ""}` : ""}</div>` : ""}</div>` : ""}
    ${growthNote}
    <details class="inv-how"><summary>How these are worked out</summary><ul>
      <li><b>On what you paid</b> is today's value against the cost basis in the brokers' files (unrealized gain).</li>
      <li><b>Growth</b> runs from the first snapshot this year (or the first ever) to the newest. Each week it's the same holdings revalued: what you held at the last snapshot, at today's prices, plus the dividends they paid (Fidelity's estimated income), chained week to week. Money added, buying, selling and tax-loss swaps don't count as growth. Zerodha's file has no dividend figures, so India's few ETF dividends are left out (about 1% a year on Nifty ETFs).</li>
      <li><b>US benchmark</b>: your policy's US targets built from total-return levels (price plus dividends and interest): US stocks (incl. employer stock and target-date funds) → US total market, international → ex-US stocks, bonds → US bond market.</li>
      <li><b>India benchmark</b>: Nifty 50 TRI (dividends included), in rupees.</li>
      <li><b>Combined benchmark</b>: the two blended by your US/India split at the start, with India converted to dollars, so a falling rupee lowers it the same way it lowers your India holdings.</li>
      <li>Index levels and prices come from the Sunday routine, each with its source and date.</li></ul></details></div>`;

  const scale = Math.max(50, ...C.mix.map((m) => Math.max(m.pct, m.target?.max ?? 0))) + 5;
  const mix = `<div class="fm-tile s2"><h3 class="fm-name sm">Mix vs your target</h3>
    ${P.status !== "approved" ? `<p class="inv-banner">This is a <b>suggested</b> policy from your age and retirement date. <button class="fm-link" data-iact="step" data-k="policy">Review and approve it</button></p>` : `<p class="sub">Your policy, approved ${fmtD(P.approvedAt)}: a target share for each kind of investment and the range it may drift in before you rebalance (the dashed box).</p>`}
    <div class="inv-alloc">${C.mix.map((m) => {
      const t = m.target, w = (v) => `${(v / scale * 100).toFixed(1)}%`;
      const note = !t ? "" : t.max >= 100 && !t.target ? " · no target" : t.class === "employer" || t.target === 0 ? ` · max ${t.max}` : ` · target ${t.target} (${t.min}–${t.max})`;
      return `<div class="inv-arow${m.within ? " sub" : ""}"><span>${esc(m.label)}</span><div class="inv-bar">${t && t.max < 100 ? `<div class="band" style="left:${w(t.min)};width:${w(t.max - t.min)}"></div>` : ""}<div class="fill ${m.status}" style="width:${w(m.pct)}"></div></div><span class="d ${m.status}">${m.pct.toFixed(0)}%${note}</span></div>`; }).join("")}</div>
    ${C.mix.some((m) => m.within && m.value > 0) ? `<p class="sub">US stocks include ${esc(P.employer || "your employer's stock")}; the indented row is ${esc(P.employer || "it")} alone, against its cap.</p>` : ""}</div>`;

  const check = (x) => `<li><span class="i ${x.level}">${x.level === "ok" ? "✓" : x.level === "info" ? "i" : "!"}</span><div><b>${esc(x.title)}</b><span>${esc(x.text)}</span></div></li>`;
  const checks = `<div class="fm-tile s2"><h3 class="fm-name sm">Checks</h3>
    <span class="fm-kicker">Your policy's rules</span><p class="sub">Limits in your policy beyond the target mix, checked by code every time this opens.</p><ul class="inv-checks">${C.rules.map(check).join("")}</ul>
    ${C.house.length ? `<span class="fm-kicker">Housekeeping</span><p class="sub">Tax, reporting and data checks. Not part of the policy.</p><ul class="inv-checks">${C.house.map(check).join("")}</ul>` : ""}</div>`;

  const where = `<div class="fm-tile s2"><h3 class="fm-name sm">Where it sits</h3>
    <div class="inv-split"><div style="width:${100 - C.inPct}%" class="us">US ${(100 - C.inPct).toFixed(0)}%</div>${C.inPct >= 1 ? `<div style="width:${C.inPct}%" class="in" title="India ${C.inPct.toFixed(0)}%">${C.inPct >= 9 ? `IN ${C.inPct.toFixed(0)}%` : ""}</div>` : ""}</div>${C.inPct >= 1 && C.inPct < 9 ? `<p class="sub" style="margin:-4px 0 8px">India ${C.inPct.toFixed(1)}%</p>` : ""}
    <table class="inv-table"><tr><th>Account</th><th class="n">Value</th><th class="n">Share</th></tr>
    ${C.accounts.filter((a) => a.usd >= 100).map((a) => `<tr><td>${esc(a.name)} <span class="inv-flag ${a.country === "IN" ? "in" : "us"}">${a.country}</span><br><span class="sub">${esc(ACCOUNT_TYPES[a.type] || a.type)} · ${esc((OWNERS.find(([k]) => k === a.owner) || [, "Lokesh"])[1])}${a.managed ? " · managed by Fidelity" : ""}</span></td><td class="n">${a.currency === "INR" ? `${inr(a.inr)}<br><span class="sub">${usd(a.usd, true)}</span>` : usd(a.usd, true)}</td><td class="n">${a.share.toFixed(0)}%</td></tr>`).join("")}</table></div>`;

  const M = C.managed, GM = G.managed;
  const row3 = (l, a, b) => `<tr><td>${l}</td><td class="n ${cls(a)}">${pct(a)}</td><td class="n">${pct(b)}</td><td class="n ${cls(pts(a, b))}">${pts(a, b) == null ? "–" : `${pts(a, b) >= 0 ? "+" : "−"}${Math.abs(pts(a, b)).toFixed(1)}`}</td></tr>`;
  const managedTile = M ? `<div class="fm-tile s2 inv-mgdtile"><span class="fm-kicker">Fidelity managed · FidFolios direct indexing</span><h3 class="fm-name sm">Is Fidelity doing a good job?</h3>
    <div class="inv-mrow"><div><b>${usd(M.value)}</b><span class="sub">${M.count} stocks · ${esc(M.accounts.join(", "))}</span></div><div>${M.invested ? `<b class="${cls(M.vsIn)}">${M.vsIn > 0 ? "+" : ""}${usd(M.vsIn)}</b><span class="sub">${pct(M.vsInPct)} on the ${usd(M.invested)} put in (account ${usd(M.acctValue)})</span>` : M.gain != null ? `<b class="${cls(M.gain)}">${M.gain > 0 ? "+" : ""}${usd(M.gain)}</b><span class="sub">${pct(M.gainPct)} on Fidelity's cost basis, not what you put in</span>` : ""}</div><div><b>${usd(M.feeYear)}</b><span class="sub">a year in fees (${M.feePct.toFixed(2)}%)</span></div></div>
    ${M.ref ? `<table class="inv-table"><tr><th>Today's basket, held over…</th><th class="n">Basket</th><th class="n">${esc(M.ref.symbol)}</th><th class="n">vs</th></tr>${row3("1 year", M.r1y, M.ref.r1y)}${M.r3y != null ? row3("3 years (a year)", M.r3y, M.ref.r3y) : ""}${M.r5y != null ? row3("5 years (a year)", M.r5y, M.ref.r5y) : ""}</table>
      <p class="sub">From Fidelity's file: how the stocks in the basket today did, against ${esc(M.ref.name.toLowerCase())}. It shows whether the basket tracks the index, not the account's own return, because Fidelity trades in and out to harvest losses.</p>` : ""}
    ${GM ? `<p><b>The account itself since ${fmtD(GM.from)}:</b> <span class="${cls(GM.you)}">${pct(GM.you)}</span> vs US market ${pct(GM.bench)}.</p>` : `<p class="sub">The account's own return against the US market starts with the next price update.</p>`}
    <p class="sub">Fidelity's cost basis is ${usd(M.cost)}${M.invested ? `, ${usd(Math.abs(M.invested - M.cost))} ${M.invested > M.cost ? "below" : "above"} what you put in` : ""}. It isn't your return here: each harvested loss (a stock sold below cost and swapped for a similar one) lowers the basis with no money leaving, and the fee comes out of the account.</p>
    ${M.harvested != null ? `<p><b>Losses harvested in ${M.year}: ${usd(M.harvested)}</b> against about ${usd(M.feeYear)} of fees. Used against capital gains (or up to $3,000 of income a year) they save roughly ${usd(M.harvested * 0.15)}–${usd(M.harvested * 0.37)} of tax, depending on your rate: that's what the fee buys.</p>` : `<p class="sub">The point of direct indexing is the losses it harvests: add this year's to judge whether they cover the ${M.feePct.toFixed(2)}% fee.</p>`}
    <details class="inv-mgdin"${M.invested ? "" : " open"}><summary>${M.invested ? "Update" : "Add"} what you put in and the losses harvested</summary>
      <div class="inv-mgdform"><label>Money put in, less any taken out <span class="sub">(the account's Performance or Activity page)</span><input type="number" min="0" step="1" data-iminv value="${M.invested ?? ""}" placeholder="e.g. 100000"></label>
        <label>Losses harvested in ${M.year} <span class="sub">(Tax info → Realized gain/loss: the year's losses, as a positive number)</span><input type="number" min="0" step="1" data-imharv value="${M.harvested ?? ""}" placeholder="e.g. 6500"></label>
        <button class="fm-btn" data-iact="mgdsave" data-k="${esc(M.keys[0])}">Save</button></div></details>
    <p class="sub">Largest stock: ${esc(M.top.symbol)}, ${M.top.pct.toFixed(1)}% of the basket.</p></div>` : "";
  const tdTile = C.targetDate.length ? `<div class="fm-tile s2"><span class="fm-kicker">Target-date funds</span><h3 class="fm-name sm">${C.targetDate.length === 1 ? esc(C.targetDate[0].name) : "Your target-date funds"}</h3>
    ${C.targetDate.map((t) => `<div class="inv-td"><div class="inv-mrow"><div><b>${usd(t.usd)}</b><span class="sub">${t.share.toFixed(0)}% of everything · ${esc(t.accounts.join(", "))}</span></div>
      ${t.lt ? `<div><b>${t.stocksPct.toFixed(0)}% stocks</b><span class="sub">${(t.lt.bond || 0).toFixed(0)}% bonds · ${(t.lt.cash || 0).toFixed(0)}% cash · as of ${fmtD(t.lt.asOf)}</span></div>` : `<div><b class="down">Mix not set</b><span class="sub"><button class="fm-link" data-iact="step" data-k="upload">Add it from the fact sheet</button></span></div>`}</div>
      ${t.year && t.retireYear ? `<p class="sub">Built for retiring in <b>${t.year}</b>; your plan is <b>${t.retireYear}</b>${t.yearGap === 0 ? ", a match." : t.yearGap > 0 ? `: ${t.yearGap} years later than you, so it stays in stocks longer.` : `: ${-t.yearGap} years earlier, so it turns to bonds sooner.`}</p>` : ""}
      ${t.r1y != null ? `<p class="sub">Its own return: 1 year ${pct(t.r1y)}${t.r3y != null ? `, 3 years ${pct(t.r3y)} a year` : ""}.</p>` : ""}</div>`).join("")}
    <p class="sub">It assumes it's all you own; you also hold other funds and stock, so the mix above (with the fund looked through) is what's measured against your policy.${C.lookedThrough ? ` ${usd(C.lookedThrough, true)} is counted by what's inside.` : ""}</p></div>` : "";
  const maxS = P.rules?.maxSingleStock ?? 10;
  const hold = `<div class="fm-tile s4"><h3 class="fm-name sm">Biggest holdings</h3><div class="fam-scroll"><table class="inv-table">
    <tr><th>Holding</th><th>Where</th><th>Kind</th><th class="n">Value</th><th class="n">Share</th><th class="n">1-yr</th><th class="n">On what you paid</th><th>Flag</th></tr>
    ${C.holdings.slice(0, F.invAllHold ? 500 : 12).map((h) => { const code = /\d/.test(h.symbol) && /^[0-9A-Z]{9}$/.test(h.symbol), main = code ? h.name : h.symbol, sub = code ? h.symbol : h.name !== h.symbol ? h.name : "";
      return `<tr><td><b>${esc(main)}</b>${sub ? `<br><span class="sub">${esc(sub.slice(0, 48))}</span>` : ""}</td><td>${esc(h.accounts.join(", "))}</td><td>${h.basket ? "US stocks · managed" : esc(CLASS_LABEL[h.cls])}</td>
      <td class="n">${h.currency === "INR" ? `${inrFull(h.value)}<br><span class="sub">${usd(h.usd, true)}</span>` : usd(h.usd, true)}</td><td class="n">${h.share.toFixed(1)}%</td><td class="n ${cls(h.r1y)}">${pct(h.r1y)}</td><td class="n ${cls(h.gainPct)}">${pct(h.gainPct)}</td>
      <td>${(h.kind === "stock" || h.cls === "employer") && h.share > maxS ? `<span class="inv-chip warn">over ${maxS}%</span>` : ""}${h.country === "IN" && (h.kind === "mf" || h.kind === "etf") && P.usTaxpayer !== false ? `<span class="inv-chip warn">PFIC?</span>` : ""}</td></tr>`; }).join("")}</table></div>
    ${C.holdings.length > 12 ? `<button class="fm-link" data-iact="allhold">${F.invAllHold ? "Show the top 12" : `Show all ${C.holdings.length}`}</button>` : ""}
    <p class="sub">1-yr is each holding's own return over the last year, from Fidelity's file (Zerodha's file doesn't include it). Coming next: each holding against its own benchmark.</p></div>`;

  return `<div class="fm-bento">${top}${mix}${checks}${projectionHTML(D, C, today)}${managedTile}${tdTile}${where}${hold}</div>`;
}

/* ── Update holdings ── */
function uploadHTML(D, F, today) {
  const I = (F.invImport ||= {}), H = D.inv || {}, fx = fxOf(D);
  const policy = currentPolicy(D, today);
  const box = (b, label, how, accept) => {
    const r = I[b], src = H.sources?.[b];
    return `<div class="fm-tile s2 inv-up"><h3 class="fm-name sm">${label}</h3><p class="sub">${how}</p>
      <label class="inv-drop" data-drop="${b}"><input type="file" accept="${accept}" data-ifile="${b}" hidden><b>${r ? `${esc(r.fileName)} · ${r.positions.length} holdings` : "Choose or drop the file"}</b><span class="sub" style="display:block">${src ? `Last upload: ${fmtD(src.asOf)} · ${src.count} holdings` : "Not uploaded yet"}</span></label>
      ${r?.warnings?.length ? `<p class="inv-err">${r.warnings.map(esc).join(" ")}</p>` : ""}${r?.error ? `<p class="inv-err">${esc(r.error)}</p>` : ""}</div>`;
  };
  const ready = ["fidelity", "zerodha"].filter((b) => I[b]?.positions?.length);
  const ov = { ...(H.classOverrides || {}), ...(F.invCls || {}) };
  const accts = Object.fromEntries((H.accounts || []).map((a) => [a.key, a]));
  const pol = { ...policy, employer: F.invEmp ?? policy.employer };
  const preview = ready.length ? (() => {
    const all = ready.flatMap((b) => I[b].positions);
    const groups = [...new Set(all.map(groupKey))];
    const ownerOf = (g) => { const p = all.find((x) => groupKey(x) === g); return F.invOwner?.[g] || defaultOwner(H, p.broker, p.accountName, F.me, p.acctTail); };
    // an old combined entry is replaced when any account of that name in this file has its owner
    const replaced = (b, name, owner) => groups.some((g) => { const p = all.find((x) => groupKey(x) === g); return p.acctTail && p.broker === b && slug(p.accountName) === slug(name) && ownerOf(g) === owner; });
    return `<div class="fm-tile s4"><h3 class="fm-name sm">Check before saving</h3>
      <p class="sub">Nothing is saved yet. Set whose each account is (or leave it out), mark the one Fidelity manages for you, and fix any "Kind" that's wrong. Your choices are remembered for next month.</p>
      ${!policy.employer ? `<label class="inv-emp">Your employer's ticker, for ESPP and RSU shares <input type="text" data-iempup value="${esc(F.invEmp || "")}" placeholder="e.g. ACME" style="text-transform:uppercase"><span class="sub">Counts it as employer stock and keeps it out of any managed basket.</span></label>` : ""}
      ${groups.map((g) => { const list = all.filter((p) => groupKey(p) === g), name = list[0].accountName, tail = list[0].acctTail, b0 = list[0].broker;
        const own = F.invOwner?.[g] || defaultOwner(H, b0, name, F.me, tail);
        const prev = accts[keyFor(b0, own, name, tail)], legacy = tail && own !== "skip" ? legacyOf(H, b0, name).filter((a) => a.owner === own) : [];
        const others = tail ? [] : (H.accounts || []).filter((a) => a.broker === b0 && slug(a.name) === slug(name) && a.owner !== own);
        const who = (k) => esc((OWNERS.find(([x]) => x === k) || [, k])[1]);
        const stocks = list.filter((p) => p.kind === "stock").length, mgd = F.invManaged?.[g] ?? prev?.managed ?? (list[0].broker === "fidelity" && stocks >= 50);
        return `<div class="inv-acct"><div class="inv-acct-h"><b>${esc(withTail(name, tail))}</b><span class="sub">${esc(ACCOUNT_TYPES[accountType(name)] || "")} · ${list.length} holdings · ${list[0].currency === "INR" ? inr(list.reduce((t, p) => t + p.value, 0)) : usd(list.reduce((t, p) => t + p.value, 0))}</span>
          ${list[0].broker === "fidelity" && stocks >= 5 ? `<label class="inv-mgd"><input type="checkbox" data-imgd="${esc(g)}"${mgd ? " checked" : ""}> Managed by Fidelity (FidFolios)</label>` : ""}
          <label class="inv-own">Whose<select data-iown="${esc(g)}">${[...OWNERS, SKIP].map(([k, l]) => `<option value="${k}"${k === own ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
          ${prev && own !== "skip" && !tail ? (() => { const n = (H.positions || []).filter((p) => p.account === prev.key), v = n.reduce((t, p) => t + (p.value || 0), 0);
            return `<p class="inv-note">This replaces ${who(own)}'s saved "${esc(name)}" (${prev.country === "IN" ? inr(v) : usd(v)}, ${fmtD(n.map((p) => p.asOf).sort()[0])}). If this file is someone else's account, change Whose.</p>`; })() : ""}
          ${prev && tail && own !== "skip" && prev.owner !== own ? `<p class="inv-note">Saved as ${who(prev.owner)}'s. Saving makes it ${who(own)}'s.</p>` : ""}
          ${tail && own !== "skip" && !legacy.length && legacyOf(H, b0, name).some((a) => !replaced(b0, name, a.owner)) ? (() => { const left = legacyOf(H, b0, name).filter((a) => !replaced(b0, name, a.owner)).map((a) => who(a.owner)).join(" and ");
            return `<p class="inv-note">An older "${esc(name)}" saved as ${left}'s, from before same-named accounts were told apart, stays until ${left}'s next upload replaces it. If it held this account too, this account counts twice until then.</p>`; })() : ""}
          ${legacy.length ? `<p class="sub">Replaces the "${esc(name)}" saved before same-named accounts were told apart (${legacy.reduce((t, a) => t + (H.positions || []).filter((p) => p.account === a.key).length, 0)} holdings, all such accounts together).</p>` : ""}
          ${others.length && own !== "skip" ? `<p class="sub">Already saved: an account with this name for ${others.map((a) => who(a.owner)).join(" and ")}. This one is kept separately as ${who(own)}'s.</p>` : ""}
          ${own === "skip" ? `<p class="sub">Left out: nothing from this account is saved or counted.</p>` : `<details class="inv-rows"${list.length > 25 ? "" : " open"}><summary>${list.length} holdings${mgd ? ` · <span data-imcount>${list.filter((p) => p.kind === "stock" && classify(p, pol, ov) !== "employer").length}</span> stocks in the managed basket` : ""}</summary>
          <div class="fam-scroll"><table class="inv-table"><tr><th>Holding</th><th class="n">Qty</th><th class="n">Value</th><th class="n">Cost</th><th>Kind</th></tr>
          ${list.map((p) => { const k = p.isin || p.symbol, c = classify(p, pol, ov);
            return `<tr${p.kind === "stock" ? " data-istock" : ""}><td><b>${esc(p.symbol)}</b>${p.name !== p.symbol ? `<br><span class="sub">${esc(p.name.slice(0, 50))}</span>` : ""}</td><td class="n">${p.quantity?.toLocaleString("en-US", { maximumFractionDigits: 3 }) ?? "–"}</td>
              <td class="n">${p.currency === "INR" ? inrFull(p.value) : usd(p.value)}</td><td class="n">${p.cost == null ? "–" : p.currency === "INR" ? inrFull(p.cost) : usd(p.cost)}</td>
              <td><select data-icls="${esc(k)}">${CLASSES.map(([v, l]) => `<option value="${v}"${v === c ? " selected" : ""}>${l}</option>`).join("")}</select></td></tr>`; }).join("")}</table></div></details>`}</div>`; }).join("")}
      <div class="inv-save"><span class="sub">Saved to the private Family repo: ticker or ISIN, name, quantity, price, value, cost, the account's name and its number's last 4 (to tell same-named accounts apart). Never saved: the file itself, full account or client numbers, PAN, or individual trades.</span>
        <button class="fm-btn pri" data-iact="save"${F.invSaving ? " disabled" : ""}>${F.invSaving ? "Saving…" : "Save these holdings"}</button></div></div>`;
  })() : "";
  // Target-date funds: today's mix, from the fund's fact sheet (once a quarter)
  const tds = new Map();
  for (const p of [...(H.positions || []), ...ready.flatMap((b) => I[b].positions)]) if (classify(p, pol, ov) === "mixed") tds.set(p.isin || p.symbol, p);
  const ltSaved = {};
  for (const src of [D.invPrices?.lookThrough || {}, H.lookThrough || {}]) for (const [k, v] of Object.entries(src)) if (!ltSaved[k] || (v.asOf || "") >= (ltSaved[k].asOf || "")) ltSaved[k] = v;
  const ltBox = tds.size ? `<div class="fm-tile s4 inv-lt"><h3 class="fm-name sm">Target-date funds: what's inside</h3>
    <p class="sub">A target-date fund is a ready-made mix of stocks and bonds. Type today's split from its fact sheet (NetBenefits → the fund → Composition), once a quarter, so the dashboard counts its stocks as stocks and its bonds as bonds.</p>
    ${[...tds].map(([k, p]) => { const v = (F.invLT ||= {})[k] || ltSaved[k] || {}, tot = LT_KEYS.reduce((t, [f]) => t + (+v[f] || 0), 0);
      return `<div class="inv-ltrow"><b>${esc(p.name)}</b><span class="sub">${v.asOf ? `as of ${fmtD(v.asOf)}` : "not set yet"}</span>
        <div class="inv-ltin">${LT_KEYS.map(([f, l]) => `<label>${l}<input type="number" min="0" max="100" step="0.1" data-ilt="${esc(k)}:${f}" value="${v[f] ?? ""}">%</label>`).join("")}<label>As of<input type="date" data-ilt="${esc(k)}:asOf" value="${v.asOf || ""}"></label>
        <span class="${Math.abs(tot - 100) < 0.6 ? "up" : "down"}">${tot ? `${tot.toFixed(1)}%` : ""}</span></div></div>`; }).join("")}
    ${D.inv ? `<div class="inv-save"><span class="sub">Should add up to 100%.</span><button class="fm-btn" data-iact="savelt">Save the mix</button></div>` : `<p class="sub">Saved with the holdings.</p>`}</div>` : "";
  const saved = (H.accounts || []).length ? `<div class="fm-tile s4"><h3 class="fm-name sm">Saved accounts</h3><p class="sub">Each upload refreshes the accounts in its file. Remove one you no longer have, or one counted twice (an account that shows in both logins under two numbers).</p>
    <table class="inv-table">${H.accounts.map((a) => { const n = (H.positions || []).filter((p) => p.account === a.key), v = n.reduce((t, p) => t + (p.value || 0), 0), d = n.map((p) => p.asOf).sort()[0];
      return `<tr><td><b>${esc(withTail(a.name, a.last4))}</b><br><span class="sub">${esc((OWNERS.find(([k]) => k === a.owner) || [, a.owner])[1])} · ${esc(ACCOUNT_TYPES[a.type] || a.type)}${a.managed ? " · managed by Fidelity" : ""}</span></td><td class="n">${a.country === "IN" ? inr(v) : usd(v, true)}</td><td>${fmtD(d)}</td>
        <td class="n">${F.invRm === a.key ? `<button class="fm-btn sm" data-iact="rmacct" data-k="${esc(a.key)}">Remove it</button> <button class="fm-link" data-iact="rmcancel">Keep</button>` : `<button class="fm-link" data-iact="rmask" data-k="${esc(a.key)}">Remove</button>`}</td></tr>`; }).join("")}</table></div>` : "";
  const fxBox = `<div class="fm-tile s4 inv-fx"><div><b>₹ per $</b> <span class="sub">${fx ? `${fx.usdInr.toFixed(2)} · ${esc(fx.source || "")} · ${fmtD(fx.date)}` : "not set"}${F.fxAuto ? ` · today's rate ${F.fxAuto.rate.toFixed(2)} (${esc(F.fxAuto.source)})` : ""}</span></div>
    <div class="inv-fxrow"><input type="number" step="0.01" min="40" max="200" data-ifx value="${F.invFx ?? (F.fxAuto?.rate ?? fx?.usdInr ?? "")}" placeholder="e.g. 85.10"><span class="sub">Saved with the holdings. The Sunday routine keeps it current.</span></div></div>`;
  return `<div class="fm-bento">
    ${box("fidelity", "Fidelity (US)", "Fidelity.com → Accounts &amp; Trade → Portfolio → <b>Positions</b> → Download (CSV). One file covers every account on your login, including linked 401(k)s.", ".csv,text/csv")}
    ${box("zerodha", "Zerodha (India)", "console.zerodha.com → Portfolio → <b>Holdings</b> → Download (XLSX or CSV). Stocks, ETFs and Coin mutual funds come in one file.", ".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv")}
    ${fxBox}${preview}${ltBox}${saved}
    <p class="fm-intro">Once a month is enough: holdings rarely change. The Sunday routine refreshes prices and the ₹/$ rate in between. <button class="fm-link" data-iact="prices">Refresh prices now</button>${F.invRun ? ` · <span class="sub">Fetching prices… usually 2–4 minutes. <button class="fm-link" data-act="reload">Check now</button></span>` : ""}</p></div>`;
}

/* ── Our policy ── */
function policyHTML(D, F, today) {
  const P = (F.invPol ||= structuredClone(currentPolicy(D, today)));
  const tsum = P.targets.filter(notEmployer).reduce((t, x) => t + (+x.target || 0), 0);
  return `<div class="fm-bento"><div class="fm-tile s4 inv-pol">
    <h3 class="fm-name sm">Our investment policy</h3>
    <p class="sub">One page you agree on once a year: a target share for each kind of investment, the range it may drift in before you rebalance, and a few rules. The dashboard measures you against it. ${P.status === "approved" ? `Approved ${fmtD(P.approvedAt)}.` : "This one is <b>suggested</b> from your age and retirement date; change anything, then approve it."}</p>
    <div class="fam-scroll"><table class="inv-table"><tr><th>Kind</th><th class="n">Target %</th><th class="n">Lowest %</th><th class="n">Highest %</th></tr>
    ${P.targets.map((t, i) => t.class === "employer" ? `<tr><td>${esc(CLASS_LABEL[t.class])}${P.employer ? ` (${esc(P.employer)})` : ""}<br><span class="sub">part of US stocks above: only a cap</span></td><td class="n sub">–</td><td class="n sub">–</td><td class="n"><input type="number" min="0" max="100" step="1" data-ipol="${i}:max" value="${t.max}"></td></tr>`
      : `<tr><td>${esc(CLASS_LABEL[t.class])}${t.class === "us" ? `<br><span class="sub">including ${esc(P.employer || "employer stock")}</span>` : ""}</td>${["target", "min", "max"].map((k) => `<td class="n"><input type="number" min="0" max="100" step="1" data-ipol="${i}:${k}" value="${t[k]}"></td>`).join("")}</tr>`).join("")}
    <tr><td><b>Targets add up to</b></td><td class="n"><b data-itsum class="${tsum === 100 ? "up" : "down"}">${tsum}%</b></td><td colspan="2" class="sub">Should be 100%.</td></tr></table></div>
    <div class="inv-rules">
      <label>No single stock above <input type="number" min="1" max="100" data-irule="maxSingleStock" value="${P.rules?.maxSingleStock ?? 10}"> %</label>
      <label>India between <input type="number" min="0" max="100" data-irule="indiaMin" value="${P.rules?.indiaMin ?? 8}"> and <input type="number" min="0" max="100" data-irule="indiaMax" value="${P.rules?.indiaMax ?? 20}"> %</label>
      <label>Employer's ticker <input type="text" data-iemp value="${esc(P.employer || "")}" placeholder="e.g. the stock you get through ESPP" style="text-transform:uppercase"></label>
      <label class="inv-chk"><input type="checkbox" data-itax ${P.usTaxpayer !== false ? "checked" : ""}> We're US tax residents (turns on the Indian-fund and FBAR checks)</label></div>
    <div class="inv-save"><span class="sub">The Research desk's "Investment policy" prompt will be able to draft this for you later.</span><button class="fm-btn pri" data-iact="approve"${tsum === 100 ? "" : " disabled"}>${P.status === "approved" ? "Save changes" : "Approve this policy"}</button></div></div></div>`;
}

// Look-through entries that add up to about 100%, as numbers.
function cleanLT(m) {
  const out = {};
  for (const [k, v] of Object.entries(m)) {
    const e = Object.fromEntries(LT_KEYS.map(([f]) => [f, +v[f] || 0])), tot = Object.values(e).reduce((a, b) => a + b, 0);
    if (Math.abs(tot - 100) < 0.6) out[k] = { ...e, asOf: v.asOf || new Date().toISOString().slice(0, 10), source: "fact sheet (typed)" };
  }
  return out;
}

/* ── events ── */
export function wireInvest(root, D, ctx) {
  const { F, store, draw, flash, today, me } = ctx;
  const box = root.querySelector(".inv");
  if (!box) return;
  // The "N stocks in the managed basket" count follows the Kind selects (employer shares stay out).
  const recount = () => { for (const acct of box.querySelectorAll(".inv-acct")) { const c = acct.querySelector("[data-imcount]"); if (c) c.textContent = [...acct.querySelectorAll("tr[data-istock] [data-icls]")].filter((s) => s.value !== "employer").length; } };
  // A new snapshot whenever the routine has priced things since the last one (quietly).
  const C = computeInvest(D, today), snaps = D.invSnapshots?.snapshots || [], last = snaps.map((s) => s.date).sort().at(-1);
  // Also when the first benchmark levels arrive: the latest snapshot without them is redone, so
  // growth can be measured from now instead of from the next weekly price update.
  const lastSnap = snaps.find((s) => s.date === last), hasBench = (x) => Object.values(x?.bench || x || {}).some((v) => v != null);
  const firstBench = lastSnap && !hasBench(lastSnap) && Object.values(D.invPrices?.benchmarks || {}).some((v) => v?.level != null) && (D.invPrices.asOf || "") >= last;
  if (C && !F.invSnapTried && (!last || firstBench || (D.invPrices?.asOf && D.invPrices.asOf > last && last < today))) {
    F.invSnapTried = true;
    store.update("investments/snapshots.json", { snapshots: [] }, (s) => ({ snapshots: withSnapshot(s.snapshots, C, D, today, firstBench ? last : null) }), "family: investments snapshot").then(draw).catch(() => {});
  }
  if ((F.invStep === "upload" || !C) && !F.fxAuto && !F.fxTried) {
    F.fxTried = true;
    fetch("https://api.frankfurter.app/latest?from=USD&to=INR").then((r) => r.json()).then((j) => { if (j?.rates?.INR) { F.fxAuto = { rate: j.rates.INR, date: j.date, source: "frankfurter.app (ECB)" }; draw(); } }).catch(() => {});
  }
  box.addEventListener("input", (e) => researchInput(e.target, box));
  box.addEventListener("change", async (e) => {
    const t = e.target;
    if (researchChange(t, F, draw, box)) return;
    if (t.dataset.ifile) return readFile(t.dataset.ifile, t.files?.[0]);
    if (t.dataset.iown) { (F.invOwner ||= {})[t.dataset.iown] = t.value; return draw(); }
    if (t.dataset.imgd) { (F.invManaged ||= {})[t.dataset.imgd] = t.checked; return draw(); }
    // Text boxes fire "change" as they lose focus: redraw after that, not during it.
    if (t.dataset.iempup !== undefined) {
      // In place, not a redraw (a redraw while the box loses focus can swallow the next click).
      const prevEmp = F.invEmp; F.invEmp = t.value.trim().toUpperCase();
      for (const sel of box.querySelectorAll("[data-icls]")) {
        if (F.invCls?.[sel.dataset.icls]) continue;
        const sym = sel.closest("tr")?.querySelector("td b")?.textContent?.toUpperCase();
        if (sym && sym === F.invEmp) sel.value = "employer"; else if (sym && prevEmp && sym === prevEmp && sel.value === "employer") sel.value = "us";
      }
      recount();
      return;
    }
    if (t.dataset.ilt) {
      const i = t.dataset.ilt.lastIndexOf(":"), k = t.dataset.ilt.slice(0, i), f = t.dataset.ilt.slice(i + 1);
      const v = ((F.invLT ||= {})[k] ||= { ...(((D.inv?.lookThrough || {})[k]) || ((D.invPrices?.lookThrough || {})[k]) || {}) });
      v[f] = f === "asOf" ? t.value : t.value === "" ? undefined : +t.value;
      const tot = LT_KEYS.reduce((a, [x]) => a + (+v[x] || 0), 0), out = t.closest(".inv-ltin")?.querySelector("span");
      if (out) { out.textContent = tot ? `${tot.toFixed(1)}%` : ""; out.className = Math.abs(tot - 100) < 0.6 ? "up" : "down"; }
      return;
    }
    if (t.dataset.icls) { (F.invCls ||= {})[t.dataset.icls] = t.value; for (const o of box.querySelectorAll(`[data-icls="${CSS.escape(t.dataset.icls)}"]`)) o.value = t.value; recount(); return; }
    if (t.dataset.ifx !== undefined) { F.invFx = +t.value || null; return; }
    if (t.dataset.ipol) {
      const [i, k] = t.dataset.ipol.split(":"); F.invPol.targets[+i][k] = +t.value;
      const tsum = F.invPol.targets.filter(notEmployer).reduce((a, x) => a + (+x.target || 0), 0), out = box.querySelector("[data-itsum]"), btn = box.querySelector("[data-iact=approve]");
      if (out) { out.textContent = `${tsum}%`; out.className = tsum === 100 ? "up" : "down"; }
      if (btn) btn.disabled = tsum !== 100;
      return;
    }
    if (t.dataset.irule) { F.invPol.rules = { ...(F.invPol.rules || {}), [t.dataset.irule]: +t.value }; return; }
    if (t.dataset.iemp !== undefined) { F.invPol.employer = t.value.trim().toUpperCase(); return; }
    if (t.dataset.itax !== undefined) { F.invPol.usTaxpayer = t.checked; return; }
  });
  box.addEventListener("dragover", (e) => { if (e.target.closest("[data-drop]")) e.preventDefault(); });
  box.addEventListener("drop", (e) => { const d = e.target.closest("[data-drop]"); if (!d) return; e.preventDefault(); readFile(d.dataset.drop, e.dataTransfer.files?.[0]); });
  async function readFile(b, file) {
    if (!file) return;
    const I = (F.invImport ||= {});
    try {
      const r = b === "fidelity" ? parseFidelity(await file.text(), today) : await parseZerodha(file, today);
      I[b] = { ...r, fileName: file.name };
    } catch (err) { I[b] = { positions: [], fileName: file.name, error: err.message || String(err) }; }
    draw();
  }
  box.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-iact]");
    if (!t || t.disabled) return;
    const act = t.dataset.iact;
    if (act === "step") { F.invStep = t.dataset.k; F.invMemo = null; if (t.dataset.k === "policy") F.invPol = null; draw(); window.scrollTo(0, 0); return; }
    try { if (await researchClick(act, t, ctx, D, box)) return; }
    catch (err) { flash("Couldn't save: " + (err.message || err), true); t.disabled = false; return; }
    if (act === "allhold") { F.invAllHold = !F.invAllHold; return draw(); }
    if (act === "prices") {
      try { await fireRoutine("family prices"); F.invRun = { at: Date.now() }; flash("Fetching prices and the ₹/$ rate. Tap Check now in a few minutes."); }
      catch (err) { flash(err instanceof RoutineError ? err.message : "Couldn't start it: " + (err.message || err), true); }
      return draw();
    }
    if (act === "approve") {
      const P = F.invPol, now = new Date().toISOString();
      P.targets = P.targets.map((x) => (x.class === "employer" ? { ...x, target: 0, min: 0 } : x));
      if (P.targets.filter(notEmployer).reduce((a, x) => a + (+x.target || 0), 0) !== 100) return flash("The targets need to add up to 100%.", true);
      const bad = P.targets.find((x) => !(x.min <= x.target && x.target <= x.max));
      if (bad) return flash(`${CLASS_LABEL[bad.class]}: the target has to sit between its lowest and highest.`, true);
      F.invPol = null; F.invStep = "doing";
      await store.update("investments/policy.json", null, () => ({ ...P, status: "approved", approvedAt: now.slice(0, 10), approvedBy: me, updatedAt: now }), "family: investment policy");
      flash("Policy saved. The dashboard now measures against it.");
      return draw();
    }
    if (act === "rmask") { F.invRm = t.dataset.k; return draw(); }
    if (act === "rmcancel") { F.invRm = null; return draw(); }
    if (act === "rmacct") {
      const k = t.dataset.k; F.invRm = null;
      // An account told apart by its last 4 is also left out of later uploads (e.g. an IRA that
      // shows in both logins under two numbers): it's back to "Leave out" in the preview, changeable.
      const gone = (D.inv?.accounts || []).find((a) => a.key === k);
      await store.update("investments/holdings.json", null, (h) => ({ ...h, accounts: (h.accounts || []).filter((a) => a.key !== k), positions: (h.positions || []).filter((p) => p.account !== k),
        ...(gone?.last4 ? { skipAccounts: [...new Set([...(h.skipAccounts || []), k])] } : {}), updatedAt: new Date().toISOString() }), "family: investments account removed");
      flash(gone?.last4 ? "Removed, and left out of later uploads." : "Removed."); return draw();
    }
    if (act === "mgdsave") {
      const k = t.dataset.k, yr = today.slice(0, 4), inv = box.querySelector("[data-iminv]")?.value, harv = box.querySelector("[data-imharv]")?.value;
      const n = (v) => (v === "" || v == null ? null : Math.round(Math.abs(+v)));
      if (inv !== "" && !(+inv > 0)) return flash("Money put in should be a dollar amount above zero.", true);
      await store.update("investments/holdings.json", null, (h) => ({ ...h, accounts: (h.accounts || []).map((a) => { if (a.key !== k) return a;
        const { invested, harvested, ...rest } = a, hv = { ...(harvested || {}) }; if (n(harv) == null) delete hv[yr]; else hv[yr] = n(harv);
        return { ...rest, ...(n(inv) ? { invested: n(inv) } : {}), ...(Object.keys(hv).length ? { harvested: hv } : {}) }; }), updatedAt: new Date().toISOString() }), "family: managed account, money put in");
      flash("Saved."); return draw();
    }
    if (act === "savelt") {
      const lt = cleanLT(F.invLT || {});
      if (!Object.keys(lt).length) return flash("Type the fund's split first.", true);
      await store.update("investments/holdings.json", null, (h) => ({ ...h, lookThrough: { ...(h.lookThrough || {}), ...lt } }), "family: target-date fund mix");
      F.invLT = {}; flash("Saved. The mix now counts what's inside the fund.");
      return draw();
    }
    if (act === "save") {
      const I = F.invImport || {}, fxIn = box.querySelector("[data-ifx]")?.value;
      const rate = +fxIn || null, fxNow = fxOf(D);
      if (!rate && !fxNow && (I.zerodha?.positions?.length || D.inv?.positions?.some((p) => p.currency === "INR"))) return flash("Add the ₹ per $ rate first, so India counts in the totals.", true);
      const lt = cleanLT(F.invLT || {}), half = Object.keys(F.invLT || {}).filter((k) => !lt[k] && Object.values(F.invLT[k]).some((v) => v !== undefined && v !== ""));
      if (half.length) return flash("A target-date fund's split doesn't add up to 100%. Fix it or clear it, then save.", true);
      F.invSaving = true; draw();
      const now = new Date().toISOString(), owner = F.invOwner || {}, mgd = F.invManaged || {}, ov = F.invCls || {};
      try {
        await store.update("investments/holdings.json", null, (h0) => {
          const h = { positions: [], accounts: [], sources: {}, classOverrides: {}, skipAccounts: [], ...(h0 || {}) };
          for (const b of ["fidelity", "zerodha"]) {
            const r = I[b]; if (!r?.positions?.length) continue;
            // An upload replaces only the accounts in that file, so a second login (e.g. Archana's) adds to it.
            let saved = 0;
            // Saved before accounts carried their last 4: the old combined entry is replaced by this file's.
            const h00 = { accounts: [...h.accounts] }; // decide owners against what was saved before this upload
            for (const nk of new Set(r.positions.map(groupKey))) {
              const list = r.positions.filter((p) => groupKey(p) === nk), name = list[0].accountName, tail = list[0].acctTail;
              const own = owner[nk] || defaultOwner({ ...h, accounts: h00.accounts }, b, name, me, tail);
              // only the same person's old entry: Archana's "Traditional IRA" never replaces Lokesh's
              const legacy = new Set(tail ? legacyOf(h, b, name).filter((a) => a.owner === own).map((a) => a.key) : []);
              if (legacy.size) { h.positions = h.positions.filter((p) => !legacy.has(p.account)); h.accounts = h.accounts.filter((a) => !legacy.has(a.key)); }
              if (own === "skip") {
                h.skipAccounts = [...new Set([...(h.skipAccounts || []), nk])];
                // anything saved earlier as this account goes too
                const gone = new Set(h.accounts.filter((a) => a.broker === b && (tail ? a.key === nk : slug(a.name) === slug(name))).map((a) => a.key));
                h.positions = h.positions.filter((p) => !gone.has(p.account)); h.accounts = h.accounts.filter((a) => !gone.has(a.key));
                continue;
              }
              h.skipAccounts = (h.skipAccounts || []).filter((k) => k !== nk && k !== nameKey(b, name));
              const key = keyFor(b, own, name, tail), prev = h.accounts.find((a) => a.key === key);
              h.positions = h.positions.filter((p) => p.account !== key); // this upload replaces this account only
              h.accounts = h.accounts.filter((a) => a.key !== key);
              const stocks = list.filter((p) => p.kind === "stock").length, managed = mgd[nk] ?? prev?.managed ?? (b === "fidelity" && stocks >= 50);
              h.accounts.push({ key, broker: b, name, ...(tail ? { last4: tail } : {}), type: prev?.type || accountType(name), owner: own, country: list[0].country, ...(managed ? { managed: true } : {}),
                ...(prev?.invested ? { invested: prev.invested } : {}), ...(prev?.harvested ? { harvested: prev.harvested } : {}) });
              for (const p of list) { const { accountName, acctTail, ...rest } = p; h.positions.push(Object.fromEntries(Object.entries({ ...rest, account: key }).filter(([, v]) => v !== undefined))); saved++; }
            }
            h.sources = { ...h.sources, [b]: { asOf: r.asOf, uploadedAt: now, by: me, count: saved } };
          }
          h.accounts = h.accounts.filter((a) => h.positions.some((p) => p.account === a.key));
          h.classOverrides = { ...h.classOverrides, ...ov };
          if (Object.keys(lt).length) h.lookThrough = { ...(h.lookThrough || {}), ...lt };
          if (rate) h.fx = { usdInr: rate, date: today, source: F.fxAuto && Math.abs(F.fxAuto.rate - rate) < 0.005 ? F.fxAuto.source : "typed in" };
          h.updatedAt = now;
          return h;
        }, `family: investments holdings ${today}`);
        let D2 = ctx.data();
        // The suggested policy is worked out from the holdings just saved (e.g. today's India share).
        if (F.invEmp) { await store.update("investments/policy.json", null, (p) => ({ ...(p || suggestedPolicy(D2.config, today, D2.inv, fxOf(D2)?.usdInr)), employer: F.invEmp, updatedAt: now }), "family: investment policy (employer)"); D2 = ctx.data(); }
        const C2 = computeInvest(D2, today);
        if (C2) await store.update("investments/snapshots.json", { snapshots: [] }, (s) => ({ snapshots: withSnapshot(s.snapshots, C2, D2, today) }), "family: investments snapshot");
        F.invImport = {}; F.invOwner = {}; F.invCls = {}; F.invManaged = {}; F.invLT = {}; F.invEmp = undefined; F.invStep = "doing";
        flash("Holdings saved.");
      } catch (err) { flash("Couldn't save: " + (err.message || err), true); }
      F.invSaving = false;
      return draw();
    }
  });
}
