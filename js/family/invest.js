// Family → Investments: a tab of its own (the Money tab is untouched). Three steps:
//   How we're doing · Update holdings (monthly uploads from Fidelity and Zerodha) · Our policy.
// Data: investments/*.json in the private Family repo (shapes: the Family repo's CLAUDE.md).
import { parseFidelity, parseZerodha, classify, CLASSES, CLASS_LABEL, accountType, ACCOUNT_TYPES } from "./invparse.js";
import { computeInvest, suggestedPolicy, snapshotOf, fxOf } from "./invcompute.js";
import { fireRoutine, RoutineError } from "../learning/routine.js";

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
const pct = (v, d = 1, sign = true) => (v == null ? "–" : `${sign && v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
const pts = (a, b) => (a == null || b == null ? null : a - b);
const cls = (v) => (v == null ? "" : v >= 0 ? "up" : "down");
const STEPS = [["doing", "How we're doing"], ["upload", "Update holdings"], ["policy", "Our policy"]];
const OWNERS = [["lokesh", "Lokesh"], ["archana", "Archana"], ["both", "Joint"]];
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function investHTML(D, F, today) {
  const C = computeInvest(D, today);
  const step = F.invStep || (C ? "doing" : "upload");
  const nav = `<div class="inv-steps" role="group" aria-label="Investments">${STEPS.map(([k, l]) => `<button data-iact="step" data-k="${k}" aria-pressed="${k === step}">${l}</button>`).join("")}</div>`;
  const body = step === "upload" ? uploadHTML(D, F, today) : step === "policy" ? policyHTML(D, F, today) : doingHTML(D, C, F);
  return `<div class="inv">${nav}${sourcesLine(D, C)}${body}</div>`;
}

function sourcesLine(D, C) {
  const s = D.inv?.sources || {}, fx = fxOf(D), pr = D.invPrices;
  const chip = (label, x, days) => { if (!x) return `<span class="inv-chip">${label} · not uploaded</span>`; const age = Math.round((Date.now() - Date.parse(x.asOf)) / 864e5); return `<span class="inv-chip ${age > days ? "warn" : "ok"}">${label} · ${fmtD(x.asOf)}${age > days ? ` · ${age} days old` : ""}</span>`; };
  return `<div class="inv-chips">${chip("Fidelity", s.fidelity, 35)}${chip("Zerodha", s.zerodha, 35)}${pr?.asOf ? `<span class="inv-chip ok">Prices · ${fmtD(pr.asOf)}</span>` : `<span class="inv-chip">Prices · from the uploads</span>`}${fx ? `<span class="inv-chip">₹${fx.usdInr.toFixed(2)}/$ · ${fmtD(fx.date)}</span>` : ""}</div>`;
}

/* ── How we're doing ── */
function doingHTML(D, C, F) {
  if (!C) return `<div class="fm-tile s4 inv-empty"><h3 class="fm-name">Nothing uploaded yet</h3><p>Download your holdings from Fidelity and Zerodha once a month and drop the files in. About two minutes.</p><button class="fm-btn pri" data-iact="step" data-k="upload">Update holdings</button></div>`;
  const G = C.growth, P = C.policy;
  const vs = (you, bench, label) => `<div class="inv-vs"><div><b class="${cls(you)}">${pct(you)}</b><span>you</span></div><div><b>${pct(bench)}</b><span>${label}</span></div><div><b class="${cls(pts(you, bench))}">${pts(you, bench) == null ? "–" : `${pts(you, bench) >= 0 ? "+" : "−"}${Math.abs(pts(you, bench)).toFixed(1)} pts`}</b><span>${pts(you, bench) == null ? "" : pts(you, bench) >= 0 ? "ahead" : "behind"}</span></div></div>`;
  const growthNote = G.ready ? `<span class="sub">Growth ${fmtD(G.from)} – ${fmtD(G.to)}</span>` : `<span class="sub">Growth against the benchmarks starts after the next Sunday price update${G.since ? ` (tracking since ${fmtD(G.since)})` : ""}.</span>`;
  const gain = (g, gp, money) => (g == null ? `<span class="sub">Cost not in the file</span>` : `<span class="inv-gain ${cls(g)}">${g > 0 ? "+" : ""}${money(g)} <small>(${pct(gp)})</small> on what you paid</span>`);
  const top = `<div class="fm-tile s4 inv-top">
    <div class="inv-box all"><div class="inv-amt"><span class="fm-kicker">Combined · in USD</span><b>${usd(C.total.usd)}</b><span class="sub">${C.total.inr != null ? `≈ ${inr(C.total.inr)} at ₹${C.rate.toFixed(2)}/$` : "India not converted: no ₹/$ rate yet"}</span>${gain(C.combined.gain, C.combined.gainPct, (v) => usd(v))}</div>
      ${G.ready ? vs(G.combined.you, G.combined.bench, "combined benchmark") : ""}</div>
    <div class="inv-two">
      <div class="inv-box us"><span class="fm-kicker">US · held in USD</span><b class="inv-big">${usd(C.us.value)}</b><span class="sub">${C.rate ? `≈ ${inr(C.us.value * C.rate)} · ` : ""}${(C.us.value / (C.total.usd || 1) * 100).toFixed(0)}% of total</span>${gain(C.us.gain, C.us.gainPct, (v) => usd(v))}${G.ready ? vs(G.us.you, G.us.bench, "US benchmark") : ""}</div>
      <div class="inv-box in"><span class="fm-kicker">India · held in INR</span><b class="inv-big">${inr(C.india.value)}</b><span class="sub">${C.rate ? `≈ ${usd(C.india.usd)} · ${C.inPct.toFixed(0)}% of total` : "No ₹/$ rate yet"}</span>${gain(C.india.gain, C.india.gainPct, inr)}
        ${G.ready ? `${vs(G.india.you, G.india.bench, "India benchmark · in ₹")}${G.india.youUsd != null ? `<span class="sub">In dollars: you ${pct(G.india.youUsd)}, benchmark ${pct(G.india.benchUsd)} (the rupee ${G.india.fxMove >= 0 ? "rose" : "fell"} ${Math.abs(G.india.fxMove).toFixed(1)}% against the dollar).</span>` : ""}` : ""}</div></div>
    ${growthNote}
    <details class="inv-how"><summary>How these are worked out</summary><ul>
      <li><b>On what you paid</b> is today's value against the cost basis in the brokers' files (unrealized gain).</li>
      <li><b>Growth</b> runs from the first snapshot this year (or the first ever) to the newest. New money is taken out using the change in cost basis, so deposits don't count as growth.</li>
      <li><b>US benchmark</b>: your policy's US targets built from index levels: US stocks (incl. employer stock and target-date funds) → US total market, international → ex-US index, bonds → US bond index.</li>
      <li><b>India benchmark</b>: Nifty 50 TRI (dividends included), in rupees.</li>
      <li><b>Combined benchmark</b>: the two blended by your US/India split at the start, with India converted to dollars, so a falling rupee lowers it the same way it lowers your India holdings.</li>
      <li>Index levels and prices come from the Sunday routine, each with its source and date.</li></ul></details></div>`;

  const scale = Math.max(50, ...C.mix.map((m) => Math.max(m.pct, m.target?.max ?? 0))) + 5;
  const mix = `<div class="fm-tile s2"><h3 class="fm-name sm">Mix vs your target</h3>
    ${P.status !== "approved" ? `<p class="inv-banner">This is a <b>suggested</b> policy from your age and retirement date. <button class="fm-link" data-iact="step" data-k="policy">Review and approve it</button></p>` : `<p class="sub">Your policy, approved ${fmtD(P.approvedAt)}: a target share for each kind of investment and the range it may drift in before you rebalance (the dashed box).</p>`}
    <div class="inv-alloc">${C.mix.map((m) => {
      const t = m.target, w = (v) => `${(v / scale * 100).toFixed(1)}%`;
      const note = !t ? "" : t.max >= 100 && !t.target ? " · no target" : t.class === "employer" || t.target === 0 ? ` · max ${t.max}` : ` · target ${t.target} (${t.min}–${t.max})`;
      return `<div class="inv-arow"><span>${esc(m.label)}</span><div class="inv-bar">${t && t.max < 100 ? `<div class="band" style="left:${w(t.min)};width:${w(t.max - t.min)}"></div>` : ""}<div class="fill ${m.status}" style="width:${w(m.pct)}"></div></div><span class="d ${m.status}">${m.pct.toFixed(0)}%${note}</span></div>`; }).join("")}</div></div>`;

  const check = (x) => `<li><span class="i ${x.level}">${x.level === "ok" ? "✓" : x.level === "info" ? "i" : "!"}</span><div><b>${esc(x.title)}</b><span>${esc(x.text)}</span></div></li>`;
  const checks = `<div class="fm-tile s2"><h3 class="fm-name sm">Checks</h3>
    <span class="fm-kicker">Your policy's rules</span><p class="sub">Limits in your policy beyond the target mix, checked by code every time this opens.</p><ul class="inv-checks">${C.rules.map(check).join("")}</ul>
    ${C.house.length ? `<span class="fm-kicker">Housekeeping</span><p class="sub">Tax, reporting and data checks. Not part of the policy.</p><ul class="inv-checks">${C.house.map(check).join("")}</ul>` : ""}</div>`;

  const where = `<div class="fm-tile s2"><h3 class="fm-name sm">Where it sits</h3>
    <div class="inv-split"><div style="width:${100 - C.inPct}%" class="us">US ${(100 - C.inPct).toFixed(0)}%</div>${C.inPct >= 1 ? `<div style="width:${C.inPct}%" class="in" title="India ${C.inPct.toFixed(0)}%">${C.inPct >= 9 ? `IN ${C.inPct.toFixed(0)}%` : ""}</div>` : ""}</div>${C.inPct >= 1 && C.inPct < 9 ? `<p class="sub" style="margin:-4px 0 8px">India ${C.inPct.toFixed(1)}%</p>` : ""}
    <table class="inv-table"><tr><th>Account</th><th class="n">Value</th><th class="n">Share</th></tr>
    ${C.accounts.map((a) => `<tr><td>${esc(a.name)} <span class="inv-flag ${a.country === "IN" ? "in" : "us"}">${a.country}</span><br><span class="sub">${esc(ACCOUNT_TYPES[a.type] || a.type)} · ${esc((OWNERS.find(([k]) => k === a.owner) || [, "Lokesh"])[1])}</span></td><td class="n">${a.currency === "INR" ? `${inr(a.inr)}<br><span class="sub">${usd(a.usd, true)}</span>` : usd(a.usd, true)}</td><td class="n">${a.share.toFixed(0)}%</td></tr>`).join("")}</table></div>`;

  const maxS = P.rules?.maxSingleStock ?? 10;
  const hold = `<div class="fm-tile s4"><h3 class="fm-name sm">Biggest holdings</h3><div class="fam-scroll"><table class="inv-table">
    <tr><th>Holding</th><th>Where</th><th>Kind</th><th class="n">Value</th><th class="n">Share</th><th class="n">On what you paid</th><th>Flag</th></tr>
    ${C.holdings.slice(0, F.invAllHold ? 500 : 12).map((h) => `<tr><td><b>${esc(h.symbol)}</b>${h.name && h.name !== h.symbol ? `<br><span class="sub">${esc(h.name.slice(0, 48))}</span>` : ""}</td><td>${esc(h.accounts.join(", "))}</td><td>${esc(CLASS_LABEL[h.cls])}</td>
      <td class="n">${h.currency === "INR" ? `${inr(h.value)}<br><span class="sub">${usd(h.usd, true)}</span>` : usd(h.usd, true)}</td><td class="n">${h.share.toFixed(1)}%</td><td class="n ${cls(h.gainPct)}">${pct(h.gainPct)}</td>
      <td>${(h.kind === "stock" || h.cls === "employer") && h.share > maxS ? `<span class="inv-chip warn">over ${maxS}%</span>` : ""}${h.country === "IN" && h.kind === "mf" && P.usTaxpayer !== false ? `<span class="inv-chip warn">PFIC?</span>` : ""}</td></tr>`).join("")}</table></div>
    ${C.holdings.length > 12 ? `<button class="fm-link" data-iact="allhold">${F.invAllHold ? "Show the top 12" : `Show all ${C.holdings.length}`}</button>` : ""}
    <p class="sub">Coming next: each holding against its own benchmark, the 3- and 5-year projection, the quarterly Risk review and the Research desk.</p></div>`;

  return `<div class="fm-bento">${top}${mix}${checks}${where}${hold}</div>`;
}

/* ── Update holdings ── */
function uploadHTML(D, F, today) {
  const I = (F.invImport ||= {}), H = D.inv || {}, fx = fxOf(D);
  const policy = D.invPolicy || suggestedPolicy(D.config, today);
  const box = (b, label, how, accept) => {
    const r = I[b], src = H.sources?.[b];
    return `<div class="fm-tile s2 inv-up"><h3 class="fm-name sm">${label}</h3><p class="sub">${how}</p>
      <label class="inv-drop" data-drop="${b}"><input type="file" accept="${accept}" data-ifile="${b}" hidden><b>${r ? `${esc(r.fileName)} · ${r.positions.length} holdings` : "Choose or drop the file"}</b><span class="sub">${src ? `Last upload: ${fmtD(src.asOf)} · ${src.count} holdings` : "Not uploaded yet"}</span></label>
      ${r?.warnings?.length ? `<p class="inv-err">${r.warnings.map(esc).join(" ")}</p>` : ""}${r?.error ? `<p class="inv-err">${esc(r.error)}</p>` : ""}</div>`;
  };
  const ready = ["fidelity", "zerodha"].filter((b) => I[b]?.positions?.length);
  const ov = { ...(H.classOverrides || {}), ...(F.invCls || {}) };
  const accts = Object.fromEntries((H.accounts || []).map((a) => [a.key, a]));
  const preview = ready.length ? (() => {
    const all = ready.flatMap((b) => I[b].positions);
    const groups = [...new Set(all.map((p) => `${p.broker}:${slug(p.accountName)}`))];
    return `<div class="fm-tile s4"><h3 class="fm-name sm">Check before saving</h3>
      <p class="sub">Nothing is saved yet. Set whose each account is, and fix any "Kind" that's wrong. Your choice is remembered for next month.</p>
      ${groups.map((g) => { const list = all.filter((p) => `${p.broker}:${slug(p.accountName)}` === g), name = list[0].accountName, own = F.invOwner?.[g] || accts[g]?.owner || "lokesh";
        return `<div class="inv-acct"><div class="inv-acct-h"><b>${esc(name)}</b><span class="sub">${esc(ACCOUNT_TYPES[accountType(name)] || "")} · ${list.length} holdings · ${list[0].currency === "INR" ? inr(list.reduce((t, p) => t + p.value, 0)) : usd(list.reduce((t, p) => t + p.value, 0))}</span>
          <label class="inv-own">Whose<select data-iown="${esc(g)}">${OWNERS.map(([k, l]) => `<option value="${k}"${k === own ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
          <div class="fam-scroll"><table class="inv-table"><tr><th>Holding</th><th class="n">Qty</th><th class="n">Value</th><th class="n">Cost</th><th>Kind</th></tr>
          ${list.map((p) => { const k = p.isin || p.symbol, c = classify(p, policy, ov);
            return `<tr><td><b>${esc(p.symbol)}</b>${p.name !== p.symbol ? `<br><span class="sub">${esc(p.name.slice(0, 50))}</span>` : ""}</td><td class="n">${p.quantity?.toLocaleString("en-US", { maximumFractionDigits: 3 }) ?? "–"}</td>
              <td class="n">${p.currency === "INR" ? inr(p.value) : usd(p.value)}</td><td class="n">${p.cost == null ? "–" : p.currency === "INR" ? inr(p.cost) : usd(p.cost)}</td>
              <td><select data-icls="${esc(k)}">${CLASSES.map(([v, l]) => `<option value="${v}"${v === c ? " selected" : ""}>${l}</option>`).join("")}</select></td></tr>`; }).join("")}</table></div></div>`; }).join("")}
      <div class="inv-save"><span class="sub">Saved to the private Family repo: ticker or ISIN, name, quantity, price, value, cost and the account's name. Never saved: the file itself, account or client numbers, PAN, or individual trades.</span>
        <button class="fm-btn pri" data-iact="save"${F.invSaving ? " disabled" : ""}>${F.invSaving ? "Saving…" : `Save ${all.length} holdings`}</button></div></div>`;
  })() : "";
  const fxBox = `<div class="fm-tile s4 inv-fx"><div><b>₹ per $</b> <span class="sub">${fx ? `${fx.usdInr.toFixed(2)} · ${esc(fx.source || "")} · ${fmtD(fx.date)}` : "not set"}${F.fxAuto ? ` · today's rate ${F.fxAuto.rate.toFixed(2)} (${esc(F.fxAuto.source)})` : ""}</span></div>
    <div class="inv-fxrow"><input type="number" step="0.01" min="40" max="200" data-ifx value="${F.invFx ?? (F.fxAuto?.rate ?? fx?.usdInr ?? "")}" placeholder="e.g. 85.10"><span class="sub">Saved with the holdings. The Sunday routine keeps it current.</span></div></div>`;
  return `<div class="fm-bento">
    ${box("fidelity", "Fidelity (US)", "Fidelity.com → Accounts &amp; Trade → Portfolio → <b>Positions</b> → Download (CSV). One file covers every account on your login, including linked 401(k)s.", ".csv,text/csv")}
    ${box("zerodha", "Zerodha (India)", "console.zerodha.com → Portfolio → <b>Holdings</b> → Download (XLSX or CSV). Stocks, ETFs and Coin mutual funds come in one file.", ".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv")}
    ${fxBox}${preview}
    <p class="fm-intro">Once a month is enough: holdings rarely change. The Sunday routine refreshes prices and the ₹/$ rate in between. <button class="fm-link" data-iact="prices">Refresh prices now</button>${F.invRun ? ` · <span class="sub">Fetching prices… usually 2–4 minutes. <button class="fm-link" data-act="reload">Check now</button></span>` : ""}</p></div>`;
}

/* ── Our policy ── */
function policyHTML(D, F, today) {
  const P = (F.invPol ||= structuredClone(D.invPolicy || suggestedPolicy(D.config, today)));
  const tsum = P.targets.reduce((t, x) => t + (+x.target || 0), 0);
  return `<div class="fm-bento"><div class="fm-tile s4 inv-pol">
    <h3 class="fm-name sm">Our investment policy</h3>
    <p class="sub">One page you agree on once a year: a target share for each kind of investment, the range it may drift in before you rebalance, and a few rules. The dashboard measures you against it. ${P.status === "approved" ? `Approved ${fmtD(P.approvedAt)}.` : "This one is <b>suggested</b> from your age and retirement date; change anything, then approve it."}</p>
    <div class="fam-scroll"><table class="inv-table"><tr><th>Kind</th><th class="n">Target %</th><th class="n">Lowest %</th><th class="n">Highest %</th></tr>
    ${P.targets.map((t, i) => `<tr><td>${esc(CLASS_LABEL[t.class])}</td>${["target", "min", "max"].map((k) => `<td class="n"><input type="number" min="0" max="100" step="1" data-ipol="${i}:${k}" value="${t[k]}"></td>`).join("")}</tr>`).join("")}
    <tr><td><b>Targets add up to</b></td><td class="n"><b class="${tsum === 100 ? "up" : "down"}">${tsum}%</b></td><td colspan="2" class="sub">${tsum === 100 ? "" : "Should be 100%."}</td></tr></table></div>
    <div class="inv-rules">
      <label>No single stock above <input type="number" min="1" max="100" data-irule="maxSingleStock" value="${P.rules?.maxSingleStock ?? 10}"> %</label>
      <label>India between <input type="number" min="0" max="100" data-irule="indiaMin" value="${P.rules?.indiaMin ?? 8}"> and <input type="number" min="0" max="100" data-irule="indiaMax" value="${P.rules?.indiaMax ?? 20}"> %</label>
      <label>Employer's ticker <input type="text" data-iemp value="${esc(P.employer || "")}" placeholder="e.g. the stock you get through ESPP" style="text-transform:uppercase"></label>
      <label class="inv-chk"><input type="checkbox" data-itax ${P.usTaxpayer !== false ? "checked" : ""}> We're US tax residents (turns on the Indian-fund and FBAR checks)</label></div>
    <div class="inv-save"><span class="sub">The Research desk's "Investment policy" prompt will be able to draft this for you later.</span><button class="fm-btn pri" data-iact="approve"${tsum === 100 ? "" : " disabled"}>${P.status === "approved" ? "Save changes" : "Approve this policy"}</button></div></div></div>`;
}

/* ── events ── */
export function wireInvest(root, D, ctx) {
  const { F, store, draw, flash, today, me } = ctx;
  const box = root.querySelector(".inv");
  if (!box) return;
  // A new snapshot whenever the routine has priced things since the last one (quietly).
  const C = computeInvest(D, today), snaps = D.invSnapshots?.snapshots || [], last = snaps.map((s) => s.date).sort().at(-1);
  if (C && !F.invSnapTried && (!last || (D.invPrices?.asOf && D.invPrices.asOf > last && last < today))) {
    F.invSnapTried = true;
    store.update("investments/snapshots.json", { snapshots: [] }, (s) => ({ snapshots: [...(s.snapshots || []).filter((x) => x.date !== today), snapshotOf(C, D, today)] }), "family: investments snapshot").then(draw).catch(() => {});
  }
  if ((F.invStep === "upload" || !C) && !F.fxAuto && !F.fxTried) {
    F.fxTried = true;
    fetch("https://api.frankfurter.app/latest?from=USD&to=INR").then((r) => r.json()).then((j) => { if (j?.rates?.INR) { F.fxAuto = { rate: j.rates.INR, date: j.date, source: "frankfurter.app (ECB)" }; draw(); } }).catch(() => {});
  }
  box.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.dataset.ifile) return readFile(t.dataset.ifile, t.files?.[0]);
    if (t.dataset.iown) { (F.invOwner ||= {})[t.dataset.iown] = t.value; return; }
    if (t.dataset.icls) { (F.invCls ||= {})[t.dataset.icls] = t.value; return; }
    if (t.dataset.ifx !== undefined) { F.invFx = +t.value || null; return; }
    if (t.dataset.ipol) { const [i, k] = t.dataset.ipol.split(":"); F.invPol.targets[+i][k] = +t.value; return draw(); }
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
    if (act === "step") { F.invStep = t.dataset.k; if (t.dataset.k === "policy") F.invPol = null; draw(); window.scrollTo(0, 0); return; }
    if (act === "allhold") { F.invAllHold = !F.invAllHold; return draw(); }
    if (act === "prices") {
      try { await fireRoutine("family prices"); F.invRun = { at: Date.now() }; flash("Fetching prices and the ₹/$ rate. Tap Check now in a few minutes."); }
      catch (err) { flash(err instanceof RoutineError ? err.message : "Couldn't start it: " + (err.message || err), true); }
      return draw();
    }
    if (act === "approve") {
      const P = F.invPol, now = new Date().toISOString();
      F.invPol = null; F.invStep = "doing";
      await store.update("investments/policy.json", null, () => ({ ...P, status: "approved", approvedAt: now.slice(0, 10), approvedBy: me, updatedAt: now }), "family: investment policy");
      flash("Policy saved. The dashboard now measures against it.");
      return draw();
    }
    if (act === "save") {
      const I = F.invImport || {}, fxIn = box.querySelector("[data-ifx]")?.value;
      const rate = +fxIn || null, fxNow = fxOf(D);
      if (!rate && !fxNow && (I.zerodha?.positions?.length || D.inv?.positions?.some((p) => p.currency === "INR"))) return flash("Add the ₹ per $ rate first, so India counts in the totals.", true);
      F.invSaving = true; draw();
      const now = new Date().toISOString(), owner = F.invOwner || {}, ov = F.invCls || {};
      try {
        await store.update("investments/holdings.json", null, (h0) => {
          const h = { positions: [], accounts: [], sources: {}, classOverrides: {}, ...(h0 || {}) };
          for (const b of ["fidelity", "zerodha"]) {
            const r = I[b]; if (!r?.positions?.length) continue;
            h.positions = h.positions.filter((p) => p.broker !== b);
            for (const p of r.positions) {
              const key = `${b}:${slug(p.accountName)}`, prev = h.accounts.find((a) => a.key === key);
              const acct = { key, broker: b, name: p.accountName, type: prev?.type || accountType(p.accountName), owner: owner[key] || prev?.owner || "lokesh", country: p.country };
              h.accounts = [...h.accounts.filter((a) => a.key !== key), acct];
              const { accountName, ...rest } = p;
              h.positions.push(Object.fromEntries(Object.entries({ ...rest, account: key }).filter(([, v]) => v !== undefined)));
            }
            h.sources = { ...h.sources, [b]: { asOf: r.asOf, uploadedAt: now, by: me, count: r.positions.length } };
          }
          h.accounts = h.accounts.filter((a) => h.positions.some((p) => p.account === a.key));
          h.classOverrides = { ...h.classOverrides, ...ov };
          if (rate) h.fx = { usdInr: rate, date: today, source: F.fxAuto && Math.abs(F.fxAuto.rate - rate) < 0.005 ? F.fxAuto.source : "typed in" };
          h.updatedAt = now;
          return h;
        }, `family: investments holdings ${today}`);
        const D2 = ctx.data(), C2 = computeInvest(D2, today);
        if (C2) await store.update("investments/snapshots.json", { snapshots: [] }, (s) => ({ snapshots: [...(s.snapshots || []).filter((x) => x.date !== today), snapshotOf(C2, D2, today)] }), "family: investments snapshot");
        F.invImport = {}; F.invOwner = {}; F.invCls = {}; F.invStep = "doing";
        flash("Holdings saved.");
      } catch (err) { flash("Couldn't save: " + (err.message || err), true); }
      F.invSaving = false;
      return draw();
    }
  });
}
