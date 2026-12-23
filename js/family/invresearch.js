// Investments → Risk review and Research desk. Code works out the numbers (invrisk.js) right away;
// the routine (Mode I in the Family repo) runs the eight research prompts on a frozen copy of them
// and writes its report into investments/research.json. Suggested changes become proposals in
// investments/plan.json once accepted, and the next review checks them.
import { CLASS_LABEL } from "./invparse.js";
import { computeInvest, currentPolicy } from "./invcompute.js";
import { SCOPES, SCOPE_LABEL, scopeView, whatIf, WI_TO, profileOf, researchInputs, RISK_LEVELS } from "./invrisk.js";
import { fireRoutine, RoutineError } from "../learning/routine.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtD = (iso) => (iso ? new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
const pct = (v, d = 1, sign = true) => (v == null ? "–" : `${sign && v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}%`);
const moneyIn = (base) => (n, compact = true) => {
  if (n == null) return "–";
  const a = Math.abs(n), s = n < 0 ? "−" : "";
  if (base === "INR") return a >= 1e7 ? `${s}₹${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${s}₹${(a / 1e5).toFixed(1)} L` : `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
  return compact && a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : compact && a >= 1e4 ? `${s}$${Math.round(a / 1e3)}k` : `${s}$${Math.round(a).toLocaleString("en-US")}`;
};
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// The eight prompts (Lokesh's "AI Prompt – Investments"), each run by the routine in the style of
// the named desk, on these holdings. `subject` = what the prompt needs typed; the rest is filled in.
export const KINDS = {
  ips: { group: "yearly", who: "BlackRock-style portfolio strategist", title: "Investment policy", what: "Target mix and ranges, core vs satellite funds, a benchmark, rebalancing triggers, where to hold what for tax, and a monthly investing plan. Its mix can become your policy draft.", every: 365 },
  risk: { group: "quarterly", who: "Bridgewater-style risk analyst", title: "Portfolio risk review", what: "How the holdings move together, rate and currency exposure, a recession test, the 3 biggest risks with hedges, and rebalancing in exact percentages. Shows on Risk review.", every: 91 },
  income: { group: "quarterly", who: "Harvard endowment-style income strategist", title: "Income plan", what: "How the money becomes a monthly income in retirement: dividend safety and payout checks on what you hold, and an income table. Most useful from about 58.", note: "Monthly income goal or amount (optional)" },
  screen: { group: "ondemand", who: "Goldman Sachs-style equity analyst", title: "Find candidates", what: "A screen for stocks or funds that fill a gap: valuation against the sector, growth, debt, dividend, moat, risk score and entry zones.", subject: "text", ph: "e.g. international dividend payers with little overlap with what we own" },
  dcf: { group: "ondemand", who: "Morgan Stanley-style banker", title: "Value a stock (DCF)", what: "Undervalued, fair or overvalued: 5-year cash flows, WACC, terminal value, a sensitivity table, and what would break the model. Best on your biggest single stocks.", subject: "stock" },
  sector: { group: "ondemand", who: "Bain-style partner", title: "Compare a sector", what: "The top competitors side by side (size, margins, moats, share trends), the sector's threats, and one best pick, before you add to it.", subject: "text", ph: "e.g. Indian private banks" },
  earnings: { group: "timing", who: "JPMorgan-style research analyst", title: "Before earnings", what: "The last 4 quarters against estimates, what's expected, what the options market prices in, bull and bear case, and buy before, sell before or wait.", subject: "stock" },
  technical: { group: "timing", who: "Citadel-style quant", title: "Technical read", what: "Trend, support and resistance, moving averages, RSI and MACD in plain English, an entry, stop and target. For a buy or sell you've already decided on.", subject: "stock" },
};
const GROUPS = [["yearly", "Set the yardstick · once a year"], ["quarterly", "Review what we have · each quarter"], ["ondemand", "Check an idea before you act · when you need it"], ["timing", "Timing · only for single stocks you trade"]];
const HEAT_COLS = ["Concentration", "Moves with the S&P 500", "Rate sensitivity", "Recession drawdown", "Liquidity", "Currency"];

const itemsOf = (D) => [...(D.invResearch?.items || [])].sort((a, b) => ((a.requestedAt || "") < (b.requestedAt || "") ? 1 : -1));
const latest = (D, kind, scope, ready) => itemsOf(D).find((x) => x.kind === kind && x.scope === scope && (!ready || x.status === "ready"));
// The newest screen started from one change ({change}) or one hedge ({risk}) of report `rid`.
const screenFor = (D, rid, key) => itemsOf(D).find((y) => y.kind === "screen" && y.from?.id === rid && (key.change != null ? y.from.change === key.change : y.from.risk === key.risk));
// What a screen was seeded from, for its brief.
function seedOf(src, from) {
  if (from.change != null) { const c = src?.result?.changes?.find((y) => y.id === from.change); return c && { subject: c.title, note: c.detail || "" }; }
  const r = src?.result?.risks?.[from.risk]; return r?.hedge && { subject: `Hedge: ${r.title}`, note: r.hedge };
}
// A hedge worth screening for (not "None needed").
const hedgeable = (r) => !!r?.hedge && !/^\s*(none|no hedge|not needed|nothing)\b/i.test(r.hedge);
const SEARCH = `<svg class="inv-ico" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`;
// The "Find candidates" control for one change or hedge of report x: start it, or show the screen it started.
function findBtn(D, x, key, label) {
  const s = screenFor(D, x.id, key), tag = label ? `<span class="inv-findl">${esc(label)}</span>` : "";
  if (s?.status === "pending") return `<div class="inv-find">${tag}<button class="inv-findb busy" data-iact="open" data-k="${esc(s.id)}"><span class="inv-spin"></span>Finding candidates… see it</button></div>`;
  if (s?.status === "ready") return `<div class="inv-find">${tag}<button class="inv-findb done" data-iact="open" data-k="${esc(s.id)}">${SEARCH}See the candidates <span class="sub">${fmtD(s.draftedAt)}</span></button><button class="fm-link" data-iact="screenfrom" data-k="${esc(x.id)}" ${key.change != null ? `data-c="${esc(key.change)}"` : `data-r="${key.risk}"`}>Run again</button></div>`;
  return `<div class="inv-find">${tag}<button class="inv-findb" data-iact="screenfrom" data-k="${esc(x.id)}" ${key.change != null ? `data-c="${esc(key.change)}"` : `data-r="${key.risk}"`}>${SEARCH}${s?.status === "failed" ? "Try finding candidates again" : "Find candidates for this"}</button></div>`;
}
function fromLine(x, D) {
  if (!x.from?.id) return "";
  const src = itemsOf(D).find((y) => y.id === x.from.id), what = seedOf(src, x.from);
  return `<p class="sub inv-from">From the ${esc(KINDS[src?.kind]?.title?.toLowerCase() || "report")}${src ? ` of ${fmtD(src.draftedAt || src.requestedAt)}` : ""}${what ? `: “${esc(what.subject)}”` : ""}${src ? ` · <button class="fm-link" data-iact="open" data-k="${esc(src.id)}">Open it</button>` : " (no longer saved)"}</p>`;
}
export function riskDue(D, today) { const r = latest(D, "risk", "all", true); return !r || days((r.draftedAt || r.requestedAt).slice(0, 10), today) > (KINDS.risk.every); }

function scopeBar(F, hint) {
  const s = F.invScope || "all";
  return `<div class="inv-scope"><div class="inv-steps sm" role="group" aria-label="Which holdings">${SCOPES.map(([k, l]) => `<button data-iact="scope" data-k="${k}" aria-pressed="${k === s}">${l}</button>`).join("")}</div><span class="sub">${hint}</span></div>`;
}
const pendingLine = (x, today) => `<p class="inv-pending"><span class="inv-spin" aria-hidden="true"></span>Drafting ${esc(KINDS[x.kind]?.title.toLowerCase() || "the report")}${x.subject ? ` on ${esc(x.subject)}` : ""} (${esc(SCOPE_LABEL[x.scope] || "")})… usually 5–10 minutes. <button class="fm-link" data-act="reload">Check now</button>${Date.now() - Date.parse(x.requestedAt) > 45 * 6e4 ? ` · Taking long? <button class="fm-link" data-iact="redo" data-k="${esc(x.id)}">Ask again</button>` : ""}</p>`;
const failedLine = (x) => `<p class="inv-err">Couldn't draft it${x.failNote ? `: ${esc(x.failNote)}` : "."} <button class="fm-link" data-iact="redo" data-k="${esc(x.id)}">Try again</button></p>`;
const emptyScope = (F, scope) => `<div class="fm-tile s4 inv-empty"><h3 class="fm-name sm">No ${scope === "in" ? "India" : "US"} holdings saved</h3><p>Upload the ${scope === "in" ? "Zerodha" : "Fidelity"} file on Update holdings, or look at everything.</p><button class="fm-btn" data-iact="scope" data-k="all">Look at everything</button></div>`;

function mixBars(V) {
  const scale = Math.max(30, ...V.mix.map((m) => Math.max(m.pct, m.target?.max ?? 0))) + 5, w = (v) => `${(v / scale * 100).toFixed(1)}%`;
  return `<div class="inv-alloc">${V.mix.map((m) => `<div class="inv-arow${m.within ? " sub" : ""}"><span>${esc(m.label)}</span><div class="inv-bar">${m.target ? `<div class="band" style="left:${w(m.target.min)};width:${w(m.target.max - m.target.min)}"></div>` : ""}<div class="fill ${m.status === "none" ? "ok" : m.status}" style="width:${w(m.pct)}"></div></div><span class="d ${m.status}">${m.pct.toFixed(m.pct < 1 ? 1 : 0)}%${m.target ? ` · ${m.target.min}–${m.target.max}` : ""}</span></div>`).join("")}</div>`;
}

/* ── Risk review ── */
export function riskHTML(D, C, F, today) {
  const scope = F.invScope || "all", V = scopeView(C, D, scope), money = moneyIn(V.base);
  const bar = scopeBar(F, scope === "all" ? "US and India together, in dollars." : scope === "us" ? "US accounts only, in dollars." : "Zerodha only, in rupees.");
  if (V.empty) return `${bar}<div class="fm-bento">${emptyScope(F, scope)}</div>`;
  const cur = latest(D, "risk", scope), ready = latest(D, "risk", scope, true);
  const age = ready ? days((ready.draftedAt || ready.requestedAt).slice(0, 10), today) : null;
  const head = `<div class="fm-tile s4 inv-rhead"><div><span class="fm-kicker">Quarterly · ${esc(SCOPE_LABEL[scope])}</span><h3 class="fm-name sm">${ready ? `Last review ${fmtD(ready.draftedAt || ready.requestedAt)}${age > KINDS.risk.every ? ` · <span class="down">due again</span>` : ""}` : "No review yet"}</h3>
    <p class="sub">Code works out the numbers on this page the moment it opens. The review adds the judgement: how your holdings move together, rate and currency exposure, the three biggest risks with hedges, and what to change, in exact percentages. It's run by the routine on a frozen copy of these holdings, and every number it quotes carries its source and date.</p></div>
    ${cur?.status === "pending" ? pendingLine(cur, today) : `<button class="fm-btn ${!ready || age > KINDS.risk.every ? "pri" : ""}" data-iact="run" data-k="risk">${ready ? "Run a new review" : "Run the first review"}</button>`}${cur?.status === "failed" ? failedLine(cur) : ""}</div>`;

  const mix = `<div class="fm-tile s2"><h3 class="fm-name sm">What it's made of</h3><p class="sub">${scope === "all" ? "Target-date funds counted by what's inside. The dashed box is your policy's range." : "Target-date funds counted by what's inside. Policy ranges are for everything together, so they aren't shown here."}</p>${mixBars(V)}</div>`;
  const K = V.conc, flag = (bad) => (bad ? ` class="down"` : "");
  const conc = `<div class="fm-tile s2"><h3 class="fm-name sm">Concentration and access</h3>
    <table class="inv-table"><tr><td>Holdings${K.basket ? `<br><span class="sub">the managed basket of ${K.basket.n} stocks counts as one</span>` : ""}</td><td class="n">${K.count}</td></tr>
    <tr><td>Largest single stock</td><td class="n"${flag(K.largest && K.largest.pct > K.maxSingle)}>${K.largest ? `${esc(K.largest.symbol)} ${K.largest.pct.toFixed(1)}%` : "none"}</td></tr>
    ${K.employerPct ? `<tr><td>Employer stock<br><span class="sub">policy cap ${K.maxSingle}%</span></td><td class="n"${flag(K.employerPct > K.maxSingle)}>${K.employerPct.toFixed(1)}%</td></tr>` : ""}
    <tr><td>All single stocks${K.basket ? " outside the basket" : ""}</td><td class="n">${K.singlePct.toFixed(1)}%</td></tr>
    <tr><td>Top 10 holdings</td><td class="n">${K.top10.toFixed(0)}%</td></tr>
    ${scope === "all" && V.inrShare > 0.05 ? `<tr><td>In rupees</td><td class="n">${V.inrShare.toFixed(1)}%</td></tr>` : ""}</table>
    <span class="fm-kicker" style="margin-top:10px;display:block">Where the money can be reached</span>
    <ul class="inv-liq">${V.liquidity.map((x) => `<li><b>${x.pct.toFixed(0)}%</b><span>${esc(x.label)}<br><span class="sub">${esc(x.note)}</span></span></li>`).join("")}</ul></div>`;
  const stress = `<div class="fm-tile s2"><h3 class="fm-name sm">Stress tests</h3><p class="sub">History applied to today's mix${V.base === "INR" ? ", in rupees" : ", in dollars"}. A guide to size, not a forecast.</p>
    <table class="inv-table">${V.stress.map((s) => `<tr><td><b>${esc(s.name)}</b><br><span class="sub">${esc(s.when)}</span></td><td class="n ${s.pct < 0 ? "down" : "up"}">${pct(s.pct)}<br><span class="sub">≈ ${money(s.amt)}</span></td></tr>`).join("")}</table>
    <details class="inv-how"><summary>Where these come from</summary><ul>${V.stress.map((s) => `<li><b>${esc(s.name)}:</b> ${esc(s.src)}.${s.r ? ` Used: US stocks ${s.r.us}%, international ${s.r.intl}%, India ${s.r.india}% (in ₹), bonds ${s.r.bond > 0 ? "+" : ""}${s.r.bond}%, cash ${s.r.cash}%, gold and other held flat${V.base === "USD" ? `; the rupee ${s.inrUsd}% against the dollar` : ""}.` : ""}</li>`).join("")}<li>Employer stock moves with US stocks in the history rows; its own test shows what one company's fall does alone.</li></ul></details></div>`;
  const review = ready ? `<div class="fm-tile s4 inv-review">${resultHTML(ready, D, F, today, true)}</div>` : "";
  return `${bar}<div class="fm-bento">${head}${mix}${conc}${stress}${planHTML(D, F)}${review}</div>`;
}

/* ── the plan: changes they accepted ── */
function planHTML(D, F) {
  const all = D.invPlan?.items || [], open = all.filter((x) => x.status === "accepted"), later = all.filter((x) => x.status === "later"), done = all.filter((x) => x.status === "done").slice(-5);
  const row = (x, btns) => `<li><div><b>${esc(x.text)}</b>${x.detail ? `<span class="sub">${esc(x.detail)}</span>` : ""}<span class="sub">${esc(SCOPE_LABEL[x.scope] || "")} · ${x.from === "whatif" ? "from a what-if" : "from a review"} · ${fmtD(x.at)}</span></div><div class="inv-planb">${btns}</div></li>`;
  return `<div class="fm-tile s2"><h3 class="fm-name sm">On our plan</h3><p class="sub">Changes you accepted from a review or a what-if. The next review checks whether they happened.</p>
    ${open.length ? `<ul class="inv-plan">${open.map((x) => row(x, `<button class="fm-btn sm" data-iact="planset" data-k="${esc(x.id)}" data-v="done">Done</button><button class="fm-link" data-iact="planset" data-k="${esc(x.id)}" data-v="dropped">Drop</button>`)).join("")}</ul>` : `<p class="sub"><i>Nothing yet.</i></p>`}
    ${later.length ? `<details class="inv-how"><summary>Not now (${later.length})</summary><ul class="inv-plan">${later.map((x) => row(x, `<button class="fm-link" data-iact="planset" data-k="${esc(x.id)}" data-v="accepted">Accept</button>`)).join("")}</ul></details>` : ""}
    ${done.length ? `<details class="inv-how"><summary>Done (${done.length})</summary><ul class="inv-plan">${done.map((x) => row(x, `<span class="sub">${fmtD(x.doneAt)}</span>`)).join("")}</ul></details>` : ""}</div>`;
}

/* ── a report (any of the eight) ── */
const cell = (v) => (typeof v === "number" && v >= 1 && v <= 5 && Number.isInteger(v) ? `<td class="n inv-h${v}">${v}</td>` : `<td class="n">${esc(v)}</td>`);
function resultHTML(x, D, F, today, compact) {
  const R = x.result || {}, K = KINDS[x.kind] || {}, plan = D.invPlan?.items || [];
  const meta = `<span class="fm-kicker">${esc(K.title || x.kind)} · ${esc(SCOPE_LABEL[x.scope] || "")}${x.subject ? ` · ${esc(x.subject)}` : ""}</span>`;
  const verdict = R.verdict ? `<span class="inv-verdict ${R.verdict.tone === "good" ? "good" : R.verdict.tone === "bad" ? "bad" : ""}">${esc(R.verdict.label)}</span>` : "";
  const heat = R.heat?.rows?.length ? `<h4>Risk heat map <span class="sub">1 = low risk, 5 = high</span></h4><div class="fam-scroll"><table class="inv-table inv-heat"><tr><th>Sleeve</th><th class="n">Share</th>${(R.heat.cols || HEAT_COLS).map((c) => `<th class="n">${esc(c)}</th>`).join("")}</tr>
    ${R.heat.rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="n">${r.share == null ? "–" : `${(+r.share).toFixed(0)}%`}</td>${(r.cells || []).map(cell).join("")}</tr>`).join("")}</table></div>` : "";
  // "Find candidates": a screen seeded from one change or one hedge, linked back here.
  const find = (key) => findBtn(D, x, key);
  const risks = R.risks?.length ? `<h4>The ${R.risks.length === 3 ? "3 " : ""}biggest risks</h4><ol class="inv-risks">${R.risks.map((r, i) => `<li><b>${esc(r.title)}</b>${r.text ? `<span>${esc(r.text)}</span>` : ""}${r.hedge ? `<span class="inv-hedge"><b>Hedge:</b> ${esc(r.hedge)}</span>${hedgeable(r) ? find({ risk: i }) : ""}` : ""}</li>`).join("")}</ol>` : "";
  const changes = R.changes?.length ? `<h4>Suggested changes</h4><p class="sub">Accept one and it goes on your plan; the next review checks it happened.</p><div class="inv-next">${SEARCH}<div><b>Next: find what to buy</b><span>Tap <b>Find candidates</b> on a change or a hedge. The Goldman-style analyst screens for stocks or funds that make that change without adding to the risks above, and links its answer back here.</span></div></div><ul class="inv-changes">${R.changes.map((c) => { const p = plan.find((y) => y.id === `${x.id}:${c.id}`);
    return `<li><div><b>${esc(c.title)}</b>${c.detail ? `<span class="sub">${esc(c.detail)}</span>` : ""}</div><div class="inv-planb">${p ?`<span class="inv-chip ${p.status === "later" ? "" : "ok"}">${p.status === "later" ? "Not now" : p.status === "done" ? "Done" : p.status === "dropped" ? "Dropped" : "On the plan"}</span>${p.status === "later" ? ` <button class="fm-link" data-iact="planset" data-k="${esc(p.id)}" data-v="accepted">Accept</button>` : ""}`
      : `<button class="fm-btn sm" data-iact="plan" data-k="${esc(x.id)}" data-c="${esc(c.id)}" data-v="accepted">Accept</button><button class="fm-link" data-iact="plan" data-k="${esc(x.id)}" data-c="${esc(c.id)}" data-v="later">Not now</button>`}</div>${find({ change: c.id })}</li>`; }).join("")}</ul>` : "";
  const sources = R.sources?.length ? `<details class="inv-how"${compact ? "" : " open"}><summary>Sources (${R.sources.length})</summary><ul>${R.sources.map((s) => `<li>${esc(s.what)}: ${/^https?:\/\//.test(s.url || "") ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.source)}</a>` : esc(s.source)}${s.asOf ? ` · ${esc(s.asOf)}` : ""}</li>`).join("")}</ul></details>` : "";
  const flags = R.flags?.length ? `<p class="inv-note">${R.flags.map(esc).join(" · ")}</p>` : "";
  const top = `${meta}${fromLine(x, D)}<h3 class="fm-name sm">${esc(R.headline || K.title)} ${verdict}</h3>${R.summary ? `<p class="inv-sum">${esc(R.summary)}</p>` : ""}
    <p class="sub">Drafted ${fmtD(x.draftedAt)} on the holdings of ${fmtD(x.inputs?.asOf || x.requestedAt)}${x.note ? ` · asked: “${esc(x.note)}”` : ""}. Research, not advice: check tax moves with a tax adviser.</p>`;
  if (compact) return `${top}${heat}${risks}${changes}${flags}${sources}<div class="inv-save"><span></span><button class="fm-btn" data-iact="open" data-k="${esc(x.id)}">Open the full report</button></div>`;
  const tables = (R.tables || []).map((t) => `<h4>${esc(t.title)}</h4><div class="fam-scroll"><table class="inv-table">${t.head?.length ? `<tr>${t.head.map((h, i) => `<th${i ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr>` : ""}${(t.rows || []).map((r) => `<tr>${r.map((v, i) => `<td${i ? ' class="n"' : ""}>${esc(v)}</td>`).join("")}</tr>`).join("")}</table></div>${t.note ? `<p class="sub">${esc(t.note)}</p>` : ""}`).join("");
  const sections = (R.sections || []).map((s) => `<h4>${esc(s.title)}</h4>${s.text ? `<p>${esc(s.text)}</p>` : ""}${s.bullets?.length ? `<ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}`).join("");
  const breaks = R.breaks?.length ? `<h4>What would break it</h4><ul class="inv-checks">${R.breaks.map((b) => `<li><span class="i warn">!</span><div><b>${esc(b.title)}</b><span>${esc(b.text || "")}</span></div></li>`).join("")}</ul>` : "";
  const pol = R.policy?.targets?.length ? `<div class="inv-save"><span class="sub">This report suggests a target mix: ${R.policy.targets.filter((t) => t.target > 0).map((t) => `${esc(CLASS_LABEL[t.class] || t.class)} ${t.target}%`).join(", ")}.</span><button class="fm-btn" data-iact="usepol" data-k="${esc(x.id)}">Use as our policy draft</button></div>` : "";
  return `${top}${heat}${risks}${tables}${sections}${breaks}${changes}${pol}${flags}${sources}`;
}
function memoText(x) {
  const R = x.result || {}, K = KINDS[x.kind] || {}, out = [`${K.title} · ${SCOPE_LABEL[x.scope]}${x.subject ? ` · ${x.subject}` : ""} · ${x.draftedAt?.slice(0, 10) || ""}`, "", x.from?.id ? `From report ${x.from.id}${x.subject ? `: ${x.subject}` : ""}` : "", R.headline || "", R.verdict ? `Verdict: ${R.verdict.label}` : "", R.summary || ""];
  if (R.heat?.rows?.length) out.push("", "Risk heat map (1 low – 5 high)", ["Sleeve", "Share", ...(R.heat.cols || HEAT_COLS)].join(" | "), ...R.heat.rows.map((r) => [r.name, `${r.share}%`, ...(r.cells || [])].join(" | ")));
  for (const r of R.risks || []) out.push("", `Risk: ${r.title}`, r.text || "", r.hedge ? `Hedge: ${r.hedge}` : "");
  for (const t of R.tables || []) out.push("", t.title, ...(t.head?.length ? [t.head.join(" | ")] : []), ...(t.rows || []).map((r) => r.join(" | ")));
  for (const s of R.sections || []) out.push("", s.title, s.text || "", ...(s.bullets || []).map((b) => `- ${b}`));
  for (const b of R.breaks || []) out.push(`! ${b.title}: ${b.text || ""}`);
  for (const c of R.changes || []) out.push(`Change: ${c.title}${c.detail ? ` (${c.detail})` : ""}`);
  if (R.sources?.length) out.push("", "Sources", ...R.sources.map((s) => `- ${s.what}: ${s.source}${s.url ? ` (${s.url})` : ""}${s.asOf ? ` · ${s.asOf}` : ""}`));
  return out.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim();
}

/* ── Research desk ── */
export function researchHTML(D, C, F, today) {
  if (F.invMemo) {
    const x = itemsOf(D).find((y) => y.id === F.invMemo);
    const back = `<button class="fm-link inv-back" data-iact="back">← ${F.invStep === "risk" ? "Risk review" : "Research desk"}</button>`;
    if (!x) return `${back}<div class="fm-bento"><div class="fm-tile s4"><p>That report isn't here any more.</p></div></div>`;
    const body = x.status === "ready" ? resultHTML(x, D, F, today, false) : `<span class="fm-kicker">${esc(KINDS[x.kind]?.title)} · ${esc(SCOPE_LABEL[x.scope])}${x.subject ? ` · ${esc(x.subject)}` : ""}</span>${fromLine(x, D)}${x.status === "failed" ? failedLine(x) : pendingLine(x, today)}`;
    return `${back}<div class="fm-bento"><div class="fm-tile s4 inv-memo">${body}
      ${x.status === "ready" ? `<div class="inv-save"><span class="sub">Every number should carry a source and a date; where the routine couldn't find one it says "not found" instead of estimating.</span><span class="inv-planb"><button class="fm-btn" data-iact="copy" data-k="${esc(x.id)}">Copy as text</button><button class="fm-link" data-iact="redo" data-k="${esc(x.id)}">Redraft</button></span></div>` : ""}</div></div>`;
  }
  const scope = F.invScope || "all", V = scopeView(C, D, scope);
  const bar = scopeBar(F, "Every prompt runs on these holdings only.");
  if (V.empty) return `${bar}<div class="fm-bento">${emptyScope(F, scope)}</div>`;
  const prof = profileOf(D, C, V, today), pr = D.invPolicy?.profile || {};
  const profile = `<div class="fm-tile s4"><span class="fm-kicker">Your profile · filled in for every prompt</span><h3 class="fm-name sm">The [brackets] in your prompts, from your data</h3>
    <dl class="inv-prof">${prof.fields.map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join("")}</dl>
    <details class="inv-mgdin"><summary>Change risk, tax bracket or what to avoid</summary><div class="inv-mgdform">
      <label>Risk<select data-iprof="risk"><option value="">From the policy</option>${RISK_LEVELS.map(([k, l]) => `<option value="${k}"${pr.risk === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Federal tax bracket<select data-iprof="taxBracket"><option value="">Not set</option>${[10, 12, 22, 24, 32, 35, 37].map((b) => `<option value="${b}"${pr.taxBracket === b ? " selected" : ""}>${b}%</option>`).join("")}</select></label>
      <label>Avoid<input type="text" data-iprof="avoid" value="${esc(pr.avoid || "")}" placeholder="e.g. tobacco, more MSFT"></label>
      <button class="fm-btn" data-iact="profsave">Save</button></div></details></div>`;
  const stocks = V.holdings.filter((h) => !h.basket && (h.kind === "stock" || h.cls === "employer")).slice(0, 40);
  const dl = `<datalist id="inv-stocks">${stocks.map((h) => `<option value="${esc(h.symbol)}">${esc(h.name)}</option>`).join("")}</datalist>`;
  const card = (k) => {
    const K = KINDS[k], last = latest(D, k, scope), lastR = latest(D, k, scope, true);
    const subj = K.subject === "stock" ? `<input type="text" list="inv-stocks" data-rsub="${k}" placeholder="${scope === "in" ? "NSE symbol, e.g. HDFCBANK" : "Ticker, e.g. MSFT"}" style="text-transform:uppercase">`
      : K.subject === "text" ? `<input type="text" data-rsub="${k}" placeholder="${esc(K.ph)}">` : K.note ? `<input type="text" data-rnote="${k}" placeholder="${esc(K.note)}">` : `<input type="text" data-rnote="${k}" placeholder="Anything to focus on? (optional)">`;
    return `<div class="inv-card"><span class="fm-kicker">${esc(K.who)}</span><b>${esc(K.title)}</b><p class="sub">${esc(K.what)}</p>
      ${last?.status === "pending" ? pendingLine(last, today) : ""}${last?.status === "failed" ? failedLine(last) : ""}
      ${lastR ? `<p class="sub">Last: <button class="fm-link" data-iact="open" data-k="${esc(lastR.id)}">${fmtD(lastR.draftedAt)}${lastR.subject ? ` · ${esc(lastR.subject)}` : ""}</button>${K.every && days((lastR.draftedAt || today).slice(0, 10), today) > K.every ? ` · <span class="down">due</span>` : ""}</p>` : ""}
      ${k === "screen" ? fromReview(D, scope) : ""}
      <div class="inv-run">${subj}<button class="fm-btn sm" data-iact="run" data-k="${k}">Run</button></div></div>`;
  };
  const groups = GROUPS.map(([g, label]) => `<div class="fm-tile s4"><span class="fm-kicker">${esc(label)}</span><div class="inv-cards">${Object.keys(KINDS).filter((k) => KINDS[k].group === g).map(card).join("")}</div></div>`).join("");
  const recent = itemsOf(D).slice(0, 12);
  const list = `<div class="fm-tile s4"><h3 class="fm-name sm">Recent research</h3>${recent.length ? `<ul class="inv-recent">${recent.map((x) => `<li><button class="fm-link" data-iact="open" data-k="${esc(x.id)}">${esc(KINDS[x.kind]?.title || x.kind)}${x.subject ? ` · ${esc(x.subject)}` : ""}</button>
      <span class="sub">${esc(SCOPE_LABEL[x.scope] || "")} · ${fmtD(x.draftedAt || x.requestedAt)}${x.status === "pending" ? " · drafting…" : x.status === "failed" ? " · failed" : ""}</span>${x.result?.headline ? `<span>${esc(x.result.headline)}</span>` : ""}</li>`).join("")}</ul>` : `<p class="sub"><i>Nothing run yet. Each report is saved here, with its sources.</i></p>`}</div>`;
  return `${bar}<div class="fm-bento">${profile}${whatIfHTML(C, V, F)}${groups}${list}${dl}</div>`;
}

// On the Find candidates card: start from the latest risk review of this scope (or of everything).
function fromReview(D, scope) {
  const r = latest(D, "risk", scope, true) || latest(D, "risk", "all", true), R = r?.result;
  if (!R) return "";
  const rows = [...(R.changes || []).map((c) => findBtn(D, r, { change: c.id }, c.title)), ...(R.risks || []).map((k, i) => (hedgeable(k) ? findBtn(D, r, { risk: i }, `Hedge: ${k.title}`) : "")).filter(Boolean)];
  return rows.length ? `<div class="inv-fromrev"><span class="fm-kicker">From your risk review of ${fmtD(r.draftedAt)}${r.scope !== scope ? ` (${esc(SCOPE_LABEL[r.scope])})` : ""}</span>${rows.join("")}<span class="sub">Or describe what you want below.</span></div>` : "";
}

/* ── What-if: code only, instant ── */
function whatIfHTML(C, V, F) {
  const money = moneyIn(V.base), opts = V.holdings.slice(0, 25);
  if (!opts.length) return "";
  const pick = opts.find((h) => h.cls === "employer") || opts.find((h) => !h.basket && h.kind === "stock") || opts[0];
  const w = (F.invWI ||= {}), from = opts.some((h) => h.key === w.from) ? w.from : pick.key, p = w.pct ?? 50, to = WI_TO[V.scope].includes(w.to) ? w.to : V.scope === "in" ? "bond" : "intl";
  const W = whatIf(C, V, { from, pct: p, to });
  const rows = W ? W.mixAfter.map((a) => { const b = W.mixBefore.find((m) => m.cls === a.cls) || { pct: 0 }; return Math.abs(a.pct - b.pct) < 0.05 && !a.target ? "" :
    `<tr><td>${esc(a.label)}</td><td class="n">${b.pct.toFixed(1)}%</td><td class="n ${a.status === "over" || a.status === "under" ? "down" : a.target ? "up" : ""}">${a.pct.toFixed(1)}%${a.target ? (a.status === "ok" ? " ✓" : ` <span class="sub">(${a.target.min}–${a.target.max})</span>`) : ""}</td></tr>`; }).join("") : "";
  const T = W?.tax;
  return `<div class="fm-tile s4 inv-wi"><span class="fm-kicker">What-if · code only, instant</span><h3 class="fm-name sm">Try a change before you act</h3>
    <div class="inv-wictl"><label>Sell<select data-iwi="from">${opts.map((h) => `<option value="${esc(h.key)}"${h.key === from ? " selected" : ""}>${esc(h.basket ? "Managed basket" : h.symbol)} · ${h.pct.toFixed(1)}%</option>`).join("")}</select></label>
      <label>How much of it <span><input type="range" min="5" max="100" step="5" value="${p}" data-iwi="pct"> <b data-iwiout>${p}%</b></span></label>
      <label>Put it into<select data-iwi="to">${WI_TO[V.scope].map((k) => `<option value="${k}"${k === to ? " selected" : ""}>${esc(CLASS_LABEL[k])}</option>`).join("")}</select></label></div>
    ${W ? `<p><b>${esc(W.text)}.</b></p><div class="fam-scroll"><table class="inv-table"><tr><th></th><th class="n">Now</th><th class="n">After</th></tr>
      <tr><td>${esc(W.h.basket ? "Managed basket" : W.h.symbol)}</td><td class="n">${W.h.pct.toFixed(1)}%</td><td class="n">${W.holdingAfter.toFixed(1)}%</td></tr>${rows}
      ${W.largestAfter ? `<tr><td>Largest single stock</td><td class="n">${V.conc.largest ? `${esc(V.conc.largest.symbol)} ${V.conc.largest.pct.toFixed(1)}%` : "–"}</td><td class="n ${W.largestAfter.pct > V.conc.maxSingle ? "down" : "up"}">${esc(W.largestAfter.symbol)} ${W.largestAfter.pct.toFixed(1)}%</td></tr>` : ""}
      <tr><td>2008-style test</td><td class="n">${pct(W.gfcBefore)}</td><td class="n">${pct(W.gfcAfter)}</td></tr>
      <tr><td>Tax on the sale (rough)</td><td class="n">–</td><td class="n">${T.gain > 0 ? `${money(T.low)}–${money(T.high)}` : T.unknown ? "cost not known" : "$0"}</td></tr></table></div>
      <p class="sub">${T.sheltered > 0 ? `${money(T.sheltered)} of it sits in a 401(k) or IRA: no tax to sell there. ` : ""}${T.gain > 0 ? `About ${money(T.gain)} of gains in taxable accounts, at the long-term federal rate of 15–23.8% (with the 3.8% investment-income tax); add state tax, and short-term lots cost more. ` : ""}${T.india ? "Indian holdings also face Indian capital-gains tax, usually creditable against the US tax. " : ""}A sketch: check the lots before you sell.</p>
      <div class="inv-save"><span class="sub">Nothing is sold. Save it to your plan, or ask the risk analyst what it changes.</span><span class="inv-planb"><button class="fm-btn" data-iact="wisave">Save as a proposal</button><button class="fm-link" data-iact="wiask">Ask the risk analyst about this</button></span></div>` : ""}</div>`;
}

/* ── events (called from wireInvest) ── */
export function researchChange(t, F, draw, box) {
  if (t.dataset.iwi) {
    const w = (F.invWI ||= {}), k = t.dataset.iwi;
    w[k] = k === "pct" ? +t.value : t.value;
    draw(); return true;
  }
  return false;
}
export function researchInput(t, box) {
  if (t.dataset.iwi === "pct") { const o = box.querySelector("[data-iwiout]"); if (o) o.textContent = `${t.value}%`; return true; }
  return false;
}
async function start(ctx, D, kind, scope, subject, note, from) {
  const { F, store, draw, flash, today, me } = ctx;
  const C = computeInvest(D, today), V = scopeView(C, D, scope);
  if (V.empty) return flash("No holdings in that scope.", true);
  const now = new Date().toISOString(), id = `r-${today.replace(/-/g, "")}-${kind}-${Math.random().toString(36).slice(2, 6)}`;
  const item = { id, kind, scope, ...(subject ? { subject } : {}), ...(note ? { note } : {}), ...(from?.id ? { from } : {}), requestedAt: now, by: me, status: "pending",
    profile: profileOf(D, C, V, today).fields, inputs: researchInputs(D, C, V, today, D.invPlan?.items) };
  // Keep the newest 40 (never one still drafting), so the file stays small.
  await store.update("investments/research.json", { items: [] }, (d) => { const items = [...(d?.items || []), item].sort((a, b) => ((a.requestedAt || "") < (b.requestedAt || "") ? -1 : 1));
    while (items.length > 40) { const i = items.findIndex((x) => x.status !== "pending"); if (i < 0) break; items.splice(i, 1); }
    return { items }; }, `family: research ${kind} (${scope})${subject ? ` ${subject}` : ""}`);
  try { await fireRoutine(`family research ${id}`); flash("Started. The routine is drafting it: usually 5–10 minutes. Tap Check now."); }
  catch (err) {
    const msg = err instanceof RoutineError ? err.message : "Couldn't start it: " + (err.message || err);
    await store.update("investments/research.json", { items: [] }, (d) => ({ items: (d?.items || []).map((x) => (x.id === id ? { ...x, status: "failed", failNote: msg } : x)) }), "family: research couldn't start").catch(() => {});
    flash(msg, true);
  }
  F.invMemo = kind === "risk" && F.invStep === "risk" ? null : id;
  draw();
}
export async function researchClick(act, t, ctx, D, box) {
  const { F, store, draw, flash, today, me } = ctx;
  const scope = F.invScope || "all";
  if (act === "scope") { F.invScope = t.dataset.k; F.invWI = null; F.invMemo = null; draw(); return true; }
  if (act === "open") { F.invMemo = t.dataset.k; draw(); window.scrollTo(0, 0); return true; }
  if (act === "back") { F.invMemo = null; draw(); return true; }
  if (act === "run") {
    const k = t.dataset.k, K = KINDS[k], sub = box.querySelector(`[data-rsub="${k}"]`)?.value.trim(), note = box.querySelector(`[data-rnote="${k}"]`)?.value.trim();
    if (K.subject && !sub) { flash(K.subject === "stock" ? "Type the stock's ticker first." : "Say what to look for first.", true); return true; }
    t.disabled = true;
    await start(ctx, D, k, scope, K.subject === "stock" ? sub.toUpperCase() : sub, note);
    return true;
  }
  if (act === "redo") { const x = itemsOf(D).find((y) => y.id === t.dataset.k); if (x) { t.disabled = true; await start(ctx, D, x.kind, x.scope, x.subject, x.note, x.from); } return true; }
  if (act === "screenfrom") {
    const x = itemsOf(D).find((y) => y.id === t.dataset.k); if (!x) return true;
    const from = t.dataset.c != null ? { id: x.id, change: t.dataset.c } : { id: x.id, risk: +t.dataset.r };
    const seed = seedOf(x, from); if (!seed) return true;
    t.disabled = true;
    await start(ctx, D, "screen", x.scope, seed.subject, seed.note, from);
    return true;
  }
  if (act === "copy") {
    const x = itemsOf(D).find((y) => y.id === t.dataset.k); if (!x) return true;
    try { await navigator.clipboard.writeText(memoText(x)); flash("Copied."); } catch { flash("Couldn't copy on this device.", true); }
    return true;
  }
  if (act === "plan") {
    const x = itemsOf(D).find((y) => y.id === t.dataset.k), c = x?.result?.changes?.find((y) => y.id === t.dataset.c); if (!c) return true;
    const id = `${x.id}:${c.id}`, now = new Date().toISOString();
    await store.update("investments/plan.json", { items: [] }, (d) => ({ items: [...(d?.items || []).filter((y) => y.id !== id), { id, text: c.title, ...(c.detail ? { detail: c.detail } : {}), from: x.id, scope: x.scope, status: t.dataset.v, by: me, at: now }] }), `family: plan ${t.dataset.v === "accepted" ? "accepted" : "not now"}: ${c.title}`);
    flash(t.dataset.v === "accepted" ? "On the plan." : "Noted: not now."); draw(); return true;
  }
  if (act === "planset") {
    const now = new Date().toISOString(), v = t.dataset.v;
    await store.update("investments/plan.json", { items: [] }, (d) => ({ items: (d?.items || []).map((y) => (y.id === t.dataset.k ? { ...y, status: v, ...(v === "done" ? { doneAt: now } : {}), ...(v === "accepted" ? { at: now } : {}) } : y)) }), `family: plan ${v}`);
    draw(); return true;
  }
  if (act === "wisave" || act === "wiask") {
    const C = computeInvest(D, today), V = scopeView(C, D, scope), w = F.invWI || {};
    const opts = V.holdings.slice(0, 25), pick = opts.find((h) => h.cls === "employer") || opts.find((h) => !h.basket && h.kind === "stock") || opts[0];
    const W = whatIf(C, V, { from: opts.some((h) => h.key === w.from) ? w.from : pick?.key, pct: w.pct ?? 50, to: WI_TO[scope].includes(w.to) ? w.to : scope === "in" ? "bond" : "intl" });
    if (!W) return true;
    if (act === "wiask") { t.disabled = true; await start(ctx, D, "risk", scope, null, `What-if: ${W.text}. What does it change in the risks, is it worth doing, and how should it be done?`); return true; }
    const money = moneyIn(V.base), now = new Date().toISOString();
    const detail = `2008-style test ${pct(W.gfcBefore)} → ${pct(W.gfcAfter)}${W.tax.gain > 0 ? `; tax roughly ${money(W.tax.low)}–${money(W.tax.high)}` : ""}`;
    await store.update("investments/plan.json", { items: [] }, (d) => ({ items: [...(d?.items || []), { id: `wi-${Date.now().toString(36)}`, text: W.text, detail, from: "whatif", scope, status: "accepted", by: me, at: now }] }), "family: plan from a what-if");
    flash("Saved to your plan (Risk review → On our plan)."); draw(); return true;
  }
  if (act === "profsave") {
    const v = (k) => box.querySelector(`[data-iprof="${k}"]`)?.value ?? "";
    const pr = { ...(v("risk") ? { risk: v("risk") } : {}), ...(v("taxBracket") ? { taxBracket: +v("taxBracket") } : {}), ...(v("avoid").trim() ? { avoid: v("avoid").trim() } : {}) };
    await store.update("investments/policy.json", null, (p) => { const { profile, ...rest } = p || { status: "suggested", employer: "", usTaxpayer: true }; return { ...rest, ...(Object.keys(pr).length ? { profile: pr } : {}), updatedAt: new Date().toISOString() }; }, "family: investment profile");
    flash("Saved."); draw(); return true;
  }
  if (act === "usepol") {
    const x = itemsOf(D).find((y) => y.id === t.dataset.k), sug = x?.result?.policy; if (!sug?.targets) return true;
    const base = structuredClone(currentPolicy(D, today));
    base.targets = base.targets.map((tg) => { const s = sug.targets.find((y) => y.class === tg.class); return s ? { class: tg.class, target: +s.target, min: +s.min, max: +s.max } : tg; });
    if (sug.rules) base.rules = { ...(base.rules || {}), ...Object.fromEntries(Object.entries(sug.rules).filter(([k, v]) => ["maxSingleStock", "indiaMin", "indiaMax"].includes(k) && typeof v === "number")) };
    F.invPol = base; F.invMemo = null; F.invStep = "policy";
    flash("Loaded as a draft. Check it, then approve it."); draw(); window.scrollTo(0, 0); return true;
  }
  return false;
}
