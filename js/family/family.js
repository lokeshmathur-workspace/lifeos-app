// Family tab: Lokesh and Archana's dashboard over the private Family repo. Six screens:
// HQ (the week's read, our notes, what's coming up), Money (Monarch summary), Us, Health, Kids,
// Home. Everything the two of them enter is a small read-modify-write on one JSON file, so both
// can use it at once. Numbers come from compute.js; the routine only drafts the weekly read and
// syncs the Monarch summary (see the Family repo's CLAUDE.md).
import { computeFamily, sundayOf, addDays, daysBetween } from "./compute.js";
import { FILES } from "./store.js";
import { payFirstHTML } from "../payfirst.js";
import { pastView, snapshotOf, snapshotDue } from "./history.js";
import { retireData, retireHTML, wireRetire } from "./retire.js";
import { CUISINES } from "./dishes.js";
import { SLOTS, QUICK, UNITS, allDishes, dishById, groceryList, groceryText, fmtAmount, dishText } from "./grocery.js";
import { AISLES } from "./dishes.js";
import { fireRoutine, RoutineError } from "../learning/routine.js";
import { todayISO } from "../dateutil.js";
import { flash } from "../flash.js";
import { APP_VERSION } from "../version.js";
import { investHTML, wireInvest } from "./invest.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtD = (iso, o = { month: "short", day: "numeric" }) => (iso ? new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", o) : "");
const usd = (n) => (n == null ? "–" : `$${Math.round(n).toLocaleString("en-US")}`);
const monShort = (ym) => new Date(ym + "-15T12:00:00").toLocaleDateString("en-US", { month: "short" });
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const TABS = [["week", "This week"], ["hq", "Overview"], ["money", "Money"], ["invest", "Investments"], ["us", "Us"], ["growth", "Growth"], ["nutrition", "Nutrition"], ["kids", "Kids"], ["home", "Home"], ["past", "Looking back"]];
const KINDS = { book: "Book", podcast: "Podcast", article: "Article", video: "Video", thought: "My own thought" };
const AREAS = { money: "Money", us: "Us", growth: "Growth", health: "Nutrition", nutrition: "Nutrition", kids: "Kids", home: "Home" };
const DIRS = { better: ["Better", "up"], worse: ["Slipping", "down"], steady: ["Steady", "flat"] };
const LOG_TAGS = { progress: "Made a change", notyet: "Not yet" };
// Character Lab's three kinds of strengths, in words a family uses.
const STRENGTHS = { Heart: ["Kindness", "Gratitude", "Honesty", "Fairness", "Respect", "Sharing"], Mind: ["Curiosity", "Listening", "Creativity", "Open-mindedness"],
  Will: ["Effort", "Self-control", "Patience", "Responsibility", "Resilience", "Confidence"] };
const GLOW = { encourage: "Glow", correct: "Grow" };

let ctx = null; // { store, S, renderApp }

export async function renderFamilyView(store, S, renderApp) {
  ctx = { store, S, renderApp };
  const F = (S.fam = S.fam || { tab: null, loaded: false, me: S.partner ? "archana" : "lokesh" });
  const main = $("#main");
  if (!F.loaded) {
    main.innerHTML = `<div class="fam"><p class="fm-empty">Loading the family dashboard…</p></div>`;
    try { await store.loadAll(); F.loaded = true; saveSnapshotIfDue(); }
    catch (e) {
      main.innerHTML = `<div class="fam"><div class="fm-tile"><h3>Can't open the Family repo</h3><p>${esc(e.message)}</p>
        <p class="sub">On GitHub: <b>Settings → Developer settings → Personal access tokens → Fine-grained tokens</b> → open the token this device uses → <b>Edit</b> → Repository access → add <b>Family</b> (Contents: Read and write) → Save. Then try again.</p>
        <button class="fm-btn" data-act="retry">Try again</button></div></div>`;
      $("[data-act=retry]", main).onclick = () => renderFamilyView(store, S, renderApp);
      return;
    }
  }
  draw();
}

const data = () => ctx.store.data();
// On Growing Together day (or the first time the dashboard opens after it that week), freeze the
// week's numbers into review/<week>.json so they can be looked back on. Quietly; never blocks.
const reviewDefault = (wk) => ({ weekStart: wk, status: "notes" });
async function saveSnapshotIfDue() {
  try {
    const D = data(), C = computeFamily(D, todayISO());
    if (!snapshotDue(D, C)) return;
    await ctx.store.update(`review/${C.week}.json`, reviewDefault(C.week), (r) => ({ ...r, snapshot: snapshotOf(D, C) }), `family: numbers for the week of ${C.week}`);
  } catch { /* offline or read-only: try again next time */ }
}
const withSnapshot = (wk) => (r) => { const D = data(), C = computeFamily(D, todayISO()); return wk === C.week ? { ...r, snapshot: snapshotOf(D, C) } : r; };

function draw() {
  const F = ctx.S.fam;
  if (F.ktDraft) readKidTalk();
  stash();
  if (ctx.S.famShare) startShareFromLearning(ctx.S.famShare);
  const D = data(), C = computeFamily(D, todayISO());
  const past = (D, C) => pastView(D, C, F);
  if (F.tab === "health") F.tab = "nutrition"; // the old Health tab
  // Opens on "This week" during the week, and on Overview (the week compiled) on Growing Together day.
  if (!F.tab) F.tab = meetDates(D, C.today).isToday ? "hq" : "week";
  const body = F.walk ? walk : F.kidFocus ? kidFocus : F.growFocus ? growthFocus : F.usFocus ? (D, C) => usFocus(D, C, D.rel || {}, F.me, F.me === "lokesh" ? "archana" : "lokesh") : { week, hq, money, invest: (D, C) => investHTML(D, F, C.today), us, growth, nutrition, kids, home, past }[F.tab] || hq;
  const main = $("#main");
  main.innerHTML = `<div class="fam">
    <div class="fm-top"><div class="fm-hello"><p class="fm-eyebrow">${esc(C.name("lokesh"))} &amp; ${esc(C.name("archana"))} · family</p><h1>Week of ${fmtD(C.week, { month: "long", day: "numeric" })}</h1><p class="fm-sub">Signed in as ${esc(C.name(F.me))}</p></div></div>
    <div class="fm-navrow"><nav class="fm-tabs" aria-label="Family screens">${TABS.map(([k, l]) => `<button data-tab="${k}" aria-pressed="${F.tab === k}">${l}</button>`).join("")}</nav></div>
    <div id="fambody">${body(D, C)}</div>
    <p class="fm-fresh">Money ${C.money ? `synced ${fmtD(C.money.asOf)}` : "not synced yet"} · <button class="fm-link" data-act="reload">Refresh</button> · app ${APP_VERSION}</p>
  </div>`;
  wire(main.firstElementChild, D, C);
  if (F.tab === "money") wireRetire(main);
  if (F.tab === "invest") wireInvest(main, D, { F, store: ctx.store, draw, flash, today: C.today, me: F.me, data });
  unstash(main);
}

/* ── shared bits ─────────────────────────────────────────── */

function cards(items) {
  return `<div class="fm-changes2">${(items || []).map((x) => {
    const nm = AREAS[x.area] || x.area || "", [ar, cls] = DIRS[x.dir] || ["", "flat"];
    return `<div class="fm-card ${cls}"><div class="top"><span class="area">${esc(nm)}</span>${ar ? `<span class="dir ${cls}">${ar}</span>` : ""}</div><b>${esc(x.title || "")}</b>${x.detail ? `<p class="det">${esc(x.detail)}</p>` : ""}</div>`;
  }).join("")}</div>`;
}
const tags = (sel) => `<span class="fm-tags">${Object.entries(LOG_TAGS).map(([k, v]) => `<button type="button" data-act="tag" data-tag="${k}" aria-pressed="${sel === k}">${v}</button>`).join("")}</span>`;
const whoSelect = (C, name = "who", sel = "both", withBoth = true) => `<select name="${name}">${[...(withBoth ? [["both", "Both"]] : []), ["lokesh", C.name("lokesh")], ["archana", C.name("archana")]].map(([v, l]) => `<option value="${v}"${v === sel ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
const empty = (t) => `<p class="sub">${t}</p>`;

/* ── HQ: the week's read + our notes + coming up ─────────── */

function latestReview(D) { return (D.reviews || []).at(-1) || null; }

function hq(D, C) {
  const rv = latestReview(D), run = ctx.S.fam.run;
  const read = !rv?.headline ? `<div class="fm-tile s4 coach"><span class="fm-kicker">This week · our read</span>
      <h2 class="fm-headline">No weekly read yet.</h2><p class="sub">Claude drafts it from all five areas; you two review it together and keep notes.</p>
      ${run ? runLine(run) : `<button class="fm-btn pri" data-act="draftread">Draft this week's read</button>`}
      ${notesBlock(rv?.weekStart === C.week ? rv : reviewDefault(C.week), D, C)}</div>`
    : `<div class="fm-tile s4 coach">
      <div class="fm-rowsplit"><span class="fm-kicker">Our read · week of ${fmtD(rv.weekStart)}</span>${rv.status === "draft" ? `<span class="fm-chip warn">draft</span>` : `<span class="fm-chip">approved ${fmtD(rv.approvedAt)}</span>`}</div>
      <h2 class="fm-headline">${esc(rv.headline)}</h2>
      ${rv.focus ? `<div class="fm-focus"><span class="fm-kicker">This week's one focus</span><b>${esc(rv.focus)}</b></div>` : ""}
      ${rv.cards?.length ? `<div class="fm-sec"><span class="fm-kicker">Across the family</span>${cards(rv.cards)}</div>` : ""}
      ${rv.talk?.length ? `<div class="fm-sec"><span class="fm-kicker">Talk about</span><div class="fm-bubbles">${rv.talk.map((t) => `<p class="fm-q">${esc(t)}</p>`).join("")}</div></div>` : ""}
      ${notesBlock(rv, D, C)}
      <div class="fm-btnrow">${rv.status === "draft" ? `<button class="fm-btn pri" data-act="approveread" data-week="${rv.weekStart}">Approve</button>` : ""}
        ${run ? "" : `<button class="fm-btn" data-act="draftread">${rv.weekStart >= C.week ? "Redraft" : "Draft this week's read"}</button>`}</div>${run ? runLine(run) : ""}</div>`;
  const up = C.comingUp;
  const m = C.money, n = C.navya;
  const rows = [
    ["money", "Money", m ? `${usd(m.spent)} spent so far${m.avg3Spending != null ? ` · usual month ${usd(m.avg3Spending)}` : ""}` : "Not synced from Monarch yet", m ? [m.savingsRate != null ? `saved ${m.savingsRate}% last month` : "", ...m.creditLines.filter((cl) => cl.now.net).map((cl) => `HELOC ${cl.now.net > 0 ? "+" : "−"}${usd(Math.abs(cl.now.net))} this month`)].filter(Boolean).join(" · ") : ""],
    ["us", "Us", (() => { const M = meetDates(D, C.today); return `${TALK} ${M.isToday ? "today" : `${M.day}, ${fmtD(M.next)}`}`; })(), (() => { const M = meetDates(D, C.today), R = D.rel || {}, n = (R.appreciation || []).filter((a) => a.date > M.last).length, rs = R.rituals || [], kept = ((R.ritualLog || {})[C.week] || []).length; return `${n} thank-you${n === 1 ? "" : "s"} this week${rs.length ? ` · rituals ${kept} of ${rs.length}` : ""}`; })()],
    ["nutrition", "Nutrition", `${C.nutrition.plan.planned} of 7 dinners planned from ${fmtD(C.nutrition.plan.start)}`, C.nutrition.review.planned || C.nutrition.review.cooked ? `last 7 days: ${C.nutrition.review.cooked} cooked · ${C.nutrition.review.out} out` : ""],
    ["kids", "Kids", C.kids.filter((k) => !k.unnamed).map((k) => { const w = kidWeek(D, C, k); return `${k.name}: ${w.glows.length} glow${w.glows.length === 1 ? "" : "s"}, ${w.grows.length} grow${w.grows.length === 1 ? "" : "s"}`; }).join(" · ") || "Add the kids", n?.focus ? `Navya's focus: ${n.focus.split(".")[0]}` : ""],
    ["growth", "Growth", (() => { const open = (D.growth?.items || []).filter((g) => g.status === "open"), mine = open.filter((g) => !(g.reflections || []).some((r) => r.by === ctx.S.fam.me)); const ex = expsActive(D).length; return open.length ? `${open.length} to talk about${mine.length ? ` · ${mine.length} waiting for your thoughts` : ""}` : ex ? `${ex} experiment${ex === 1 ? "" : "s"} going` : "Nothing waiting to talk about"; })(), `${(D.growth?.items || []).filter((g) => g.status === "discussed").length} talked about so far`],
    ["home", "Home", C.home.upcoming.length ? `${C.home.upcoming.length} family activit${C.home.upcoming.length === 1 ? "y" : "ies"} planned · next ${dayLabel(C.home.upcoming[0].date)}` : "No family activities planned", `${C.home.doneMonth} done this month${C.home.missed.length ? ` · ${C.home.missed.length} to mark` : ""}`],
  ];
  return `<div class="fm-bento">${(() => { const M = meetDates(D, C.today); return M.isToday ? `<div class="fm-tile s4 fm-gtnow"><div class="fm-rowsplit"><div><span class="fm-kicker">Today</span><h3 class="fm-name">${TALK}</h3><p class="sub">Look over the week below, then walk through it together, one step at a time.</p></div><button class="fm-btn pri big" data-act="walkstart">Start ${TALK}</button></div></div>` : ""; })()}${read}
    <div class="fm-tile s2"><h3>Coming up · next 2 weeks</h3>${up.length ? `<ul class="fam-list">${up.map((u) => `<li class="${u.overdue ? "late" : ""}"><span class="d">${fmtD(u.date)}</span><span><span class="fm-type">${u.icon}</span>${esc(u.text)}</span></li>`).join("")}</ul>` : empty("Nothing in the next two weeks.")}</div>
    <div class="fm-tile s2"><h3>How each area is going</h3><div class="fm-rows">${rows.map(([t, title, big, sub]) => `<button class="fm-row fam-row" data-tab="${t}"><span class="nm">${title}</span><b>${esc(big)}</b><span class="sub">${esc(sub)}</span><span class="go">→</span></button>`).join("")}</div></div>
  </div>`;
}

function runLine(run) {
  return `<p class="sub fam-run">${run.kind === "finance" ? "Syncing from Monarch" : run.kind === "kids" ? "Your coach is drafting how to say it" : "Drafting this week's read"}… usually 2–4 minutes. ${run.url ? `<a href="${esc(run.url)}" target="_blank" rel="noopener">View run</a> · ` : ""}<button class="fm-link" data-act="reload">Check now</button></p>`;
}

// Notes on the week's read: a review written together (either can edit), notes during the week
// (each edits their own), and last week's notes below — the same shape as Navya's.
const hasNotes = (n) => !!(n && (n.discussed || n.changes?.length || n.log?.length));
function notesView(n, C) {
  return `${n.discussed ? `<h5>What we discussed</h5><p class="talked">${esc(n.discussed)}</p>` : ""}
    ${n.changes?.length ? `<h5>What we'll change</h5><ul class="decisions">${n.changes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${n.log?.length ? `<h5>During the week</h5><ul class="fm-log">${n.log.map((e) => logLine(e, false, C)).join("")}</ul>` : ""}`;
}
const logLine = (e, editable, C) => `<li class="${e.tag ? "tag-" + e.tag : ""}"><div class="meta"><span>${fmtD(e.date)} · ${esc(C.name(e.by))}</span>${e.tag ? `<span class="tg">${LOG_TAGS[e.tag]}</span>` : ""}${editable ? `<button class="fm-link" data-act="editlog" data-id="${esc(e.id)}">Edit</button>` : ""}</div><p>${esc(e.text)}</p></li>`;
function notesBlock(rv, D, C) {
  const F = ctx.S.fam, n = rv.notes || {}, wk = rv.weekStart, editing = F.notesEdit === wk;
  const prev = (D.reviews || []).filter((r) => r.weekStart < wk && hasNotes(r.notes)).reverse();
  const review = editing
    ? `<label class="fm-fld"><span>What we discussed · what's on each of your minds</span><textarea data-notes="discussed" rows="4">${esc(n.discussed || "")}</textarea></label>
      <label class="fm-fld"><span>What we'll change · one per line</span><textarea data-notes="changes" rows="3">${esc((n.changes || []).join("\n"))}</textarea></label>
      <div class="fm-btnrow"><button class="fm-btn pri" data-act="savereview" data-week="${wk}">Save</button><button class="fm-btn" data-act="cancel">Cancel</button></div>`
    : n.discussed || n.changes?.length ? notesView({ discussed: n.discussed, changes: n.changes }, C)
    : empty("When you go through this together: what's on each of your minds, and what you'll change this week.");
  const log = (n.log || []).map((e) => F.logEdit === e.id
    ? `<li class="editing"><textarea data-logedit="text" rows="2">${esc(e.text)}</textarea><div class="fm-rowsplit">${tags(e.tag)}<span class="fm-btnrow"><button class="fm-btn sm pri" data-act="savelog" data-week="${wk}" data-id="${esc(e.id)}">Save</button><button class="fm-btn sm" data-act="dellog" data-week="${wk}" data-id="${esc(e.id)}">Delete</button><button class="fm-btn sm" data-act="cancel">Cancel</button></span></div></li>`
    : logLine(e, e.by === F.me, C)).join("");
  return `<div class="fm-sec fm-notes"><span class="fm-kicker">Our notes · week of ${fmtD(wk)}</span>
    <div class="fm-note review"><div class="fm-rowsplit"><b>Our review</b>${editing ? "" : `<button class="fm-btn sm" data-act="editreview" data-week="${wk}">${n.discussed || n.changes?.length ? "Edit" : "Add review notes"}</button>`}</div>${review}</div>
    <div class="fm-note log"><b>During the week</b>${log ? `<ul class="fm-log">${log}</ul>` : empty("Jot down what you notice as the week goes: a change made, or one that hasn't happened yet.")}
      <div class="fm-logadd"><textarea data-log="text" rows="2" placeholder="Add a note"></textarea><div class="fm-rowsplit">${tags(null)}<button class="fm-btn sm pri" data-act="addlog" data-week="${wk}">Add note</button></div></div></div>
    ${prev[0] ? `<details class="fm-more" open><summary>Last week's notes · week of ${fmtD(prev[0].weekStart)}</summary><div class="fm-note past">${notesView(prev[0].notes, C)}</div></details>` : ""}
    ${prev.length > 1 ? `<details class="fm-more"><summary>Older notes (${prev.length - 1})</summary>${prev.slice(1).map((r) => `<div class="fm-note past"><b>Week of ${fmtD(r.weekStart)}</b>${notesView(r.notes, C)}</div>`).join("")}</details>` : ""}
  </div>`;
}

/* ── Money ───────────────────────────────────────────────── */

function bar(value, max, cls = "") {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return `<span class="fam-bar ${cls}"><i style="width:${pct}%"></i></span>`;
}

function money(D, C) {
  const m = C.money, run = ctx.S.fam.run;
  const sync = run?.kind === "finance" ? runLine(run) : `<button class="fm-btn sm${!m || m.stale ? " pri" : ""}" data-act="syncmoney">Refresh from Monarch</button>`;
  const watchEdit = `<details class="fm-more"><summary>Categories you watch</summary><div class="fam-form"><input name="watch" value="${esc((D.config?.finance?.watch || []).join(", "))}" placeholder="Clothing, Shopping, Restaurants & Bars"><button class="fm-btn sm" data-act="savewatch">Save</button></div><p class="sub">Use Monarch's category names, separated by commas. The next sync picks them up.</p></details>`;
  if (!m) return `<div class="fm-bento"><div class="fm-tile s4"><h3>Money</h3>${empty("Nothing from Monarch yet. Refresh pulls this month's spending, budgets, bills, debts and goals into the dashboard (totals only, never individual transactions).")}${sync}${watchEdit}</div></div>`;
  const vsUsual = m.avg3Spending != null && m.spent != null ? m.spent - m.avg3Spending : null;
  const watch = m.watch.map((w) => {
    const base = w.budget ? w.budget : w.avg3;
    return `<li><div class="fam-li-top"><b>${esc(w.category)}</b><span>${usd(w.spent)} so far · on pace for ${usd(w.projected)}</span></div>${bar(w.projected || 0, Math.max(base || 0, w.projected || 0), w.over ? "over" : "")}
      <span class="sub">${w.budget ? `budget ${usd(w.budget)}` : "no budget"}${w.avg3 != null ? ` · usual ${usd(w.avg3)}/month` : ""}${w.over ? ` · <b class="bad">${usd(w.over)} ${w.budget ? "over budget" : "above usual"}</b>` : ""}</span></li>`;
  }).join("");
  const goals = m.goals.map((g) => g.kind === "debt" ? `<li><div class="fam-li-top"><b>${esc(g.name)}</b><span>${usd(g.left)} to pay off</span></div>
    <span class="sub">${g.monthly ? `${usd(g.monthly)}/month planned` : "no monthly payment set"}${g.months ? ` · about ${g.months} months at that pace` : ""}</span></li>`
    : `<li><div class="fam-li-top"><b>${esc(g.name)}</b><span>${usd(g.current)}${g.target ? ` of ${usd(g.target)}` : ""}</span></div>${g.target ? bar(g.current, g.target, "goal") : ""}
    <span class="sub">${g.monthly ? `${usd(g.monthly)}/month` : ""}${g.months ? ` · about ${g.months} months to go` : ""}${g.monthsFaster ? ` · <b class="good">${g.monthsFaster} months sooner</b> if the watched overspend went here` : ""}</span></li>`).join("");
  return `<div class="fm-bento">
    <div class="fm-tile s4 glow"><div class="fm-rowsplit"><h3>${fmtD(m.month + "-01", { month: "long" })} so far</h3><span class="sub">from Monarch ${fmtD(m.asOf)}</span></div>
      <span class="fm-kicker fm-rowlabel">Spending</span>
      <div class="fm-big3"><div class="tri"><b class="${vsUsual > 0 ? "bad" : ""}">${usd(m.spent)}</b><span>spent so far${m.daysElapsed ? ` · day ${m.daysElapsed} of ${m.daysInMonth}` : ""}</span></div>
        <div class="tri"><b>${m.budgetTotal ? usd(m.budgetTotal) : "–"}</b><span>budgeted this month · ${usd(m.budgetSpent)} of it spent</span>${m.budgetTotal ? `<small class="fm-last3">Only ${m.budgetCount} categories have a budget in Monarch (mortgage, school, utilities…); groceries, shopping and eating out don't</small>` : ""}</div>
        <div class="tri"><b>${usd(m.avg3Spending)}</b><span>a usual month · average of the last ${m.last3?.length || 3}</span>${m.last3?.length ? `<small class="fm-last3">${m.last3.map((c) => `${monShort(c.month)} ${usd(c.spending)}`).join(" · ")}</small>` : ""}</div></div>
      ${vsUsual != null ? `<p class="sub">So far <b class="${vsUsual > 0 ? "bad" : "good"}">${usd(Math.abs(vsUsual))} ${vsUsual > 0 ? "more" : "less"}</b> than a usual month in total.</p>` : ""}
      <span class="fm-kicker fm-rowlabel">Income &amp; saving</span>
      <div class="fm-big3"><div class="tri"><b>${usd(m.avg3Income)}</b><span>income in a usual month · your ceiling for spending</span>${m.last3Income?.length ? `<small class="fm-last3">${m.last3Income.map((c) => `${monShort(c.month)} ${usd(c.income)}`).join(" · ")} · one-offs left out</small>` : ""}</div>
        <div class="tri"><b>${usd(m.income ?? 0)}</b><span>income so far this month</span></div>
        <div class="tri"><b class="${m.savingsRate < 0 ? "bad" : ""}">${m.savingsRate ?? "–"}%</b><span>saved last month · ${m.savingsRate3 ?? "–"}% over 3</span></div></div>
      ${m.avg3Income != null && m.avg3Spending != null ? `<p class="sub">A usual month spends <b class="${m.avg3Spending > m.avg3Income ? "bad" : "good"}">${usd(Math.abs(m.avg3Spending - m.avg3Income))} ${m.avg3Spending > m.avg3Income ? "more" : "less"}</b> than it brings in.</p>` : ""}
      ${m.creditLines.length ? `<span class="fm-kicker fm-rowlabel">Short-term debt</span><div class="fm-big3 two">${m.creditLines.map((cl) => `<div class="tri"><b class="bad">${usd(cl.balance)}</b><span>${esc(cl.name)} owed · short-term debt</span></div>
        <div class="tri"><b class="bad">${cl.interest?.ytd != null ? usd(cl.interest.ytd) : "–"}</b><span>interest paid this year${cl.interest ? ` · about ${usd(cl.interest.perMonth)} a month now · bank, ${fmtD(cl.interest.asOf)}` : ""}</span></div>`).join("")}</div>` : ""}
      ${m.lastMonth ? `<p class="sub">Last month: spent ${usd(m.lastMonth.spending)} of ${usd(m.lastMonth.income)} income.</p>` : ""}
      <div class="fm-btnrow">${sync}</div>${m.flags.length ? `<ul class="fm-check">${m.flags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
      ${(() => { const done = m.oneOffs.filter((o) => o.decision); if (!done.length) return ""; const out = done.filter((o) => o.decision === "exclude").length, inc = done.length - out;
        const row = (o) => `<li class="fm-oneoff"><span><b>${esc(o.label)}</b><span class="sub"> · ${o.kind === "income" ? "income" : "spending"} · ${fmtD(o.month + "-15", { month: "long", year: "numeric" })}</span></span><b>${usd(o.amount)}</b>
          <span class="fm-choice small" role="group">${[["include", "Include"], ["exclude", "Leave out"]].map(([k, l]) => `<button type="button" data-act="oneoff" data-id="${esc(o.id)}" data-d="${k}" aria-pressed="${o.decision === k}">${l}</button>`).join("")}</span></li>`;
        return `<details class="fm-more fm-oneoffdone"><summary>${[out ? `${out} one-off${out === 1 ? "" : "s"} left out of the numbers` : "", inc ? `${inc} included` : ""].filter(Boolean).join(" · ")}</summary><ul class="fam-list">${done.map(row).join("")}</ul></details>`; })()}</div>
    ${m.oneOffsPending.length ? (() => { const row = (o) => `<li class="fm-oneoff${o.decision ? "" : " pending"}"><span><b>${esc(o.label)}</b><span class="sub"> · ${o.kind === "income" ? "income" : "spending"} · ${fmtD(o.month + "-15", { month: "long", year: "numeric" })}${o.decision ? "" : " · left out until you choose"}</span></span><b>${usd(o.amount)}</b>
        <span class="fm-choice small" role="group">${[["include", "Include"], ["exclude", "Leave out"]].map(([k, l]) => `<button type="button" data-act="oneoff" data-id="${esc(o.id)}" data-d="${k}" aria-pressed="${o.decision === k}">${l}</button>`).join("")}</span></li>`;
      return `<div class="fm-tile s4 fm-oneoffs"><div class="fm-rowsplit"><h3>One-off ${m.oneOffsPending.length === 1 ? "item" : "items"} to decide</h3><span class="sub">Left out of income, spending and savings until you choose</span></div>
        <ul class="fam-list">${m.oneOffsPending.map(row).join("")}</ul></div>`; })() : ""}
    ${m.payYourself ? `<div class="fm-tile s4">${payFirstHTML(m.payYourself, ctx.S.fam.pyfRange, { title: "Pay yourselves first", you: "We", kept: "We paid ourselves", taken: "Merchants took", keptHead: "We paid ourselves", takenHead: "Who took our money", investedIn: "Navya", onPurpose: "Spent on purpose", payday: "Pay yourselves first: on payday, move that to the ESPP or cash savings before they get it.", into: "your 401(k)s and savings" })}</div>` : ""}
    ${m.navyaMoney ? `<div class="fm-tile s4">${payFirstHTML(m.navyaMoney, ctx.S.fam.nvRange, { scope: "navya", title: "Navya · pay yourself first", you: "You", kept: "You kept", taken: "Stores took", takers: "stores", earnedLabel: "Money in", keptHead: "What you kept", takenHead: "Who took your money", payday: "Pay yourself first: the day money comes in, move your share to savings before a store gets it.", into: "your savings and investing" })}<p class="sub fm-pyfnote">Written to Navya, for her weekly family meeting. Only here for now; her own dashboard doesn't show it.</p></div>` : ""}
    ${retireHTML(retireData(D, C.today))}
    <div class="fm-tile s2"><h3>Categories you watch</h3>${watch ? `<ul class="fam-list bars">${watch}</ul>` : empty("Add categories below.")}
      ${m.overWatch ? `<p class="fam-impact">On pace to spend <b>${usd(m.overWatch)}</b> more than ${m.watch.some((w) => w.over && w.budget) ? "planned" : "usual"} in these this month. Put toward your goals instead, that's ${usd(m.overWatch * 12)} a year.</p>` : ""}${watchEdit}</div>
    <div class="fm-tile s2"><h3>Savings, retirement &amp; payoff</h3>${goals ? `<ul class="fam-list bars">${goals}</ul>` : empty("No goals in Monarch yet.")}
      ${m.shortTermTotal ? `<h4>Short-term debt · ${usd(m.shortTermTotal)}</h4><ul class="fam-list">${m.creditLines.map((cl) => `<li><span>${esc(cl.name)}</span><span>${usd(cl.balance)}${cl.interest ? ` · ${cl.interest.apr}% APR` : ""}</span></li>`).join("")}${m.debts.filter((d) => !d.longTerm).map((d) => `<li><span>${esc(d.name)}</span><span>${usd(d.balance)}${d.apr ? ` · ${d.apr}% APR` : ""}${d.months ? ` · paid off in ~${d.months} months` : ""}</span></li>`).join("")}</ul>` : ""}
      ${m.debts.some((d) => d.longTerm) ? `<h4>Long-term</h4><ul class="fam-list">${m.debts.filter((d) => d.longTerm).map((d) => d.fromStatement
        ? `<li class="fm-loan"><span><b>${esc(d.name)}</b><span class="sub">${d.apr ? `${d.apr}%` : ""}${d.payoff ? ` · paid off ${fmtD(d.payoff + "-15", { month: "short", year: "numeric" })}` : ""}${d.months ? ` · ${d.months} months left` : ""} · from your statement, ${fmtD(d.asOf)}</span>
            ${d.monthlyPayment ? `<span class="sub">${usd(d.monthlyPayment)} a month${d.split ? ` (${usd(d.split.principal)} principal, ${usd(d.split.interest)} interest, ${usd(d.split.escrow)} escrow)` : ""}${d.payment?.every === "biweekly" ? `; you pay ${usd(d.payment.amount)} every 2 weeks, about ${usd(d.perMonth)} a month, so one extra payment a year goes to principal` : ""}</span>` : ""}</span><span>${usd(d.balance)}</span></li>`
        : `<li><span>${esc(d.name)}</span><span>${usd(d.balance)}${d.monthlyPayment ? ` · ${usd(d.monthlyPayment)}/month` : ""}${d.months ? ` · ~${d.months} months left` : ""}</span></li>`).join("")}</ul>` : ""}</div>
    ${m.creditLines.map((cl) => { const n = cl.now; return `<div class="fm-tile s4 fam-heloc"><div class="fm-rowsplit"><h3>${esc(cl.name)} · short-term debt</h3><span class="sub">drawn adds to it, paid takes it down; never counted as spending</span></div>
      <div class="fm-big3"><div class="tri"><b class="bad">${usd(cl.balance)}</b><span>owed now</span></div>
        <div class="tri"><b class="${n.net > 0 ? "bad" : n.net < 0 ? "good" : ""}">${n.net > 0 ? "+" : n.net < 0 ? "−" : ""}${usd(Math.abs(n.net))}</b><span>${n.net > 0 ? "added this month" : n.net < 0 ? "paid down this month" : "no change this month"}</span></div>
        <div class="tri"><b>${usd(n.drawn)} / ${usd(n.paid)}</b><span>drawn / paid this month${n.interest ? ` · ${usd(n.interest)} interest` : ""}${cl.minimum ? ` · <span class="${cl.belowMin ? "bad" : ""}">minimum ${usd(cl.minimum)}${cl.belowMin ? `, ${usd(cl.minimum - n.paid)} to go` : ""}</span>` : ""}</span></div></div>
      ${cl.interest ? `<div class="fm-big3"><div class="tri"><b class="bad">${usd(cl.interest.perMonth)}</b><span>interest a month at today's balance · ${cl.interest.apr}% APR</span></div>
        <div class="tri"><b class="bad">${usd(cl.interest.ytd)}</b><span>interest paid this year${cl.interest.lastYear != null ? ` · ${usd(cl.interest.lastYear)} last year` : ""}</span></div>
        <div class="tri"><b>${usd(cl.payoff)}</b><span>to pay it off today${cl.limit ? ` · ${usd(cl.limit)} line` : ""}</span></div></div>
        <p class="sub">Rate, interest and payoff from the bank, ${fmtD(cl.interest.asOf)}.${cl.bankDue ? ` The bank asks for ${usd(cl.bankDue.amount)} by ${fmtD(cl.bankDue.date)}; your minimum is ${usd(cl.minimum)}.` : ""}</p>` : ""}
      ${cl.months.length > 1 ? `<div class="fam-scroll"><table><thead><tr><th>Month</th><th>Drawn</th><th>Paid</th><th>Net</th>${cl.noMonthlyInterest && cl.interest ? "" : "<th>Interest</th>"}</tr></thead><tbody>${cl.months.map((x) => `<tr><td>${fmtD(x.month + "-01", { month: "short", year: "numeric" })}</td><td>${usd(x.drawn)}</td><td>${usd(x.paid)}</td><td class="${x.net > 0 ? "bad" : x.net < 0 ? "good" : ""}">${x.net > 0 ? "+" : x.net < 0 ? "−" : ""}${usd(Math.abs(x.net))}</td>${cl.noMonthlyInterest && cl.interest ? "" : `<td>${usd(x.interest)}</td>`}</tr>`).join("")}</tbody></table></div>` : ""}</div>`; }).join("")}
    <div class="fm-tile s2"><h3>Bills · next 30 days</h3>${m.bills.length ? `<ul class="fam-list">${m.bills.map((b) => `<li><span class="d">${fmtD(b.due)}</span><span>${esc(b.name)}${b.note ? `<span class="sub"> · ${esc(b.note)}</span>` : ""}</span><b>${usd(b.amount)}</b></li>`).join("")}</ul><p class="sub">${usd(m.bills14)} due in the next 2 weeks.</p>` : empty("No bills due in the next 30 days.")}</div>
    <div class="fm-tile s2"><h3>Over budget this month</h3>${m.overBudget.length ? `<ul class="fam-list">${m.overBudget.slice(0, 6).map((b) => `<li><span>${esc(b.category)}</span><span>${usd(b.spent)} spent of ${usd(b.budget)}</span></li>`).join("")}</ul>` : empty("No budgeted category is over yet.")}</div>
    ${m.months.length ? `<div class="fm-tile s4"><h3>Cash flow by month</h3><div class="fam-scroll"><table><thead><tr><th>Month</th><th>Income</th><th>Spending</th><th>Saved</th><th>Rate</th></tr></thead><tbody>${m.months.map((c) => `<tr><td>${fmtD(c.month + "-01", { month: "short", year: "numeric" })}</td><td>${usd(c.income)}${c.leftOut?.income ? `<small class="fm-leftout">${usd(c.leftOut.income)} one-off left out</small>` : ""}</td><td>${usd(c.spending)}${c.leftOut?.spending ? `<small class="fm-leftout">${usd(c.leftOut.spending)} one-off left out</small>` : ""}${c.notSpending && Object.values(c.notSpending).some((v) => v) ? `<small class="fm-leftout">${Object.entries(c.notSpending).filter(([, v]) => v).map(([k, v]) => `${usd(v)} ${esc(k.toLowerCase())} counted as saving`).join(" · ")}</small>` : ""}</td><td>${usd(c.savings)}</td><td>${c.rate ?? "–"}%</td></tr>`).join("")}</tbody></table></div></div>` : ""}
  </div>`;
}

/* ── Us ──────────────────────────────────────────────────── */

// ── Us: our compass, Growing Together (the weekly talk), a question of the week, rituals ──
const VALUE_LIST = ["Honesty", "Kindness", "Faith", "Family first", "Adventure", "Learning", "Health", "Generosity", "Gratitude", "Hard work",
  "Excellence", "Fun", "Respect", "Loyalty", "Courage", "Humility", "Service", "Curiosity", "Discipline", "Patience", "Independence",
  "Tradition", "Creativity", "Simplicity", "Financial freedom", "Compassion", "Responsibility", "Growth", "Joy", "Integrity"];
// Love-map questions (after the Gottmans): one a week, in order, then round again.
const QUESTIONS = ["What's one worry you haven't said out loud yet?", "What would a perfect Saturday look like for you this year?",
  "Which friend do you feel closest to right now, and why?", "What's something you're proud of this month that I might have missed?",
  "What do you want our kids to remember about their childhood?", "When do you feel most loved by me?",
  "What's a dream you've put on hold?", "What's weighing on you most at work right now?", "What's one thing you'd like us to do more of together?",
  "What did your family do well growing up that you'd like us to keep?", "Where would you go if we had a free week and no budget?",
  "What's something small I do that makes your day better?", "What's one thing you'd like to learn in the next year?",
  "When did you last feel really proud of our family?", "What's a habit of mine you'd like me to keep?", "What does a good evening at home look like to you?",
  "Who do you want to be in five years?", "What's one way I could support you better this month?", "What's a memory of us you go back to?",
  "What are you looking forward to most this season?", "What's something you need more of right now: rest, fun, help or space?",
  "What value do you most want Navya to carry with her?", "What's one money worry or hope you'd like us to talk about?",
  "If we wrote this year's story, what would the title be?", "What made you laugh this week?", "What's a tradition you'd like us to start?"];
const RIT_EVERY = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TALK = "Growing Together";
const weekNo = (iso) => Math.floor((new Date(iso + "T12:00:00") - new Date("2026-01-04T12:00:00")) / (7 * 86400000));
const qFor = (iso) => QUESTIONS[((weekNo(iso) % QUESTIONS.length) + QUESTIONS.length) % QUESTIONS.length];
// The next Growing Together (today if it's the day) and the one before: what's added in between is for the next one.
function meetDates(D, today) {
  const md = D.config?.us?.meetingDay ?? 0, next = addDays(today, (md - new Date(today + "T12:00:00").getDay() + 7) % 7);
  return { md, next, last: addDays(next, -7), day: DAYS[md], isToday: next === today, isTomorrow: daysBetween(today, next) === 1 };
}
const curQuestion = (R, M) => (R.questions || []).find((q) => q.week === M.next) || { week: M.next, text: qFor(M.next), answers: {} };

// What's waiting for whoever holds this phone.
function turnItems(D, C, R, me, other) {
  const M = meetDates(D, C.today), mine = (R.valuePicks || {})[me] || [], q = curQuestion(R, M), wk = C.week;
  const thanked = (R.appreciation || []).some((a) => a.from === me && a.date > M.last), rs = R.rituals || [], kept = (R.ritualLog || {})[wk] || [];
  const g = (R.growing || {})[M.next] || {}, added = [...(g.plans || []), ...(g.issues || [])].some((x) => x.by === me);
  return [
    !R.compass?.values?.length && { f: "values", t: "Pick your values", sub: mine.length ? `${mine.length} picked · tap to change` : "About 2 minutes", done: mine.length > 0 },
    { f: "question", t: "Answer this week's question", sub: q.answers?.[me] ? "Done · unlocks when you've both answered" : q.text, done: !!q.answers?.[me] },
    { f: "thanks", t: "Say thank you", sub: thanked ? "Done this week · add another" : `Something ${C.name(other)} or the kids did this week`, done: thanked },
    C.kids.some((k) => !k.unnamed) && (() => { const ks = C.kids.filter((k) => !k.unnamed), mine = ks.filter((k) => kidWeek(D, C, k).glows.some((o) => o.by === me));
      return { f: "notice", kid: true, t: "Notice the kids", sub: mine.length === ks.length ? "A glow for each · add more" : `A glow for ${ks.filter((k) => !mine.includes(k)).map((k) => k.name).join(" and ")}: something they did well`, done: mine.length === ks.length }; })(),
    { f: "meeting", t: "Something on your mind?", sub: added ? "Raised for Sunday · add another" : `Optional · it waits for ${TALK}'s One thing`, done: added },
    (() => { const shared = growthItems(D).some((g) => g.from === me && g.date > M.last); return { f: "share", grow: true, t: "Share a learning or idea", sub: shared ? "Done this week · share another" : "From a book, a coach, a podcast, or your own thinking", done: shared }; })(),
    ...growthTurnItems(D, C, me),
    rs.length && { f: "rituals", t: "Tick off a ritual", sub: `${kept.length} of ${rs.length} this week`, done: false },
  ].filter(Boolean);
}

// "This week": what's waiting for whoever holds this phone, between one Growing Together and the next.
function week(D, C) {
  const F = ctx.S.fam, R = D.rel || {}, other = F.me === "lokesh" ? "archana" : "lokesh";
  return `<div class="fm-bento">${kidsNudge(D, C)}${yourTurnTile(D, C, R, F.me, other)}</div>`;
}

function yourTurnTile(D, C, R, me, other) {
  const M = meetDates(D, C.today), items = turnItems(D, C, R, me, other), left = items.filter((x) => !x.done).length;
  return `<div class="fm-tile s4 fm-turn"><div class="fm-rowsplit"><h3 class="fm-name">Your turn, ${esc(C.name(me))}</h3><span class="sub">${left ? `Before ${TALK}, ${M.isToday ? "today" : M.day}` : "All done for this week"}</span></div>
    <ul>${items.map((x) => `<li><button type="button" class="fm-turnrow${x.done ? " done" : ""}" data-act="${x.kid ? "kidfocus" : x.grow ? "growfocus" : "usfocus"}" data-f="${x.f}"${x.kid ? ' data-type="encourage"' : ""}${x.id ? ` data-id="${x.id}"` : ""}><span class="ck" aria-hidden="true"></span><span class="tx"><b>${esc(x.t)}</b><span>${esc(x.sub)}</span></span><span class="go" aria-hidden="true">›</span></button></li>`).join("")}</ul></div>`;
}

function compassTile(R, C, me, other) {
  const cp = R.compass;
  if (cp?.values?.length) return `<div class="fm-tile s4 fm-compass"><div class="fm-rowsplit"><span class="fm-kicker">Our family compass</span><button class="fm-link" data-act="usfocus" data-f="compass">Edit</button></div>
    ${cp.mission ? `<p class="fm-mission">${esc(cp.mission)}</p>` : ""}
    <ul class="fm-values">${cp.values.map((v) => `<li><b>${esc(v.name)}</b>${v.looksLike ? `<span>${esc(v.looksLike)}</span>` : ""}</li>`).join("")}</ul>
    <p class="sub">${cp.setAt ? `Written together, ${fmtD(cp.setAt, { month: "long", year: "numeric" })}. ` : ""}Look at it again at your year-end retreat.</p></div>`;
  const picks = R.valuePicks || {}, mine = picks[me] || [], theirs = picks[other] || [], done = mine.length > 0 && theirs.length > 0;
  const both = done ? mine.filter((v) => theirs.includes(v)) : [];
  return `<div class="fm-tile s4 fm-compass"><span class="fm-kicker">Our family compass</span>
    <p class="fm-mission">Start with what matters to you.</p>
    <ol class="fm-steps"><li class="${done ? "done" : ""}"><b>Each of you picks up to 10 values</b>, on your own phone. You won't see each other's picks until you've both chosen.</li>
      <li class="${done ? "now" : ""}"><b>Look at where you overlap.</b> Choose 3–5 together and say what each looks like in your house.</li>
      <li><b>One sentence</b> that sums up the family you're building.</li></ol>
    <div class="fm-rowsplit"><span class="sub">You: <b>${mine.length ? `${mine.length} picked` : "not yet"}</b> · ${esc(C.name(other))}: <b>${theirs.length ? "done" : "not yet"}</b></span>
      <button class="fm-btn sm${mine.length ? "" : " pri"}" data-act="usfocus" data-f="values">${mine.length ? "Change my picks" : "Pick my values"}</button></div>
    ${done ? `<div class="fm-overlap"><b>You both picked</b><span>${both.map((v) => `<i>${esc(v)}</i>`).join("") || `<em class="sub">Nothing in common yet. That's a good conversation.</em>`}</span>
      <p class="sub">Only you: ${esc(mine.filter((v) => !both.includes(v)).join(", ") || "none")} · Only ${esc(C.name(other))}: ${esc(theirs.filter((v) => !both.includes(v)).join(", ") || "none")}. Worth asking each other why.</p>
      <button class="fm-btn sm pri" data-act="usfocus" data-f="compass">Write our compass together</button></div>` : ""}</div>`;
}

function questionTile(D, C, R, me, other) {
  const M = meetDates(D, C.today), qs = R.questions || [], cur = curQuestion(R, M);
  const a = cur.answers || {}, mineA = a[me], theirA = a[other];
  const body = cur.revealed && mineA && theirA ? `<div class="fm-answers"><div><b>${esc(C.name(me))}</b><p>${esc(mineA.text)}</p></div><div><b>${esc(C.name(other))}</b><p>${esc(theirA.text)}</p></div></div>`
    : !mineA ? `<div class="btnrow"><button class="fm-btn sm pri" data-act="usfocus" data-f="question">Answer</button><span class="sub">Only you see it until you've both answered.</span></div>`
    : !theirA ? `<p class="fm-locked">Your answer is in. It unlocks when ${esc(C.name(other))} answers.</p>`
    : `<p class="fm-locked">You've both answered.</p><div class="btnrow"><button class="fm-btn sm pri" data-act="revealq">Read them together</button></div>`;
  const past = qs.filter((q) => q.week < M.next && q.revealed).sort((x, y) => (x.week < y.week ? 1 : -1))[0];
  return `<div class="fm-tile s2 fm-qw"><span class="fm-kicker">Question of the week</span><p class="fm-qtext">${esc(cur.text)}</p>${body}
    ${past ? `<details class="fm-more"><summary>Last time: ${esc(past.text)}</summary><div class="fm-answers">${[me, other].map((p) => `<div><b>${esc(C.name(p))}</b><p>${esc(past.answers?.[p]?.text || "")}</p></div>`).join("")}</div></details>` : ""}</div>`;
}

function ritualsTile(R, C) {
  const wk = C.week, rs = R.rituals || [], log = R.ritualLog || {}, kept = log[wk] || [];
  const weeksSince = (id) => { const ws = Object.keys(log).filter((w) => w < wk && log[w].includes(id)).sort(); return ws.length ? Math.round(daysBetween(ws.at(-1), wk) / 7) : null; };
  return `<div class="fm-tile s2 fm-rituals"><div class="fm-rowsplit"><span class="fm-kicker">Our rituals</span><span class="sub">This week</span></div>
    ${rs.length ? `<ul class="fm-ritlist">${rs.map((r) => { const ws = r.every === "weekly" && !kept.includes(r.id) ? weeksSince(r.id) : null;
      return `<li><button type="button" class="fm-tick" data-act="keptritual" data-id="${r.id}" aria-pressed="${kept.includes(r.id)}" aria-label="Kept this week"></button><span><b>${esc(r.text)}</b><span class="sub"> · ${RIT_EVERY[r.every] || ""}</span>${ws >= 2 ? `<span class="fm-slip">${ws} weeks since the last one</span>` : ""}</span><button class="fm-link" data-act="del" data-file="rel" data-list="rituals" data-id="${r.id}">Remove</button></li>`; }).join("")}</ul>` : empty("The small things you do on purpose: a daily check-in, a weekly date, a monthly adventure.")}
    <div class="fam-form"><input name="ritual" placeholder="e.g. Sunday walk, just us"><select name="every">${Object.entries(RIT_EVERY).map(([k, v]) => `<option value="${k}"${k === "weekly" ? " selected" : ""}>${v}</option>`).join("")}</select><button class="fm-btn sm" data-act="addritual">Add</button></div>
    <p class="sub">No score. Just a nudge when one slips.</p></div>`;
}

// One job, big and plain, for the phone.
function usFocus(D, C, R, me, other) {
  const F = ctx.S.fam, f = F.usFocus, M = meetDates(D, C.today);
  const head = (t, sub) => `<button class="fm-back" data-act="usback">‹ Back</button><h2 class="fm-ftitle">${t}</h2>${sub ? `<p class="fm-fsub">${sub}</p>` : ""}`;
  const bar = (left, btn) => `<div class="fm-fbar"><span>${left}</span>${btn}</div>`;
  let body = "";
  if (f === "values") {
    const draft = (F.valDraft = F.valDraft || ((R.valuePicks || {})[me] || []).slice());
    body = head("Pick your values", `Tap up to 10 that matter most to you. ${esc(C.name(other))} won't see your picks until you've both chosen.`)
      + `<div class="fm-vchips big">${VALUE_LIST.map((v) => `<button type="button" class="fm-vchip" data-act="pickvalue" data-v="${esc(v)}" aria-pressed="${draft.includes(v)}">${esc(v)}</button>`).join("")}</div>`
      + bar(`<b>${draft.length}</b> of 10 picked`, `<button class="fm-btn pri" data-act="savevalues"${draft.length ? "" : " disabled"}>Done</button>`);
  } else if (f === "compass") {
    const picks = R.valuePicks || {}, both = (picks[me] || []).filter((v) => (picks[other] || []).includes(v));
    const d = (F.compDraft = F.compDraft || { values: (R.compass?.values || both.slice(0, 5).map((name) => ({ name, looksLike: "" }))).map((v) => ({ ...v })), mission: R.compass?.mission || "" });
    const names = d.values.map((v) => v.name), offer = [...new Set([...both, ...(picks[me] || []), ...(picks[other] || []), ...names])];
    body = head("Our family compass", "Do this one together. Choose 3–5 values, say what each looks like in your house, then one sentence for the family you're building.")
      + `<div class="fm-vchips big">${offer.map((v) => `<button type="button" class="fm-vchip${both.includes(v) ? " both" : ""}" data-act="compvalue" data-v="${esc(v)}" aria-pressed="${names.includes(v)}">${esc(v)}</button>`).join("")}</div>
      ${d.values.map((v, i) => `<label class="fm-fld"><b>${esc(v.name)}</b><input data-look="${i}" value="${esc(v.looksLike || "")}" placeholder="In our house this looks like…"></label>`).join("")}
      <label class="fm-fld"><b>Our sentence</b><textarea data-mission rows="3" placeholder="e.g. We grow together, tell the truth with kindness, and make room for adventure.">${esc(d.mission)}</textarea></label>`
      + bar(`${d.values.length} value${d.values.length === 1 ? "" : "s"}${d.values.length > 5 ? " · 3–5 works best" : ""}`, `<button class="fm-btn pri" data-act="savecompass"${d.values.length ? "" : " disabled"}>Save our compass</button>`);
  } else if (f === "question") {
    const cur = curQuestion(R, M);
    body = head("This week's question", "Only you can see your answer until you've both answered. Then you read them together.")
      + `<p class="fm-qtext big">${esc(cur.text)}</p><textarea name="answer" rows="5" placeholder="Write as much or as little as you like.">${esc(cur.answers?.[me]?.text || "")}</textarea>`
      + bar("", `<button class="fm-btn pri" data-act="answerq">Save my answer</button>`);
  } else if (f === "thanks") {
    const to = F.thanksTo || other;
    body = head("Say thank you", `Something small counts. You'll both see it at ${TALK}.`)
      + `<div class="fm-choice" role="group">${[other, ...C.kids.filter((k) => !k.unnamed).map((k) => k.id)].map((id) => `<button type="button" data-act="thanksto" data-to="${id}" aria-pressed="${to === id}">${esc(C.name(id))}</button>`).join("")}</div>
      <textarea name="text" rows="4" placeholder="Thank you for…"></textarea>` + bar("", `<button class="fm-btn pri" data-act="savethanks">Save</button>`);
  } else if (f === "meeting") {
    F.meetKind = "issue";
    body = head("Something on your mind?", `One thing, said plainly. It waits for ${TALK} (${esc(M.day)}), where one of you listens while the other speaks.`)
      + `<textarea name="issue" rows="4" placeholder="e.g. Mornings feel rushed and we snap at each other."></textarea>`
      + bar("", `<button class="fm-btn pri" data-act="savemeeting">Save</button>`);
  } else if (f === "rituals") {
    const kept = (R.ritualLog || {})[C.week] || [];
    body = head("Tick off a ritual", "Tap the ones you kept this week.")
      + `<ul class="fm-ritlist big">${(R.rituals || []).map((r) => `<li><button type="button" class="fm-tick" data-act="keptritual" data-id="${r.id}" aria-pressed="${kept.includes(r.id)}" aria-label="Kept this week"></button><span><b>${esc(r.text)}</b><span class="sub"> · ${RIT_EVERY[r.every] || ""}</span></span></li>`).join("")}</ul>`
      + bar("", `<button class="fm-btn pri" data-act="usback">Done</button>`);
  }
  return `<div class="fm-focusscreen">${body}</div>`;
}

// ── Sunday: Growing Together as a walk-through, one step at a time ──
// Steps with nothing to talk about are skipped (Kids without named kids; Growth without an idea
// you've both reflected on or an experiment due).
function walkSteps(D, C) {
  const M = meetDates(D, C.today), named = C.kids.filter((k) => !k.unnamed);
  const ready = growthItems(D).filter((g) => g.status === "open" && ["lokesh", "archana"].every((p) => (g.reflections || []).some((r) => r.by === p)));
  return [["thanks", "Thank-yous", "Say them out loud, then jot them down."],
    named.length && ["kids", "The kids", named.length > 1 ? "Wins for both, then one thing each to work on." : `Wins first, then one thing to work on with ${named[0].name}.`],
    (ready.length || expsDue(D, M).length) && ["growth", "Growth", "An idea you've both reflected on, and any experiment to check."],
    ["plan", "Plan the week", "Tap a day to add. Then add the week to Outlook."],
    ["one", "One thing", "Last, on purpose. One talks, the other listens and says back what they heard."],
    ["wrap", "Wrap up", "What you agreed. It's saved with this week's notes."]].filter(Boolean);
}
const readyIdeas = (D) => growthItems(D).filter((g) => g.status === "open" && ["lokesh", "archana"].every((p) => (g.reflections || []).some((r) => r.by === p)));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

function gtCard(D, C) {
  const M = meetDates(D, C.today), R = D.rel || {}, steps = walkSteps(D, C), g = (R.growing || {})[M.next] || {};
  const thanks = (R.appreciation || []).filter((a) => a.date > M.last).length, acts = C.home.upcoming.filter((a) => a.date <= addDays(M.next, 7)).length;
  const waiting = { thanks: thanks ? `${thanks} written` : "none written yet",
    kids: C.kids.filter((k) => !k.unnamed).map((k) => { const w = kidWeek(D, C, k); return `${k.name}: ${plural(w.glows.length, "win")}, ${w.grows.length} to work on`; }).join(" · "),
    growth: `${readyIdeas(D).length} idea${readyIdeas(D).length === 1 ? "" : "s"} ready${expsDue(D, M).length ? ` · ${expsDue(D, M).length} experiment to check` : ""}`,
    plan: `${acts} in the coming week`, one: (g.issues || []).length ? `${g.issues.length} raised` : "nothing raised", wrap: "" };
  return `<div class="fm-tile s4 fm-gt"><div class="fm-rowsplit"><div><span class="fm-kicker">${M.isToday ? "Today" : `${M.day}, ${fmtD(M.next)}`} · about 30 minutes</span><h3 class="fm-name">${TALK}</h3></div>
      <button class="fm-btn pri big" data-act="walkstart">${M.isToday ? "Start" : "Start early"}</button></div>
    <ol class="fm-gtsteps">${steps.map(([k, t]) => `<li><b>${t}</b><span class="sub">${waiting[k] || ""}</span></li>`).join("")}</ol>
    <p class="sub">One screen at a time. Add things for it during the week from <button class="fm-link" data-tab="week">This week</button> → Your turn.</p></div>`;
}

// A round initial for each person (two letters when two names share a first letter).
const AV_COLORS = ["#2C6B70", "#9B4FB5", "#C46F1E", "#3F6FBF", "#B0434A", "#4C8A3F"];
function avatar(C, id) {
  const ids = ["lokesh", "archana", ...C.kids.filter((k) => !k.unnamed).map((k) => k.id)], i = Math.max(0, ids.indexOf(id)), n = C.name(id) || "?";
  const clash = ids.some((x) => x !== id && (C.name(x) || "")[0] === n[0]);
  return `<span class="fm-av" style="background:${AV_COLORS[i % AV_COLORS.length]}" aria-hidden="true">${esc(n.slice(0, clash ? 2 : 1))}</span>`;
}
// A big text box that grows as you type. With `enter`, Enter adds what's typed (Shift+Enter: new line).
const bigBox = (key, ph, enter, extra = "", rows = 3, value = "") => `<div class="fm-entry"><textarea class="fm-bigbox fm-grow" rows="${rows}" data-keep="${key}" placeholder="${esc(ph)}"${enter ? ` data-enter="${enter}"` : ""} ${extra}>${esc(value)}</textarea>${enter ? `<div class="fm-keyhint"><span>Enter adds it · Shift+Enter for a new line</span><button type="button" class="fm-btn sm" data-act="enteradd">Add</button></div>` : ""}</div>`;

// The coach's drafts for this Growing Together's kids talk (Mode R writes review/<week>.json kidTalk).
function coachKidTalk(D, M) {
  return (D.reviews || []).filter((r) => r.kidTalk?.for === M.next).map((r) => r.kidTalk).at(-1) || null;
}
// What's written for each child at this talk: from what's saved, else the coach's script.
function ktInit(D, C, M) {
  const ck = coachKidTalk(D, M);
  return Object.fromEntries(C.kids.filter((k) => !k.unnamed).map((k) => {
    const t = talksOf(D, k.id)[M.next] || {}, w = t.workOn || {}, cs = ck?.kids?.[k.id]?.workOn?.script || [];
    return [k.id, { callOut: t.callOut || "", trait: w.trait || "", plan: w.plan || "", opener: w.opener || "", script: (w.script || cs).map((x) => ({ step: x.step || "", say: x.say || "" })), coachAt: ck?.draftedAt || null }];
  }));
}

function thanksStep(D, C, M) {
  const F = ctx.S.fam, R = D.rel || {}, from = F.thFrom || F.me, named = C.kids.filter((k) => !k.unnamed);
  const to = [...["lokesh", "archana"].filter((p) => p !== from), ...named.map((k) => k.id)];
  const appr = (R.appreciation || []).filter((a) => a.date > M.last).sort((a, b) => (a.date < b.date ? -1 : 1));
  const card = (id) => { const list = appr.filter((a) => a.to === id);
    return `<div class="fm-gcard"><h3 class="fm-gname">${avatar(C, id)}${esc(C.name(id))}</h3>
      ${list.length ? `<ul class="fm-glines">${list.map((a) => `<li><span>${esc(a.text)}</span><span class="by">${esc(C.name(a.from))}<button type="button" class="fm-x" data-act="del" data-file="rel" data-list="appreciation" data-id="${a.id}" aria-label="Remove">×</button></span></li>`).join("")}</ul>` : ""}
      ${bigBox(`th:${id}`, "Thank you for…", "thanks", `data-to="${id}"`)}</div>`; };
  return `<div class="fm-saying"><span class="sub">Who's saying it:</span><span class="fm-seg2" role="group">${["lokesh", "archana"].map((p) => `<button type="button" data-act="thfrom" data-p="${p}" aria-pressed="${p === from}">${esc(C.name(p))}</button>`).join("")}</span></div>
    <div class="fm-gcards">${to.map(card).join("")}</div>`;
}

// A starting script for the latest thing logged to work on, matched to the child's age, until the
// coach drafts a tailored one (Mode R). Everything in it is editable.
function starterTalk(k, C, concern, value, win) {
  const n = k.name, names = ["lokesh", "archana", ...C.kids.map((x) => x.id)].map((x) => C.name(x)).filter(Boolean);
  let c = String(concern || "").trim().replace(/[.!\s]+$/, "");
  if (/^[A-Z][a-z]/.test(c) && !names.some((x) => c.startsWith(x))) c = c[0].toLowerCase() + c.slice(1); // "Phone…" → "phone…", not names or "PE"
  const v = value ? value.toLowerCase() : "";
  if (stageOf(k) === "teen") return {
    opens: ["“Got ten minutes on the drive later? Nothing's wrong; I just want to hear how things are going.”", "“Can I ask you about something I noticed this week? I'd like to hear your side first.”", `“I've noticed ${c}. What's going on for you around then?”`],
    script: [
      { step: "Pick the moment", say: `Side by side and in private: a drive or a walk with ${n}. Not right before bed, and not when either of you is upset.` },
      { step: "Start with connection", say: win ? `Start with a real strength from this week (“${win.replace(/[.\s]+$/, "")}”): say what you saw and why it mattered.` : `Start with something real you appreciate about ${n} this week, said specifically.` },
      { step: "Describe, don't label", say: `“I've noticed something this week: ${c}.” Just what happened; no “always”, “never” or labels.` },
      { step: `Ask ${n}'s side first, and listen`, say: "“What's going on for you around that?” Then say back what you heard before you answer." },
      { step: "Share your concern once", say: v ? `One or two sentences on why it matters, tied to ${v}: “We care about this because…”` : `One or two sentences on why it matters (sleep, health, school, fairness), tied to something ${n} cares about.` },
      { step: "Solve it together", say: `“What would make this easier?” Let ${n} suggest first; offer one idea only if they're stuck.` },
      { step: "Agree and follow up", say: "Agree one small step to try this week, put it in Our plan, and check in at the next Growing Together." }],
    avoid: `lecturing, labels, comparing ${n} with a sibling or friends, bringing it up in front of others, or deciding the rule before ${n} has spoken.` };
  return {
    opens: ["“I can see that's hard. Let's do it together.”", "“What can you do instead? Show me.”", "“Let's practise that, just you and me.”"],
    script: [
      { step: "In the moment, calm and close", say: `Get down to ${n}'s level: a hand on the shoulder, calm voice, short sentences.` },
      { step: "Name the feeling", say: "“You're upset. That's hard.” Name the feeling before the limit." },
      { step: "Say what to do instead", say: `About “${c}”: say the limit in a few words, then exactly what to do instead (not just what not to do).` },
      { step: "Practise when it's calm", say: `Later, when everyone's calm, practise the right way as a two-minute game${v ? ` (that's ${v})` : ""}.` },
      { step: `Catch ${n} doing it`, say: `The moment ${n} gets it right, praise the effort by name, right away${v ? `: “That was ${v}!”` : "."}` }],
    avoid: `long explanations, “why did you do that?” (${n} can't answer it yet), and taking things away without showing what to do instead.` };
}

const obsItem = (o, C, me, kid) => `<li><span>${esc(o.note || o.trait)}</span><span class="by">${o.trait && o.note ? `${esc(o.trait)} · ` : ""}${esc(C.name(o.by))}${o.by === me ? `<button type="button" class="fm-x" data-act="kobsdel" data-kid="${kid}" data-id="${o.id}" aria-label="Remove">×</button>` : ""}</span></li>`;

function kidsStep(D, C, M) {
  const F = ctx.S.fam, half = F.kHalf || "g", named = C.kids.filter((k) => !k.unnamed), coach = coachKidTalk(D, M), ck = coach?.kids || {};
  const dr = (F.ktDraft = F.ktDraft || ktInit(D, C, M));
  for (const k of named) { // a new draft from the coach replaces the script it drafted before
    const d = (dr[k.id] = dr[k.id] || { callOut: "", trait: "", plan: "", opener: "", script: [], coachAt: null }), cs = ck[k.id]?.workOn?.script;
    if (coach && d.coachAt !== coach.draftedAt) { if (cs?.length) d.script = cs.map((x) => ({ step: x.step || "", say: x.say || "" })); d.coachAt = coach.draftedAt; }
    // No coach draft for this child: a starting script for the latest concern, refreshed when a new
    // one is logged, as long as it hasn't been edited.
    const w = kidWeek(D, C, k), g = w.grows.at(-1);
    if (!ck[k.id]?.workOn && g) {
      const key = `${g.id}|${d.trait}`;
      if (d.tmplKey !== key && (!d.script.length || JSON.stringify(d.script) === d.tmpl)) {
        const t = starterTalk(k, C, g.note || g.trait, d.trait, w.glows.at(-1)?.note);
        d.script = t.script; d.tmpl = JSON.stringify(t.script); d.tmplKey = key;
      }
    }
  }
  const tog = `<div class="fm-tog2" role="group" aria-label="Part"><button type="button" class="g" data-act="khalf" data-v="g" aria-pressed="${half === "g"}">1 · Wins</button><button type="button" class="w" data-act="khalf" data-v="w" aria-pressed="${half === "w"}">2 · Work on</button></div>`;
  const run = F.run?.kind === "kids" ? F.run : null;
  const winCard = (k) => { const w = kidWeek(D, C, k), d = dr[k.id], says = ck[k.id]?.winSays || [], teen = stageOf(k) === "teen";
    return `<section class="fm-gcard fm-kidtalk" data-kid="${k.id}"><h3 class="fm-gname">${avatar(C, k.id)}${esc(k.name)}<span class="sub">${plural(w.glows.length, "win")}</span></h3>
      ${w.glows.length ? `<ul class="fm-glines win">${w.glows.map((o) => obsItem(o, C, F.me, k.id)).join("")}</ul>` : ""}
      ${bigBox(`win:${k.id}`, `What did ${k.name} do well?`, "win", `data-kid="${k.id}"`)}
      <div class="fm-sayit"><span class="fm-subk">Say it (optional)</span>
        ${says.length ? `<div class="fm-sugg">${says.map((s) => `<button type="button" data-act="usesay">${esc(s)}</button>`).join("")}</div>` : ""}
        <textarea class="fm-bigbox sm fm-grow" rows="2" data-kt="callOut" data-keep="co:${k.id}" placeholder="${teen ? "e.g. On the drive: “I noticed how you helped your teammate.”" : "e.g. At bedtime: “You were so patient waiting for your turn today.”"}">${esc(d.callOut)}</textarea></div></section>`; };
  const workCard = (k) => {
    const w = kidWeek(D, C, k), d = dr[k.id], st = stageOf(k), prev = planOf(D, k.id, M.next, true), hopes = hopesOf(D, k.id);
    const coachW = ck[k.id]?.workOn, g = w.grows.at(-1), cw = coachW || (g ? starterTalk(k, C, g.note || g.trait, d.trait, w.glows.at(-1)?.note) : null);
    const opts = [...new Set([...hopes, ...valueGroups(D).flatMap(([, l]) => l), ...(d.trait ? [d.trait] : [])])];
    return `<section class="fm-gcard fm-kidtalk" data-kid="${k.id}"><h3 class="fm-gname">${avatar(C, k.id)}${esc(k.name)}</h3>
      ${prev ? `<div class="fm-lastline"><span><b>Last time:</b> ${esc(prev.workOn.plan || prev.workOn.opener || prev.workOn.trait)}</span>
        <div class="fm-choice small" role="group">${Object.entries(RESULTS).map(([r, l]) => `<button type="button" data-act="ktresult" data-kid="${k.id}" data-w="${prev.week}" data-r="${r}" aria-pressed="${prev.result === r}">${l}</button>`).join("")}</div></div>` : ""}
      ${w.grows.length ? `<ul class="fm-glines grow">${w.grows.map((o) => obsItem(o, C, F.me, k.id)).join("")}</ul>` : `<p class="sub">Nothing logged to work on with ${esc(k.name)}. Add one, or skip.</p>`}
      ${bigBox(`grow:${k.id}`, `Something to work on with ${k.name}?`, "grow", `data-kid="${k.id}"`, 2)}
      <label class="fm-kline"><span class="sub">Value</span><select data-kt="trait" data-keep="tr:${k.id}"><option value="">Choose…</option>${opts.map((v) => `<option${v === d.trait ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
      <div class="fm-coach"><div class="ch"><b>How we'll say it</b>${coachW ? `<span class="src">Drafted by your coach from what you logged · edit freely</span>` : cw ? `<span class="src">A starting script for “${esc((g.note || g.trait).slice(0, 80))}”, for ${esc(k.name)}'s age · edit freely</span>` : ""}</div>
        ${cw ? `${cw.about ? `<p class="fm-about">${esc(cw.about)}</p>` : ""}${cw.opens?.length ? `<span class="fm-subk">Ways to open · tap one to use it</span><div class="fm-sugg">${cw.opens.map((s) => `<button type="button" data-act="useopen" class="${s === d.opener ? "used" : ""}">${esc(s)}</button>`).join("")}</div>` : ""}`
          : `<p class="sub">Add something to work on above and a script for it shows here.</p>`}
        <span class="fm-subk">Your opening line</span><textarea class="fm-opener fm-grow" rows="2" data-kt="opener" data-keep="op:${k.id}" placeholder="${cw ? "Tap a way to open above, or write your own." : "How you'll start, in your own words."}">${esc(d.opener)}</textarea>
        ${d.script.length ? `<span class="fm-subk">The script</span><ol class="fm-script">${d.script.map((x, i) => `<li><span class="h">${esc(x.step)}</span><textarea class="fm-grow" rows="2" data-kts="${i}" data-keep="sc:${k.id}:${i}">${esc(x.say)}</textarea></li>`).join("")}</ol>` : ""}
        ${cw?.avoid ? `<div class="fm-avoid"><b>Avoid:</b> ${esc(cw.avoid)}</div>` : ""}
        <div class="fm-tools">${coachW && !run ? `<button type="button" class="fm-btn sm" data-act="kdraft" data-kid="${k.id}">↻ Another version</button><button type="button" class="fm-btn sm" data-act="kdraft" data-kid="${k.id}" data-note="shorter">Shorter</button>` : cw && !run ? `<button type="button" class="fm-btn sm" data-act="kdraft" data-kid="${k.id}">Tailor it with your coach (2–4 min)</button>` : ""}${d.opener || d.script.length ? `<button type="button" class="fm-btn sm" data-act="kcopy" data-kid="${k.id}">Copy</button>` : ""}</div>
      </div>
      <span class="fm-subk">Our plan</span><textarea class="fm-bigbox fm-grow" rows="3" data-kt="plan" data-keep="pl:${k.id}" placeholder="${st === "teen" ? `e.g. ${esc(C.name("lokesh"))} talks with ${esc(k.name)} on Tuesday; agree a phone-down time together; check in Sunday.` : `e.g. Turn-taking game with a timer after dinner, Mon, Wed and Fri.`}">${esc(d.plan)}</textarea>
    </section>`;
  };
  const coachBar = half !== "w" ? "" : run ? `<p class="sub fam-run">Your coach is drafting how to say it… usually 2–4 minutes. ${run.url ? `<a href="${esc(run.url)}" target="_blank" rel="noopener">View run</a> · ` : ""}<button class="fm-link" data-act="reload">Check now</button></p>`
    : coach ? "" : `<div class="fm-coachask"><p>Each child's script below starts from what you logged. Your coach can tailor them: ways to open, the script and what to avoid, in a few minutes.</p><button type="button" class="fm-btn pri" data-act="kdraft">Tailor them now (2–4 min)</button></div>`;
  return `${tog}${coachBar}<div class="fm-gcards two">${named.map(half === "g" ? winCard : workCard).join("")}</div>
    <p class="fm-hint">${half === "g" ? "Be specific about what they did, and say it soon. Then tap 2 · Work on." : "One thing each. No shaming, no comparing."}</p>`;
}

function planStep(D, C, M) {
  const F = ctx.S.fam, days = Array.from({ length: 7 }, (_, i) => addDays(M.next, i + 1)), named = C.kids.filter((k) => !k.unnamed);
  if (!days.includes(F.planDay)) F.planDay = days.find((d) => wkday(d) === 6) || days[0];
  const acts = (D.home?.activities || []).filter((a) => a.date && days.includes(a.date) && a.status !== "skipped").sort((a, b) => ((a.time || "") < (b.time || "") ? -1 : 1));
  const fors = [["family", "Family"], ["us", "Us"], ...named.map((k) => [k.id, k.name])], forSel = F.plFor || "family";
  const edge = (a) => (a.for === "us" ? "#B0434A" : a.for && a.for !== "family" ? AV_COLORS[(2 + named.findIndex((k) => k.id === a.for)) % AV_COLORS.length] : "var(--fam)");
  const ev = (a) => `<li class="fm-ev${a.calendarAt ? " cal" : ""}" style="border-left-color:${edge(a)}"><span class="t">${[timeLabel(a.time), a.for === "us" ? `${C.name("lokesh")} & ${C.name("archana")}` : a.for && a.for !== "family" ? C.name(a.for) : "family"].filter(Boolean).map(esc).join(" · ")}</span><b>${esc(a.what)}</b><button type="button" class="fm-x" data-act="actdel" data-id="${a.id}" aria-label="Remove ${esc(a.what)}">×</button></li>`;
  const toCal = acts.filter((a) => a.status === "planned" && !a.calendarAt).length;
  return `<div class="fm-ideas">${ACT_IDEAS.concat("Date night").map((x) => `<button type="button" class="fm-vchip" data-act="plidea" data-v="${esc(x)}">${esc(x)}</button>`).join("")}</div>
    <div class="fm-weekgrid">${days.map((d) => { const list = acts.filter((a) => a.date === d), we = [0, 6].includes(wkday(d));
      return `<div class="fm-wday${we ? " we" : ""}${d === F.planDay ? " sel" : ""}"><div class="dh"><b>${new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" })}</b><span>${fmtD(d)}</span></div>
        ${list.length ? `<ul>${list.map(ev).join("")}</ul>` : ""}<button type="button" class="fm-wadd" data-act="plday" data-d="${d}" aria-label="Add to ${dayLabel(d)}">+</button></div>`; }).join("")}</div>
    <div class="fm-pladd"><b>Add to ${dayLabel(F.planDay)}</b>
      ${bigBox("pl:what", "What? e.g. Pumpkin patch at Marymoor", "plan", 'name="plwhat"', 2)}
      <div class="fm-plrow"><input type="time" name="pltime" data-keep="pl:time" aria-label="Time (optional)"><span class="fm-choice small fm-for" role="group" aria-label="Who it's for">${fors.map(([k, l]) => `<button type="button" data-act="plfor" data-k="${k}" aria-pressed="${k === forSel}">${esc(l)}</button>`).join("")}</span>
        <input name="plwhere" data-keep="pl:where" placeholder="Where (optional)"></div></div>
    <p class="fm-hint">“Add the week to Outlook” downloads a calendar file with ${toCal ? `${toCal} activit${toCal === 1 ? "y" : "ies"}` : "the week's activities"} not yet on the calendar; open it and they go into Outlook.</p>`;
}

function walk(D, C) {
  const F = ctx.S.fam, R = D.rel || {}, M = meetDates(D, C.today), steps = walkSteps(D, C);
  let i = steps.findIndex((s) => s[0] === F.walk); if (i < 0) { i = 0; F.walk = steps[0][0]; }
  const [key, title, hint] = steps[i], last = i === steps.length - 1;
  let body = "";
  if (key === "thanks") body = thanksStep(D, C, M);
  else if (key === "kids") body = kidsStep(D, C, M);
  else if (key === "growth") {
    const due = expsDue(D, M), g = readyIdeas(D)[0];
    if (g && F.growId !== g.id) { F.growId = g.id; F.talkDraft = null; }
    const d = g ? (F.talkDraft = F.talkDraft || { takeaway: g.takeaway || "", what: "", days: "14", values: (g.values || []).slice() }) : null, comp = compassNames(D);
    body = `${due.length ? `<span class="fm-kicker">Experiments to check</span><ul class="fam-list">${due.map((x) => `<li class="fm-exprow"><span><b>${esc(x.experiment.what)}</b><span class="sub"> · since ${fmtD(x.experiment.from)}. Did we do it?</span></span><span class="fm-choice small">${Object.entries(EXP_RESULTS).map(([k, l]) => `<button type="button" data-act="exresult" data-id="${x.id}" data-r="${k}">${l}</button>`).join("")}</span></li>`).join("")}</ul>` : ""}
      ${g ? `<div class="fm-ideabox"><span class="fm-kicker">From ${esc(C.name(g.from))}</span><p class="fm-idea-title">${esc(g.title)}</p><p class="fm-idea-text">${esc(g.idea)}</p></div>
        <div class="fm-answers">${["lokesh", "archana"].map((p) => `<div><b>${esc(C.name(p))}</b><p>${esc((g.reflections || []).find((r) => r.by === p)?.text || "")}</p></div>`).join("")}</div>
        <label class="fm-fld"><b>What we'll take from it</b><textarea data-gt="takeaway" rows="2">${esc(d.takeaway)}</textarea></label>
        <label class="fm-fld"><b>Try it as a small experiment (optional)</b><input data-gt="what" value="${esc(d.what)}" placeholder="e.g. No phones at dinner"></label>
        <div><span class="sub">Check in after</span><div class="fm-choice small" role="group">${CHECK_IN.map(([k, l]) => `<button type="button" data-act="talkdays" data-k="${k}" aria-pressed="${d.days === k}">${l}</button>`).join("")}</div></div>
        ${comp.length ? `<div><span class="fm-kicker">Which compass value does it serve?</span>${valueChips(comp, d.values, "talkvalue")}</div>` : ""}
        ${readyIdeas(D).length > 1 ? `<p class="sub">${readyIdeas(D).length - 1} more waiting; one a week is plenty.</p>` : ""}` : ""}`;
  } else if (key === "plan") body = planStep(D, C, M);
  else if (key === "one") {
    const issues = ((R.growing || {})[M.next] || {}).issues || [];
    body = `${issues.length ? issues.map((x) => `<p class="fm-issue big">“${esc(x.text)}”<span class="sub"> ${esc(C.name(x.by))}, ${fmtD(x.date)}</span></p>`).join("") + (issues.length > 1 ? `<p class="sub">Pick one for today; the other can wait a week.</p>` : "") : `<p class="fm-fsub">Nothing raised this week. Anything now?</p>`}
      ${bigBox("one:issue", "Something on your mind? Say it plainly, e.g. Mornings feel rushed and we snap at each other.", "issue")}
      <p class="fm-hint">One topic. Understand each other first; solve second.</p>`;
  } else if (key === "wrap") {
    const rv = (D.reviews || []).find((r) => r.weekStart === C.week), n = rv?.notes || {};
    const kidsSaved = C.kids.filter((k) => talksOf(D, k.id)[M.next]?.workOn).map((k) => `${esc(k.name)}: ${esc(talksOf(D, k.id)[M.next].workOn.trait || "a plan")}`);
    const exps = growthItems(D).filter((g) => g.experiment && g.experiment.from === C.today).map((g) => esc(g.experiment.what));
    const plans = C.home.upcoming.filter((a) => a.date <= addDays(M.next, 7)).length, thanks = (R.appreciation || []).filter((a) => a.date > M.last).length;
    body = `<ul class="fm-saved"><li><b>Thank-yous:</b> ${thanks}</li>${kidsSaved.length ? `<li><b>Kids:</b> ${kidsSaved.join(" · ")}</li>` : ""}${exps.length ? `<li><b>Trying:</b> ${exps.join(" · ")}</li>` : ""}<li><b>This week:</b> ${plans} family activit${plans === 1 ? "y" : "ies"} planned</li></ul>
      <label class="fm-fld"><b>What we agreed · one per line</b><textarea data-notes="changes" rows="4" placeholder="e.g. Lunches packed the night before">${esc((n.changes || []).join("\n"))}</textarea></label>
      <label class="fm-fld"><b>What we talked about (optional)</b><textarea data-notes="discussed" rows="3">${esc(n.discussed || "")}</textarea></label>`;
  }
  const wide = ["thanks", "kids", "plan"].includes(key);
  return `<div class="fm-focusscreen fm-walk${wide ? " wide" : ""}"><button class="fm-back" data-act="walkexit">‹ Leave</button>
    <div class="fm-walkhead"><span class="fm-kicker">${TALK} · step ${i + 1} of ${steps.length}</span><span class="fm-dots">${steps.map((_, j) => `<i class="${j < i ? "done" : j === i ? "now" : ""}"></i>`).join("")}</span></div>
    <h2 class="fm-ftitle">${title}</h2><p class="fm-fsub">${hint}</p>${body}
    <div class="fm-fbar">${i ? `<button class="fm-btn" data-act="walkprev">‹ Back</button>` : "<span></span>"}<span class="fm-fbarr">${key === "plan" ? `<button class="fm-btn" data-act="plics">Add the week to Outlook</button>` : ""}<button class="fm-btn pri" data-act="walknext">${last ? "Finish" : "Next ›"}</button></span></div></div>`;
}

// What's typed in the Enter-to-add boxes (thank-yous, wins, things to work on, the week's plan),
// saved in one write per file. Boxes are cleared first so a redraw doesn't bring the text back.
async function addEntries(els) {
  const F = ctx.S.fam, today = todayISO(), th = [], obs = [], issues = [], undo = [];
  let plan = false;
  for (const el of els) {
    const text = el.value.trim(), type = el.dataset.enter; if (!text) continue;
    if (type === "plan") { plan = true; continue; }
    undo.push([el, el.value]); el.value = "";
    if (type === "issue") issues.push({ id: newId(), by: F.me, date: today, text });
    else if (type === "thanks") th.push({ id: newId(), date: today, from: F.thFrom || F.me, to: el.dataset.to, text });
    else obs.push([el.dataset.kid, { id: newId(), date: today, by: F.me, trait: "", type: type === "win" ? "encourage" : "correct", note: text }]);
  }
  try {
    if (issues.length) { const M = meetDates(data(), today); await ctx.store.update(FILES.rel[0], FILES.rel[1], (r) => { const g = { ...(r.growing || {}) }, cur = { plans: [], issues: [], ...(g[M.next] || {}) }; g[M.next] = { ...cur, issues: [...cur.issues, ...issues] }; return { ...r, growing: g }; }, "family: growing together: on my mind"); }
    if (th.length) await ctx.store.update(FILES.rel[0], FILES.rel[1], (r) => ({ ...r, appreciation: [...(r.appreciation || []), ...th] }), `family: ${th.length > 1 ? `${th.length} thank-yous` : "appreciation"}`);
    if (obs.length) await ctx.store.update(FILES.kids[0], FILES.kids[1], (k) => { for (const [who, o] of obs) { k[who] = k[who] || { appointments: [], goals: [], observations: [] }; k[who].observations = [...(k[who].observations || []), o]; } return k; },
      `family: ${obs.map(([who, o]) => `${who} ${GLOW[o.type].toLowerCase()}`).join(", ")}`);
    if (plan) await planAdd();
  } catch (e) {
    undo.forEach(([el, v]) => { el.value = v; });
    flash("Couldn't save: " + (e.message || e), true);
  }
  draw();
}
// The Plan-the-week add box → a family activity on the chosen day.
async function planAdd() {
  const F = ctx.S.fam, box = document.querySelector(".fm-pladd"); if (!box) return;
  const f = (n) => box.querySelector(`[name=${n}]`), what = f("plwhat").value.trim(); if (!what) return;
  const time = f("pltime").value, where = f("plwhere").value.trim(), who = F.plFor || "family";
  const fields = { what, date: F.planDay, ...(time ? { time } : {}), ...(where ? { where } : {}), ...(who !== "family" ? { for: who } : {}) };
  f("plwhat").value = ""; f("pltime").value = ""; f("plwhere").value = ""; F.plFor = "family"; // who it's for goes back to Family for the next one
  await ctx.store.update(FILES.home[0], FILES.home[1], (h) => ({ ...h, activities: [...(h.activities || []), { id: newId(), ...fields, status: "planned", by: F.me, added: todayISO() }] }), "family: family activity");
}

// The week's activities as an .ics file (floating local times; all-day without a time). Kids'
// appointments carry their name in front, and "just us" ones both of yours, as the Outlook links do.
function weekIcs(acts, C) {
  const pad = (n) => String(n).padStart(2, "0"), d8 = (iso) => iso.replace(/-/g, "");
  const tx = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const fold = (l) => { const out = []; while (l.length > 74) { out.push(l.slice(0, 74)); l = " " + l.slice(74); } out.push(l); return out.join("\r\n"); };
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Family dashboard//Growing Together//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const a of acts) {
    L.push("BEGIN:VEVENT", `UID:${a.id}@family-dashboard`, `DTSTAMP:${stamp}`);
    if (a.time) { const [h, m] = a.time.split(":").map(Number); L.push(`DTSTART:${d8(a.date)}T${pad(h)}${pad(m)}00`, `DTEND:${d8(a.date)}T${h + 2 > 23 ? "235900" : `${pad(h + 2)}${pad(m)}00`}`); }
    else L.push(`DTSTART;VALUE=DATE:${d8(a.date)}`, `DTEND;VALUE=DATE:${d8(addDays(a.date, 1))}`);
    L.push(`SUMMARY:${tx(calTitle(a, C))}`);
    if (a.where) L.push(`LOCATION:${tx(a.where)}`);
    L.push("DESCRIPTION:Planned at Growing Together on our family dashboard.", "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}

// Keeps what's typed across a redraw: values of [data-keep] boxes, and which one had the cursor.
// (The kids talk boxes, [data-kt], come back from F.ktDraft instead.)
function stash() {
  const F = ctx.S.fam, vals = {}, a = document.activeElement, fk = a?.dataset?.keep || null;
  let n = 0;
  document.querySelectorAll("#main [data-keep]").forEach((el) => { if (!el.matches("[data-kt],[data-kts]")) { vals[el.dataset.keep] = el.value; n++; } });
  if (n || fk) F.keepVals = { vals, focus: fk, sel: fk && typeof a.selectionStart === "number" ? [a.selectionStart, a.selectionEnd] : null };
}
function unstash(main) {
  const F = ctx.S.fam, K = F.keepVals; F.keepVals = null;
  const at = (k) => main.querySelector(`[data-keep="${CSS.escape(k)}"]`);
  if (K) for (const [k, v] of Object.entries(K.vals)) { const el = at(k); if (el && !el.matches("[data-kt],[data-kts]")) el.value = v; }
  main.querySelectorAll("textarea.fm-grow").forEach(autoGrow);
  const el = K?.focus && at(K.focus);
  if (el) { el.focus({ preventScroll: true }); if (K.sel) try { el.setSelectionRange(Math.min(K.sel[0], el.value.length), Math.min(K.sel[1], el.value.length)); } catch { /* select */ } }
}
function autoGrow(el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`; }

// Compass and rituals, together: look at it often, edit it rarely.
function foundationsTile(R, C, me, other) {
  const cp = R.compass, wk = C.week, rs = R.rituals || [], kept = (R.ritualLog || {})[wk] || [];
  const picks = R.valuePicks || {}, mine = picks[me] || [];
  const compass = cp?.values?.length
    ? `${cp.mission ? `<p class="fm-mission sm">${esc(cp.mission)}</p>` : ""}<div class="fm-vchips">${cp.values.map((v) => `<span class="fm-vchip on" title="${esc(v.looksLike || "")}">${esc(v.name)}</span>`).join("")}</div>
      <button class="fm-link" data-act="usfocus" data-f="compass">Edit the compass</button>`
    : (mine.length && (picks[other] || []).length) ? (() => { const theirs = picks[other], both = mine.filter((v) => theirs.includes(v));
      return `<div class="fm-overlap"><b>You both picked</b><span>${both.map((v) => `<i>${esc(v)}</i>`).join("") || `<em class="sub">Nothing in common yet. That's a good conversation.</em>`}</span>
        <p class="sub">Only you: ${esc(mine.filter((v) => !both.includes(v)).join(", ") || "none")} · Only ${esc(C.name(other))}: ${esc(theirs.filter((v) => !both.includes(v)).join(", ") || "none")}. Worth asking each other why.</p>
        <button class="fm-btn sm pri" data-act="usfocus" data-f="compass">Write our compass together</button></div>`; })()
    : `<p class="sub">Not written yet. Each of you picks your values first (${mine.length ? "you've picked yours" : "you haven't yet"}; ${esc(C.name(other))} ${(picks[other] || []).length ? "has" : "hasn't"}), then you write it together.</p>
      <button class="fm-btn sm" data-act="usfocus" data-f="${mine.length && (picks[other] || []).length ? "compass" : "values"}">${mine.length && (picks[other] || []).length ? "Write it together" : "Pick my values"}</button>`;
  return `<div class="fm-tile s2 fm-found"><span class="fm-kicker">Our family compass</span>${compass}
    <span class="fm-kicker" style="margin-top:14px">Our rituals · this week</span>
    ${rs.length ? `<ul class="fm-ritlist">${rs.map((r) => `<li><button type="button" class="fm-tick" data-act="keptritual" data-id="${r.id}" aria-pressed="${kept.includes(r.id)}" aria-label="Kept this week"></button><span><b>${esc(r.text)}</b><span class="sub"> · ${RIT_EVERY[r.every] || ""}</span></span></li>`).join("")}</ul>` : `<p class="sub">The small things you do on purpose: a daily check-in, a weekly date, a monthly adventure.</p>`}
    <details class="fm-more"><summary>${rs.length ? "Edit rituals" : "Add a ritual"}</summary>
      ${rs.length ? `<ul class="fam-list">${rs.map((r) => `<li><span>${esc(r.text)}</span><button class="fm-link" data-act="del" data-file="rel" data-list="rituals" data-id="${r.id}">Remove</button></li>`).join("")}</ul>` : ""}
      <div class="fam-form"><input name="ritual" placeholder="e.g. Sunday walk"><select name="every">${Object.entries(RIT_EVERY).map(([k, v]) => `<option value="${k}"${k === "weekly" ? " selected" : ""}>${v}</option>`).join("")}</select><button class="fm-btn sm" data-act="addritual">Add</button></div></details</div></div>`;
}

function us(D, C) {
  const R = D.rel || {}, F = ctx.S.fam, other = F.me === "lokesh" ? "archana" : "lokesh";
  if (F.usFocus) return usFocus(D, C, R, F.me, other);
  return `<div class="fm-bento">${gtCard(D, C)}${questionTile(D, C, R, F.me, other)}${foundationsTile(R, C, F.me, other)}</div>`;
}

/* ── Nutrition: plan the week's meals, review last week's ── */

const dayName = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
// Choosing a dish for one meal: cuisines, favorites and looked-up dishes, ingredients beside the
// list, and a web lookup (by the routine) for anything that isn't there.
function dishPicker(D, C, F) {
  const P = F.nutPick, label = SLOTS.find(([k]) => k === P.slot)[1], q = (F.pickQ || "").trim().toLowerCase();
  const cur = (D.nutrition?.meals || {})[P.date] || {}, favIds = C.nutrition.favorites.map((f) => f.id).filter(Boolean);
  const looked = (D.recipes?.dishes || []), lookups = (D.recipes?.lookups || []).slice().reverse();
  const tabs = [...CUISINES, "Favorites", ...(looked.length ? ["Looked up"] : [])], tab = F.pickTab || "Indian";
  let list = allDishes(D).filter((d) => (tab === "Favorites" ? favIds.includes(d.id) : tab === "Looked up" ? d.source === "lookup" : d.cuisine === tab && (d.source === "starter" || d.confirmed)));
  if (!F.pickAll && tab !== "Looked up" && tab !== "Favorites") list = list.filter((d) => (d.meals || []).includes(P.slot));
  if (q) list = allDishes(D).filter((d) => d.name.toLowerCase().includes(q));
  const sel = F.pickSel ? dishById(D, F.pickSel) : null;
  const editing = sel && F.editDish === sel.id, draft = editing ? (F.editDraft = F.editDraft || (sel.ingredients || []).map((g) => ({ ...g }))) : null;
  const opt = (list, v, lab = (x) => x || "count") => list.map((x) => `<option value="${esc(x)}"${x === (v || "") ? " selected" : ""}>${esc(lab(x))}</option>`).join("");
  const panel = editing ? `<div class="fm-dishpanel"><span class="fm-kicker">Editing ingredients · for 4</span><h3 class="fm-name">${esc(sel.name)}</h3>
      <ul class="fm-ingedit">${draft.map((g, i) => `<li data-row="${i}"><input data-f="item" value="${esc(g.item)}" placeholder="Ingredient"><input data-f="qty" inputmode="decimal" value="${esc(g.qty ?? "")}" placeholder="Qty">
        <select data-f="unit">${opt(UNITS, g.unit)}</select><select data-f="aisle">${opt(AISLES, g.aisle, (x) => x)}</select><button type="button" class="fm-link" data-act="ingdel" data-i="${i}" aria-label="Remove">Remove</button></li>`).join("")}</ul>
      <button type="button" class="fm-btn sm" data-act="ingadd">+ Add an ingredient</button>
      <div class="btnrow"><button class="fm-btn pri" data-act="saveings">Save</button><button class="fm-btn" data-act="canceledit">Cancel</button>${sel.edited ? `<button class="fm-link" data-act="resetings">Back to the original</button>` : ""}</div></div>`
    : sel ? `<div class="fm-dishpanel"><span class="fm-kicker">${esc(sel.cuisine || "")}${sel.source === "lookup" ? " · looked up on the web" : ""}</span><h3 class="fm-name">${esc(sel.name)}</h3>
      <ul class="fm-ings">${(sel.ingredients || []).map((g) => `<li><span>${esc(g.item)}</span><span class="sub">${esc(fmtAmount(g.qty, g.unit))}</span></li>`).join("")}</ul>
      ${sel.url ? `<p class="sub">Source: <a href="${esc(sel.url)}" target="_blank" rel="noopener">${esc(sel.url.replace(/^https?:\/\/(www\.)?/, "").split("/")[0])}</a></p>` : ""}
      <button class="fm-btn pri" data-act="adddish" data-id="${esc(sel.id)}">${cur[P.slot] ? `Replace ${esc(cur[P.slot])} with this` : `Add to ${label.toLowerCase()}, ${dayName(P.date)}`}</button>
      <p class="sub">Its ingredients go on the week's grocery list.</p>
      <div class="btnrow"><button class="fm-btn sm" data-act="editdish" data-id="${esc(sel.id)}">Edit ingredients</button><button class="fm-btn sm" data-act="copyings" data-id="${esc(sel.id)}">Copy ingredients</button>${sel.edited ? `<span class="sub">You've edited this one.</span>` : ""}</div></div>`
    : `<div class="fm-dishpanel empty"><p class="sub">Tap a dish to see its ingredients here.</p></div>`;
  const pend = lookups.filter((l) => l.status === "pending"), done = lookups.filter((l) => l.status !== "pending").slice(0, 3);
  return `<div class="fm-focusscreen wide"><button class="fm-back" data-act="pickback">‹ Back to the week</button>
    <h2 class="fm-ftitle">${label} · ${dayName(P.date)}</h2>${cur[P.slot] ? `<p class="fm-fsub">Now: ${esc(cur[P.slot])}</p>` : ""}
    <div class="fm-monthpick">${tabs.map((t) => `<button type="button" data-act="picktab" data-t="${t}" aria-pressed="${!q && tab === t}">${t}</button>`).join("")}</div>
    <input type="search" data-dishsearch value="${esc(F.pickQ || "")}" placeholder="Search every dish">
    <div class="fm-dpick"><div class="fm-dishes">
      ${list.length ? `<ul class="fm-dishlist">${list.map((d) => `<li><button type="button" data-act="pickdish" data-id="${esc(d.id)}" aria-pressed="${F.pickSel === d.id}"><b>${esc(d.name)}</b><span class="sub">${esc(d.cuisine || "")} · ${(d.meals || []).join(", ")}</span></button></li>`).join("")}</ul>`
        : `<p class="sub">${tab === "Favorites" && !q ? "Dinners you mark “make again” in the review show up here." : "No dishes here."}</p>`}
      ${!q && tab !== "Looked up" && tab !== "Favorites" ? `<button class="fm-link" data-act="pickall">${F.pickAll ? `Only ${label.toLowerCase()} dishes` : `Show all ${tab} dishes`}</button>` : ""}
      <div class="fm-quick">${QUICK.map((x) => `<button type="button" class="fm-vchip" data-act="quickmeal" data-v="${x}">${x}</button>`).join("")}</div>
      <div class="fm-lookup"><b>Not on the list?</b><p class="sub">Type the dish; Claude looks up its ingredients on the web (takes a few minutes). You'll see them before anything is added.</p>
        <div class="fam-form"><input name="lookupname" placeholder="e.g. Malai kofta"><button class="fm-btn sm pri" data-act="lookupdish">Look up ingredients</button></div>
        ${pend.length ? `<ul class="fm-pend">${pend.map((l) => `<li><span>Looking up <b>${esc(l.name)}</b>…</span><span class="sub">started ${fmtD(l.requestedAt)}</span></li>`).join("")}</ul><button class="fm-btn sm" data-act="checklookups">Check now</button>` : ""}
        ${done.length ? `<ul class="fm-pend">${done.map((l) => `<li>${l.status === "ready" && l.dishId ? `<button class="fm-link" data-act="pickdish" data-id="${esc(l.dishId)}">${esc(l.name)}: ingredients ready</button>` : `<span>${esc(l.name)}: ${esc(l.note || "couldn't find a recipe")}</span>`}</li>`).join("")}</ul>` : ""}</div>
    </div>${panel}</div></div>`;
}

function nutrition(D, C) {
  const F = ctx.S.fam, N = C.nutrition, tab = F.nutTab || "plan";
  const range = (st) => `${fmtD(st)} – ${fmtD(addDays(st, 6))}`;
  const head = `<div class="fm-tile s4 fm-nuthead"><div class="fm-rowsplit"><h3 class="fm-name">Family nutrition</h3>
      <span class="fm-monthpick" role="group"><button type="button" data-act="nuttab" data-t="plan" aria-pressed="${tab === "plan"}">Plan the week</button><button type="button" data-act="nuttab" data-t="review" aria-pressed="${tab === "review"}">Review last week</button></span></div>
    <p class="sub">${tab === "plan" ? `Meals for ${range(N.plan.start)}, from Growing Together to the next one.` : `How ${range(N.review.start)} went.`}</p></div>`;
  if (F.nutPick) return dishPicker(D, C, F);
  if (tab === "plan") {
    const slotBtn = (d, slot, label) => { const name = d[slot], ds = d[`${slot}Id`] ? dishById(D, d[`${slot}Id`]) : null;
      return `<div class="fm-slot"><span class="sl">${label}</span><button type="button" class="fm-slotbtn${name ? " set" : ""}" data-act="nutpick" data-date="${d.date}" data-slot="${slot}">${name ? esc(name) : "+ Choose"}${name && !ds && !QUICK.includes(name) ? `<i class="nolist">no ingredients</i>` : ""}</button>${name ? `<button type="button" class="fm-link" data-act="nutclear" data-date="${d.date}" data-slot="${slot}" aria-label="Clear">Clear</button>` : ""}</div>`; };
    const G = (D.nutrition?.grocery || {})[N.plan.start] || {}, have = G.have || [], extra = G.extra || [], list = groceryList(D, N.plan.days);
    const count = list.reduce((t, a) => t + a.items.length, 0) + extra.length, left = list.reduce((t, a) => t + a.items.filter((i) => !have.includes(i.key)).length, 0) + extra.filter((x) => !have.includes(`x:${x.id}`)).length;
    return `<div class="fm-bento">${head}
      <div class="fm-tile s2 fm-nutplan"><span class="fm-kicker">The week's meals</span><ul class="fm-meals">${N.plan.days.map((d) => `<li><span class="dn">${dayName(d.date)}</span><div class="fm-slots">${SLOTS.map(([k, l]) => slotBtn(d, k, l)).join("")}</div></li>`).join("")}</ul></div>
      <div class="fm-tile s2 fm-grocery" id="grocery"><div class="fm-rowsplit"><span class="fm-kicker">Grocery shopping list</span><span class="sub">${count ? `${left} to buy · ${count - left} have` : ""}</span></div>
        ${count ? list.map((a) => `<h5>${esc(a.aisle)}</h5><ul class="fm-glist">${a.items.map((it) => `<li class="${have.includes(it.key) ? "have" : ""}"><button type="button" class="fm-tick" data-act="grochave" data-k="${esc(it.key)}" aria-pressed="${have.includes(it.key)}" aria-label="Have it"></button><span><b>${esc(it.item)}</b>${it.amounts ? ` · ${esc(it.amounts)}` : ""}<span class="for">${esc(it.for.join(", "))}</span></span></li>`).join("")}</ul>`).join("")
          + (extra.length ? `<h5>Also</h5><ul class="fm-glist">${extra.map((x) => `<li class="${have.includes(`x:${x.id}`) ? "have" : ""}"><button type="button" class="fm-tick" data-act="grochave" data-k="x:${x.id}" aria-pressed="${have.includes(`x:${x.id}`)}" aria-label="Have it"></button><span><b>${esc(x.item)}</b></span><button class="fm-link" data-act="grocdel" data-id="${x.id}">Remove</button></li>`).join("")}</ul>` : "")
          : `<p class="sub">Choose dishes for the week and their ingredients collect here, by aisle. Tick what you already have.</p>`}
        <div class="fam-form"><input name="grocitem" placeholder="Add something else, e.g. coffee"><button class="fm-btn sm" data-act="grocadd">Add</button></div>
        ${count ? `<div class="btnrow"><button class="fm-btn sm pri" data-act="groccopy">Copy the list</button>${typeof navigator !== "undefined" && navigator.share ? `<button class="fm-btn sm" data-act="grocshare">Share</button>` : ""}<span class="sub">Paste it into your shopping list or app.</span></div>` : ""}</div></div>`;
  }
  const R = N.review, watch = (C.money?.watch || []).find((w) => /restaurant/i.test(w.category));
  const seg = (d, key, opts) => `<span class="fm-choice small" role="group">${opts.map(([v, l]) => `<button type="button" data-act="nutset" data-date="${d.date}" data-k="${key}" data-v="${v}" aria-pressed="${d[key] === v}">${l}</button>`).join("")}</span>`;
  return `<div class="fm-bento">${head}
    <div class="fm-tile s4"><div class="fm-big3">
      <div class="tri"><b>${R.cooked}</b><span>cooked at home${R.planned ? ` · ${R.planned} planned` : ""}</span></div>
      <div class="tri"><b>${R.out}</b><span>ate out${watch ? ` · Restaurants & Bars ${usd(watch.spent)} this month` : ""}</span></div>
      <div class="tri"><b>${R.other}</b><span>something else${R.open ? ` · ${R.open} not marked yet` : ""}</span></div></div></div>
    <div class="fm-tile s4"><ul class="fm-meals review">${R.days.map((d) => `<li class="${d.date > C.today ? "later" : ""}"><span class="dn">${dayName(d.date)}</span>
        <span class="planned">${d.dinner ? esc(d.dinner) : `<span class="sub">Nothing planned</span>`}</span>
        ${d.date > C.today ? `<span class="sub">Still to come</span>` : `${seg(d, "status", [["cooked", "Cooked"], ["out", "Ate out"], ["other", "Something else"]])}
        ${d.status === "cooked" && d.dinner ? `<span class="fm-again"><span class="sub">Make again?</span>${seg(d, "again", [["yes", "Yes"], ["maybe", "Maybe"], ["no", "No"]])}</span>` : ""}
        <input data-nutnote="${d.date}" value="${esc(d.note || "")}" placeholder="A note, e.g. kids loved it, too spicy">`}</li>`).join("")}</ul></div></div>`;
}

/* ── Health ──────────────────────────────────────────────── */

function health(D, C) {
  const wk = C.week;
  const scale = (name, val) => `<span class="fm-seg" data-field="${name}">${[1, 2, 3, 4, 5].map((v) => `<button type="button" data-val="${v}" aria-pressed="${val === v}">${v}</button>`).join("")}</span>`;
  const card = (h) => {
    const e = (D.health?.entries || []).find((x) => x.weekStart === wk && x.person === h.id) || {};
    const vs = (k, unit = "") => (h.prev[k] != null ? `<span class="sub">usual ${h.prev[k]}${unit}</span>` : "");
    return `<div class="fm-tile s2 fam-health" data-person="${h.id}"><h3>${esc(h.name)} · week of ${fmtD(wk)}</h3>
      <div class="fam-grid"><label class="fm-fld"><span>Sleep, hours a night</span><input type="number" step="0.5" min="0" max="12" name="sleepHours" value="${e.sleepHours ?? ""}">${vs("sleepHours", "h")}</label>
      <label class="fm-fld"><span>Exercise days</span><input type="number" min="0" max="7" name="exerciseDays" value="${e.exerciseDays ?? ""}">${vs("exerciseDays")}</label>
      <label class="fm-fld"><span>Weight (optional)</span><input type="number" step="0.1" name="weight" value="${e.weight ?? ""}"></label></div>
      <div class="fm-fld"><span>Eating well, 1–5</span>${scale("eating", e.eating)}${vs("eating")}</div>
      <div class="fm-fld"><span>Energy, 1–5</span>${scale("energy", e.energy)}${vs("energy")}</div>
      <label class="fm-fld"><span>Note</span><input name="note" value="${esc(e.note || "")}" placeholder="Anything worth remembering"></label>
      <div class="fm-btnrow"><button class="fm-btn pri" data-act="savehealth" data-person="${h.id}">${e.weekStart ? "Update" : "Save"} this week</button></div>
      ${h.weeks.length > 1 ? `<div class="fam-scroll"><table><thead><tr><th>Week</th><th>Sleep</th><th>Exercise</th><th>Eating</th><th>Energy</th></tr></thead><tbody>${h.weeks.slice().reverse().map((x) => `<tr><td>${fmtD(x.weekStart)}</td><td>${x.sleepHours ?? "–"}</td><td>${x.exerciseDays ?? "–"}</td><td>${x.eating ?? "–"}</td><td>${x.energy ?? "–"}</td></tr>`).join("")}</tbody></table></div>` : ""}</div>`;
  };
  return `<div class="fm-bento">${C.health.map(card).join("")}</div>`;
}

/* ── Kids: who we hope they become, what we noticed this week, and the talk about it ── */

// What works at each age (CDC, Gottman, Ross Greene, the research on teens and autonomy).
const KID_TIPS = {
  young: [
    ["Name it, praise it", "Right away, and say exactly what you saw: “You waited for your turn. That was patient.” It teaches more than “good job.”"],
    ["Big feelings first", "Get down to eye level. Name the feeling (“You're frustrated the tower fell”), then the limit (“Throwing isn't okay”), then what to do instead (“You can ask for help”)."],
    ["Teach, then practise", "When everyone's calm, show what to do instead and practise it as a game. One behavior at a time; a sticker chart helps at this age."],
  ],
  teen: [
    ["Ask first", "“I've noticed ___. What's up?” Listen more than you talk, and say back what you heard before you answer."],
    ["Your concern, and why", "One or two sentences: health, safety, fairness or learning. Give the reason; “because I said so” teaches nothing."],
    ["Solve it together", "“How can we fix this so it works for both of us?” Let them suggest first. Agree, try it for a week, check back."],
    ["Private, specific, no comparing", "Correct in private, never in front of friends or next to a sibling. Praise effort and character, not only results."],
  ],
};
const stageOf = (k) => (k.stage === "teen" ? "teen" : "young");
const RESULTS = { helped: "It helped", keep: "Keep going", change: "Change it" };

// The week a kid's notes count toward: since the last Growing Together, up to today.
function kidWeek(D, C, k) {
  const M = meetDates(D, C.today), obs = (k.observations || []).filter((o) => o.date > M.last && o.date <= C.today);
  return { M, obs, glows: obs.filter((o) => o.type === "encourage"), grows: obs.filter((o) => o.type === "correct") };
}
const talksOf = (D, id) => D.kids?.[id]?.talks || {};
// The plan from the latest talk on or before `upTo` (or strictly before it).
function planOf(D, id, upTo, strict) {
  const T = talksOf(D, id), w = Object.keys(T).filter((x) => (strict ? x < upTo : x <= upTo) && (T[x].workOn?.plan || T[x].workOn?.opener)).sort().at(-1);
  return w ? { week: w, ...T[w] } : null;
}
const hopesOf = (D, id) => D.kids?.[id]?.hopes || [];
// Values to choose from: the family compass first, then heart, mind and will.
function valueGroups(D) {
  const comp = (D.rel?.compass?.values || []).map((v) => v.name);
  return [...(comp.length ? [["From our compass", comp]] : []), ...Object.entries(STRENGTHS).map(([g, list]) => [`Strengths of ${g.toLowerCase()}`, list.filter((x) => !comp.includes(x))])];
}

function kidsNudge(D, C) {
  return C.kids.filter((k) => !k.unnamed).map((k) => { const w = kidWeek(D, C, k);
    if (w.grows.length <= w.glows.length) return "";
    return `<button class="fm-nudge warm" data-act="kidfocus" data-f="notice" data-kid="${k.id}" data-type="encourage"><b>${esc(k.name)}: ${w.grows.length} grow${w.grows.length === 1 ? "" : "s"}, ${w.glows.length} glow${w.glows.length === 1 ? "" : "s"} since ${fmtD(w.M.last)}.</b> Look for something ${esc(k.name)} does right, and say it out loud. <span aria-hidden="true">›</span></button>`; }).join("");
}

const obsLine = (o, C, mine) => `<li class="${o.type === "encourage" ? "glow" : "grow"}"><div class="meta"><span class="tg">${GLOW[o.type]}${o.trait ? ` · ${esc(o.trait)}` : ""}</span><span>${fmtD(o.date, { weekday: "short" })} · ${esc(C.name(o.by))}</span>${mine ? `<button class="fm-link" data-act="delobs" data-id="${o.id}">Remove</button>` : ""}</div>${o.note ? `<p>${esc(o.note)}</p>` : ""}</li>`;

function kidTile(D, C, k) {
  const F = ctx.S.fam, w = kidWeek(D, C, k), hopes = hopesOf(D, k.id), plan = planOf(D, k.id, C.today), n = C.navya;
  const navya = k.dashboard === "navya" ? `<p class="fm-kidnavya">${n ? `GPA <b>${n.gpa?.toFixed?.(2) ?? "–"}</b> · social <b>${n.social != null ? `${Math.floor(n.social / 60)}h ${String(n.social % 60).padStart(2, "0")}m` : "–"}</b>/day · calls <b>${n.calls ?? "–"}%</b> · ` : ""}<button class="fm-link" data-act="opennavya">Navya's dashboard →</button></p>` : "";
  return `<div class="fm-tile s2 fam-kid fm-kidcard" data-kid="${k.id}">
    <div class="fm-rowsplit"><h3 class="fm-name">${esc(k.name)}</h3><button class="fm-link" data-act="kidfocus" data-f="hopes" data-kid="${k.id}">${hopes.length ? "Change values" : "Choose values"}</button></div>
    ${hopes.length ? `<div class="fm-vchips">${hopes.map((h) => `<span class="fm-vchip on">${esc(h)}</span>`).join("")}</div>` : `<p class="sub">Choose up to 3 values you hope ${esc(k.name)} grows into.</p>`}
    <p class="fm-kidweek"><b class="g">${w.glows.length} glow${w.glows.length === 1 ? "" : "s"}</b> · <b class="r">${w.grows.length} grow${w.grows.length === 1 ? "" : "s"}</b> <span class="sub">this week</span></p>
    ${plan ? `<div class="fm-working"><span class="fm-kicker">Working on${plan.workOn.trait ? ` · ${esc(plan.workOn.trait)}` : ""}</span>${plan.workOn.plan ? `<p>${esc(plan.workOn.plan)}</p>` : ""}
      ${plan.workOn.opener ? `<p class="fm-openline"><span class="sub">We'll open with</span> ${esc(plan.workOn.opener)}</p>` : ""}
      ${plan.workOn.script?.length ? `<details class="fm-more"><summary>How we'll say it · ${plan.workOn.script.length} steps</summary><ol class="fm-script ro">${plan.workOn.script.map((x) => `<li><span class="h">${esc(x.step)}</span><span>${esc(x.say)}</span></li>`).join("")}</ol></details>` : ""}</div>` : ""}
    ${w.obs.length ? `<details class="fm-more"><summary>This week's notes (${w.obs.length})</summary><ul class="fm-obs">${w.obs.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map((o) => obsLine(o, C, o.by === F.me)).join("")}</ul></details>` : ""}
    ${navya}
  </div>`;
}

function kids(D, C) {
  const named = C.kids.filter((k) => !k.unnamed);
  return `<div class="fm-bento">${kidsNudge(D, C)}
    <p class="fm-intro">Log a <b>glow</b> (a value lived) or a <b>grow</b> (something to work on) from <button class="fm-link" data-tab="week">This week</button> → Notice the kids. You talk about them together in Sunday's ${TALK}. Kids' appointments go on Home, tagged with their name.</p>
    ${named.map((k) => kidTile(D, C, k)).join("")}
    ${C.kids.filter((k) => k.unnamed).map((k) => `<div class="fm-tile s2 fam-kid" data-kid="${k.id}"><h3>Your other child</h3><div class="fam-form"><input name="kidname" placeholder="Their name" class="short"><button class="fm-btn sm pri" data-act="namekid">Save name</button></div></div>`).join("")}
  </div>`;
}

// One job per screen: note what you saw · choose their values · the weekly talk.
function kidFocus(D, C) {
  const F = ctx.S.fam, f = F.kidFocus, named = C.kids.filter((k) => !k.unnamed), M = meetDates(D, C.today);
  const head = (t, sub) => `<button class="fm-back" data-act="kidback">‹ Back</button><h2 class="fm-ftitle">${t}</h2>${sub ? `<p class="fm-fsub">${sub}</p>` : ""}`;
  const bar = (left, btn) => `<div class="fm-fbar"><span>${left}</span>${btn}</div>`;
  const chips = (list, sel, act, extra = "") => `<div class="fm-vchips big">${list.map((v) => `<button type="button" class="fm-vchip" data-act="${act}" data-v="${esc(v)}" ${extra} aria-pressed="${sel.includes(v)}">${esc(v)}</button>`).join("")}</div>`;
  let body = "";
  if (f === "notice") {
    const n = F.kn, k = named.find((x) => x.id === n.kid) || named[0], st = stageOf(k), hopes = hopesOf(D, k.id), glow = n.type === "encourage";
    const tip = glow ? (st === "teen" ? `Tell ${esc(k.name)} too, specifically and maybe privately: “I saw how you…”` : `Tell ${esc(k.name)} right away, by name: “You shared without being asked. That was kind.”`)
      : (st === "teen" ? `If it can wait, let it. Bring it to ${TALK} and plan the conversation: ask first, then your concern, then solve it together.` : "In the moment: name the feeling, then the limit, then what to do instead. Then note it here.");
    body = head("I noticed…", `Takes 20 seconds. You'll both see it at ${TALK}.`)
      + `<div class="fm-choice" role="group">${named.map((x) => `<button type="button" data-act="knset" data-k="kid" data-v="${x.id}" aria-pressed="${x.id === k.id}">${esc(x.name)}</button>`).join("")}</div>
      <div class="fm-choice gg" role="group"><button type="button" class="g" data-act="knset" data-k="type" data-v="encourage" aria-pressed="${glow}">Glow · did well</button><button type="button" class="r" data-act="knset" data-k="type" data-v="correct" aria-pressed="${!glow}">Grow · to work on</button></div>
      <span class="fm-kicker">Which value?</span>
      ${hopes.length ? `<div><span class="sub">What you're focusing on with ${esc(k.name)}</span>${chips(hopes, [n.trait], "knset", 'data-k="trait"')}</div>` : ""}
      <details class="fm-more"${hopes.length ? "" : " open"}><summary>${hopes.length ? "Something else" : "Choose one"}</summary>${valueGroups(D).map(([g, list]) => `<div class="fm-vgroup"><span class="sub">${g}</span>${chips(list.filter((x) => !hopes.includes(x)), [n.trait], "knset", 'data-k="trait"')}</div>`).join("")}</details>
      <textarea name="note" rows="3" placeholder="${glow ? "What did you see? e.g. Helped clear the table without being asked." : "What happened? e.g. Grabbed the iPad and yelled when it was time to stop."}">${esc(n.note || "")}</textarea>
      <p class="fm-hint">${tip}</p>`
      + bar("", `<button class="fm-btn pri" data-act="savenotice">Save</button>`);
  } else if (f === "hopes") {
    const k = named.find((x) => x.id === F.kidId) || named[0], d = (F.hopeDraft = F.hopeDraft || hopesOf(D, k.id).slice());
    body = head(`Who we hope ${esc(k.name)} becomes`, `Choose up to 3 values to focus on with ${esc(k.name)} this season. Do it together; change them when ${esc(k.name)} grows into them.`)
      + valueGroups(D).map(([g, list]) => `<div class="fm-vgroup"><span class="fm-kicker">${g}</span>${chips(list, d, "hopepick")}</div>`).join("")
      + `<p class="fm-hint">Heart, mind and will are Character Lab's three kinds of strengths: how we treat others, how we think, and how we get things done.</p>`
      + bar(`<b>${d.length}</b> of 3 chosen`, `<button class="fm-btn pri" data-act="savehopes"${d.length ? "" : " disabled"}>Save</button>`);
  } else if (f === "talk") {
    F.ktDraft = F.ktDraft || ktInit(D, C, M);
    body = head("Talk about the kids", `${M.isToday ? "Today" : `${M.day}, ${fmtD(M.next)}`} · about 10 minutes. Wins first, then one thing each to work on. Just the two of you for now.`)
      + kidTalkSections(D, C)
      + bar("No shaming, no comparing.", `<button class="fm-btn pri" data-act="savekidtalk">Save</button>`);
  }
  return `<div class="fm-focusscreen">${body}</div>`;
}

// Each child's part of the kids talk: last week's plan, the wins, one thing to work on.
function kidTalkSections(D, C, only) {
  const F = ctx.S.fam, named = C.kids.filter((k) => !k.unnamed), M = meetDates(D, C.today);
  const dr = (F.ktDraft = F.ktDraft || ktInit(D, C, M));
  return named.filter((k) => !only || k.id === only).map((k) => {
        const w = kidWeek(D, C, k), st = stageOf(k), prev = planOf(D, k.id, M.next, true), d = dr[k.id], hopes = hopesOf(D, k.id);
        const opts = [...new Set([...hopes, ...valueGroups(D).flatMap(([, l]) => l)])];
        return `<section class="fm-kidtalk" data-kid="${k.id}"><div class="fm-rowsplit"><h3 class="fm-name">${esc(k.name)}</h3><span class="sub">${w.glows.length} glow${w.glows.length === 1 ? "" : "s"} · ${w.grows.length} grow${w.grows.length === 1 ? "" : "s"}</span></div>
          ${prev ? `<div class="fm-working"><span class="fm-kicker">Last time · ${esc(prev.workOn.trait || "working on")}</span><p>${esc(prev.workOn.plan)}</p><span class="sub">How did it go?</span>
            <div class="fm-choice small" role="group">${Object.entries(RESULTS).map(([r, l]) => `<button type="button" data-act="ktresult" data-kid="${k.id}" data-w="${prev.week}" data-r="${r}" aria-pressed="${prev.result === r}">${l}</button>`).join("")}</div></div>` : ""}
          <span class="fm-kicker">1 · Wins to call out</span>
          ${w.glows.length ? `<ul class="fm-obs">${w.glows.map((o) => obsLine(o, C, false)).join("")}</ul>` : `<p class="sub">No glows logged this week. What did ${esc(k.name)} do well? Start there.</p>`}
          <label class="fm-fld"><b>How we'll say it to ${esc(k.name)}</b><input data-kt="callOut" value="${esc(d.callOut)}" placeholder="${st === "teen" ? "e.g. On the drive to practice: “I noticed how you helped your teammate.”" : "e.g. At bedtime: “You were so patient waiting for your turn today.”"}"></label>
          <span class="fm-kicker">2 · One thing to work on</span>
          ${w.grows.length ? `<ul class="fm-obs">${w.grows.map((o) => obsLine(o, C, false)).join("")}</ul>` : `<p class="sub">Nothing to work on logged. It's fine to skip this one.</p>`}
          <label class="fm-fld"><b>Which value</b><select data-kt="trait"><option value="">Choose…</option>${opts.map((v) => `<option${v === d.trait ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
          <label class="fm-fld"><b>Our plan</b><textarea data-kt="plan" rows="3" placeholder="${st === "teen" ? `e.g. ${esc(C.name("lokesh"))} talks with ${esc(k.name)} on Tuesday: ask what's going on first, share our concern about sleep, then agree a plan together.` : `e.g. Practise “my turn, your turn” with a timer after dinner; a sticker each time ${esc(k.name)} waits.`}">${esc(d.plan)}</textarea></label>
          <details class="fm-more fm-tips"><summary>${st === "teen" ? "How to have the talk" : "What works at this age"}</summary><dl>${KID_TIPS[st].map(([h, t]) => `<dt>${h}</dt><dd>${t}</dd>`).join("")}</dl></details>
        </section>`; }).join("");
}

// Saves what was written in the kids talk (Sunday's walk-through, or the talk screen): how we'll
// call out the wins, and the one thing to work on with its value, opening line, script and plan.
function saveKidTalk(dr, M) {
  return save("kids", (k) => { for (const [who, d] of Object.entries(dr)) { const kd = (k[who] = k[who] || { appointments: [], goals: [], observations: [] }), T = { ...(kd.talks || {}) };
        const tr = (x) => String(x || "").trim(), entry = { ...(T[M.next] || {}) }, callOut = tr(d.callOut), trait = tr(d.trait), plan = tr(d.plan), opener = tr(d.opener);
        const script = (d.script || []).map((x) => ({ step: tr(x.step), say: tr(x.say) })).filter((x) => x.step && x.say);
        if (callOut) entry.callOut = callOut; else delete entry.callOut;
        if (trait || plan || opener) entry.workOn = { ...(trait ? { trait } : {}), ...(plan ? { plan } : {}), ...(opener ? { opener } : {}), ...(script.length ? { script } : {}) }; else delete entry.workOn;
        if (Object.keys(entry).length) T[M.next] = entry; else delete T[M.next]; kd.talks = T; } return k; }, `kids talk ${M.next}`);
}
// The talk's boxes, read back into the draft (before a redraw, a save or a step change).
function readKidTalk() {
  const F = ctx.S.fam; if (!F.ktDraft) return;
  document.querySelectorAll(".fm-kidtalk[data-kid]").forEach((sec) => { const d = F.ktDraft[sec.dataset.kid]; if (!d) return;
    sec.querySelectorAll("[data-kt]").forEach((el) => { d[el.dataset.kt] = el.value; });
    sec.querySelectorAll("[data-kts]").forEach((el) => { const x = d.script?.[+el.dataset.kts]; if (x) x.say = el.value; }); });
}

/* ── Growth: ideas from Lokesh's reading, podcasts and thinking, to talk about together ── */

/* ── Growth: ideas to talk about, experiments that come of them, what each of us is working on, our year ── */

const CHECK_IN = [["7", "1 week"], ["14", "2 weeks"], ["30", "1 month"]];
const EXP_RESULTS = { keep: "Keep it", change: "Change it", drop: "Drop it" };
const GOAL_FEEL = { better: "Better", same: "About the same", harder: "Harder" };
const compassNames = (D) => (D.rel?.compass?.values || []).map((v) => v.name);
const growthItems = (D) => D.growth?.items || [];
const growthGoals = (D) => D.growth?.goals || [];
const thisMonth = (C) => C.today.slice(0, 7);
// Experiments waiting for a verdict at this Growing Together.
const expsDue = (D, M) => growthItems(D).filter((g) => g.experiment && !g.experiment.result && g.experiment.until <= M.next);
const expsActive = (D) => growthItems(D).filter((g) => g.experiment && !g.experiment.result);
// Claude's suggested questions stay with whoever shared the idea until they keep them.
const questionsShown = (g, me) => g.questions?.length && (g.questionsBy !== "claude" || g.questionsOk || g.from === me);
const valueChips = (vals, sel, act) => `<div class="fm-vchips">${vals.map((v) => `<button type="button" class="fm-vchip" data-act="${act}" data-v="${esc(v)}" aria-pressed="${sel.includes(v)}">${esc(v)}</button>`).join("")}</div>`;

// Your turn: reflect on each idea waiting; once a month, check in on your goal.
function growthTurnItems(D, C, me) {
  const out = growthItems(D).filter((g) => g.status === "open").map((g) => { const mine = (g.reflections || []).some((r) => r.by === me);
    return { f: "reflect", grow: true, id: g.id, t: g.from === me ? "Reflect on your idea" : `Reflect on ${C.name(g.from)}'s idea`, sub: mine ? "Done · you'll talk about it together" : g.title, done: mine }; });
  for (const goal of growthGoals(D).filter((x) => x.person === me && x.status === "active")) {
    const did = (goal.checkins || []).some((c) => c.month === thisMonth(C));
    if (!did && +C.today.slice(8, 10) < 21) continue; // asks in the last part of the month
    out.push({ f: "checkin", grow: true, id: goal.id, t: "Check in on your goal", sub: did ? `Done for ${fmtD(C.today, { month: "long" })}` : goal.text, done: did });
  }
  return out;
}

function ideaCard(D, C, g) {
  const F = ctx.S.fam, me = F.me, mine = (g.reflections || []).find((r) => r.by === me), others = (g.reflections || []).filter((r) => r.by !== me);
  if (F.growthEdit === g.id) return `<div class="fm-tile s4 fm-idea">${shareForm(g)}</div>`;
  const claudeQ = g.questionsBy === "claude" && !g.questionsOk;
  return `<div class="fm-tile s4 fm-idea" data-id="${g.id}">
    <div class="fm-rowsplit"><span class="fm-kicker">${esc(KINDS[g.source?.kind] || "Idea")}${g.source?.name ? ` · ${esc(g.source.name)}` : ""}${g.source?.author ? ` · ${esc(g.source.author)}` : ""}</span><span class="sub">${esc(C.name(g.from))} · ${fmtD(g.date)}</span></div>
    <h2 class="fm-idea-title">${esc(g.title)}</h2>
    ${g.values?.length ? `<div class="fm-vchips">${g.values.map((v) => `<span class="fm-vchip on">${esc(v)}</span>`).join("")}</div>` : ""}
    <p class="fm-idea-text">${esc(g.idea)}</p>
    ${g.why ? `<p class="fm-why"><b>Why I'm sharing it:</b> ${esc(g.why)}</p>` : ""}
    ${g.questionsPending ? `<p class="sub fm-claudeq">Claude is suggesting a few questions to reflect on… <button class="fm-link" data-act="reload">Check now</button></p>` : ""}
    ${questionsShown(g, me) ? `<div class="fm-sec"><span class="fm-kicker">To reflect on${g.questionsBy === "claude" ? " · suggested by Claude" : ""}</span><div class="fm-bubbles">${g.questions.map((q) => `<p class="fm-q">${esc(q)}</p>`).join("")}</div>
      ${claudeQ && g.from === me ? `<div class="fm-btnrow"><button class="fm-btn sm pri" data-act="qok" data-id="${g.id}">Keep these</button><button class="fm-btn sm" data-act="editgrowth" data-id="${g.id}">Edit</button><span class="sub">${esc(C.name(me === "lokesh" ? "archana" : "lokesh"))} sees them once you keep them.</span></div>` : ""}</div>` : ""}
    ${g.status === "discussed" ? `<div class="fm-focus"><span class="fm-kicker">What we'll take from it · ${fmtD(g.discussedAt)}</span><b>${esc(g.takeaway || "We talked about it.")}</b>${g.experiment ? `<p class="sub">Experiment: ${esc(g.experiment.what)}${g.experiment.result ? ` · ${EXP_RESULTS[g.experiment.result]}` : ` · check in ${fmtD(g.experiment.until)}`}</p>` : ""}</div>` : ""}
    <div class="fm-sec"><span class="fm-kicker">Reflections</span>
      ${mine ? `<div class="fm-reflect mine"><span class="sub">You · ${fmtD(mine.date)}${g.status === "open" ? ` · <button class="fm-link" data-act="growfocus" data-f="reflect" data-id="${g.id}">Edit</button>` : ""}</span><p>${esc(mine.text)}</p></div>` : ""}
      ${others.map((r) => (mine || g.status !== "open" ? `<div class="fm-reflect"><span class="sub">${esc(C.name(r.by))} · ${fmtD(r.date)}</span><p>${esc(r.text)}</p></div>` : `<p class="fm-locked">${esc(C.name(r.by))} has written a reflection. Write yours to read it.</p>`)).join("")}
      ${!mine && g.status === "open" ? `<div class="btnrow"><button class="fm-btn sm pri" data-act="growfocus" data-f="reflect" data-id="${g.id}">Write my reflection</button></div>` : ""}</div>
    ${g.status === "open" ? `<div class="fm-btnrow"><button class="fm-btn" data-act="growfocus" data-f="talk" data-id="${g.id}">Talk about it</button>${g.from === me ? `<button class="fm-link" data-act="editgrowth" data-id="${g.id}">Edit</button><button class="fm-link" data-act="delgrowth" data-id="${g.id}">Delete</button>` : ""}</div>` : ""}
  </div>`;
}

function goalsTile(D, C) {
  const me = ctx.S.fam.me;
  const col = (p) => { const gs = growthGoals(D).filter((x) => x.person === p && x.status === "active");
    return `<div class="fm-goalcol"><span class="fm-kicker">${esc(C.name(p))}</span>
      ${gs.length ? gs.map((x) => { const ci = (x.checkins || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0], saw = (x.sightings || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
        return `<div class="fm-goal"><b>${esc(x.text)}</b>${x.value ? `<span class="fm-vchip on">${esc(x.value)}</span>` : ""}
          <span class="sub">Since ${fmtD(x.started, { month: "short", year: "numeric" })}${ci ? ` · ${fmtD(ci.date, { month: "long" })}: ${GOAL_FEEL[ci.feel] || ""}` : ""}</span>
          ${saw.length ? `<ul class="fm-saw">${saw.slice(0, 3).map((s) => `<li><span class="sub">${esc(C.name(s.by))} saw it · ${fmtD(s.date)}</span>${esc(s.text)}</li>`).join("")}</ul>` : ""}
          <div class="fm-btnrow">${p === me ? `<button class="fm-btn sm" data-act="growfocus" data-f="checkin" data-id="${x.id}">${(x.checkins || []).some((c) => c.month === thisMonth(C)) ? "Update this month" : `Check in for ${fmtD(C.today, { month: "long" })}`}</button><button class="fm-link" data-act="goalstatus2" data-id="${x.id}" data-s="done">Done with it</button><button class="fm-link" data-act="goalstatus2" data-id="${x.id}" data-s="dropped">Drop</button>`
            : `<button class="fm-btn sm pri" data-act="growfocus" data-f="saw" data-id="${x.id}">I saw it</button>`}</div></div>`; }).join("")
        : `<p class="sub">${p === me ? "Nothing yet. What's one thing you want to grow in?" : "Nothing yet."}</p>`}
      ${p === me && gs.length < 2 ? `<button class="fm-btn sm${gs.length ? "" : " pri"}" data-act="growfocus" data-f="goal">${gs.length ? "Add another" : "Choose one"}</button>` : ""}</div>`; };
  return `<div class="fm-tile s4 fm-goals"><div class="fm-rowsplit"><h3>What we're each working on</h3><span class="sub">One or two things each · check in once a month</span></div>
    <div class="fm-goalcols">${col("lokesh")}${col("archana")}</div>
    <p class="fm-hint">When you see the other doing it, tap “I saw it”. Being noticed is half of changing.</p></div>`;
}

function growth(D, C) {
  const F = ctx.S.fam, G = growthItems(D), M = meetDates(D, C.today), comp = compassNames(D);
  const open = G.filter((g) => g.status === "open").sort((a, b) => (a.date < b.date ? 1 : -1));
  const done = G.filter((g) => g.status === "discussed").sort((a, b) => ((a.discussedAt || a.date) < (b.discussedAt || b.date) ? 1 : -1));
  const active = expsActive(D), past = G.filter((g) => g.experiment?.result).sort((a, b) => (a.experiment.resultAt < b.experiment.resultAt ? 1 : -1));
  const fed = comp.map((v) => [v, G.filter((g) => g.status === "discussed" && (g.values || []).includes(v)).length, G.filter((g) => g.experiment?.result === "keep" && (g.values || []).includes(v)).length]);
  return `<div class="fm-bento">
    <div class="fm-tile s4"><div class="fm-rowsplit"><div><h3>Grow together</h3><p class="sub">One idea at a time from a book, a podcast or your own thinking. You each reflect, talk about it at ${TALK}, and try something small because of it.</p></div>
      <div class="fm-btnrow"><button class="fm-btn" data-act="growfocus" data-f="year">Our year</button></div></div>
      <p class="sub">Share a learning or idea, and reflect on one, from <button class="fm-link" data-tab="week">This week</button>.</p>
      ${F.growthEdit === "new" ? shareForm(null) : ""}</div>
    ${active.length || past.length ? `<div class="fm-tile s4 fm-exps"><div class="fm-rowsplit"><h3>Experiments we're trying</h3><span class="sub">${active.length} going · ${past.filter((g) => g.experiment.result === "keep").length} kept</span></div>
      ${active.length ? `<ul class="fam-list">${active.map((g) => { const isDue = g.experiment.until <= M.next;
        return `<li class="fm-exprow"><span><b>${esc(g.experiment.what)}</b><span class="sub"> · from “${esc(g.title)}” · ${isDue ? `check in at ${TALK}` : `check in ${fmtD(g.experiment.until)}`}</span></span>${isDue ? `<span class="fm-choice small">${Object.entries(EXP_RESULTS).map(([k, l]) => `<button type="button" data-act="exresult" data-id="${g.id}" data-r="${k}">${l}</button>`).join("")}</span>` : ""}</li>`; }).join("")}</ul>` : `<p class="sub">Nothing on the go.</p>`}
      ${past.length ? `<details class="fm-more"><summary>Tried before (${past.length})</summary><ul class="fam-list">${past.map((g) => `<li><span>${esc(g.experiment.what)}</span><span class="sub">${EXP_RESULTS[g.experiment.result]} · ${fmtD(g.experiment.resultAt)}</span></li>`).join("")}</ul></details>` : ""}</div>` : ""}
    ${open.length ? open.map((g) => ideaCard(D, C, g)).join("") : `<div class="fm-tile s4"><p class="sub">Nothing waiting to talk about.</p></div>`}
    ${goalsTile(D, C)}
    ${comp.length ? `<div class="fm-tile s4"><div class="fm-rowsplit"><h3>Our compass, fed</h3><span class="sub">Ideas talked about · experiments kept, by value</span></div>
      <div class="fm-fed">${fed.map(([v, n, k]) => `<div class="${n ? "" : "none"}"><b>${esc(v)}</b><span>${n} idea${n === 1 ? "" : "s"}${k ? ` · ${k} kept` : ""}</span></div>`).join("")}</div>
      ${fed.some(([, n]) => !n) ? `<p class="sub">Nothing yet for ${fed.filter(([, n]) => !n).map(([v]) => esc(v)).join(", ")}. Worth looking for one.</p>` : ""}</div>` : ""}
    ${done.length ? `<div class="fm-tile s4"><details class="fm-more"><summary>Talked about (${done.length})</summary>${done.map((g) => `<div class="fm-note past"><div class="fm-rowsplit"><b>${esc(g.title)}</b><span class="sub">${fmtD(g.discussedAt)}</span></div>${g.takeaway ? `<p>${esc(g.takeaway)}</p>` : ""}<button class="fm-link" data-act="opengrowth" data-id="${g.id}">${F.openGrowth === g.id ? "Close" : "Open"}</button></div>`).join("")}</details></div>` : ""}
    ${F.openGrowth ? (() => { const g = done.find((x) => x.id === F.openGrowth); return g ? ideaCard(D, C, g) : ""; })() : ""}
  </div>`;
}

// One job per screen: reflect · talk about an idea · choose a goal · check in · I saw it · our year.
function growthFocus(D, C) {
  const F = ctx.S.fam, f = F.growFocus, me = F.me, other = me === "lokesh" ? "archana" : "lokesh", comp = compassNames(D);
  const head = (t, sub) => `<button class="fm-back" data-act="growback">‹ Back</button><h2 class="fm-ftitle">${t}</h2>${sub ? `<p class="fm-fsub">${sub}</p>` : ""}`;
  const bar = (left, btn) => `<div class="fm-fbar"><span>${left}</span>${btn}</div>`;
  const g = growthItems(D).find((x) => x.id === F.growId), goal = growthGoals(D).find((x) => x.id === F.growId);
  const ideaBlock = (x) => `<div class="fm-ideabox"><span class="fm-kicker">${esc(KINDS[x.source?.kind] || "Idea")}${x.source?.name ? ` · ${esc(x.source.name)}` : ""} · from ${esc(C.name(x.from))}</span><p class="fm-idea-title">${esc(x.title)}</p><p class="fm-idea-text">${esc(x.idea)}</p>${x.why ? `<p class="fm-why"><b>Why:</b> ${esc(x.why)}</p>` : ""}
    ${questionsShown(x, me) ? `<div class="fm-bubbles">${x.questions.map((q) => `<p class="fm-q">${esc(q)}</p>`).join("")}</div>` : ""}</div>`;
  let body = "";
  if (f === "reflect" && g) {
    const mine = (g.reflections || []).find((r) => r.by === me);
    body = head("Your reflection", `What does it bring up for you? ${esc(C.name(other))} sees it once you've both written one.`) + ideaBlock(g)
      + `<textarea name="reflection" rows="6" placeholder="Where does this show up in your life, or ours?">${esc(mine?.text || "")}</textarea>`
      + bar("", `<button class="fm-btn pri" data-act="savereflect" data-id="${g.id}">Save</button>`);
  } else if (f === "talk" && g) {
    const d = (F.talkDraft = F.talkDraft || { takeaway: g.takeaway || "", what: g.experiment?.what || "", days: "14", values: (g.values || []).slice() });
    body = head("Talk about it", "Read both reflections, talk, then write down what you'll take from it.") + ideaBlock(g)
      + `<div class="fm-answers">${["lokesh", "archana"].map((p) => { const r = (g.reflections || []).find((x) => x.by === p); return `<div><b>${esc(C.name(p))}</b><p>${r ? esc(r.text) : `<span class="sub">No reflection written.</span>`}</p></div>`; }).join("")}</div>
      <label class="fm-fld"><b>What we'll take from it</b><textarea data-gt="takeaway" rows="3" placeholder="e.g. We play our own game: fewer comparisons with other families.">${esc(d.takeaway)}</textarea></label>
      <label class="fm-fld"><b>Try it as a small experiment (optional)</b><input data-gt="what" value="${esc(d.what)}" placeholder="e.g. No phones at dinner"></label>
      <div><span class="sub">Check in at ${TALK} after</span><div class="fm-choice small" role="group">${CHECK_IN.map(([k, l]) => `<button type="button" data-act="talkdays" data-k="${k}" aria-pressed="${d.days === k}">${l}</button>`).join("")}</div></div>
      ${comp.length ? `<div><span class="fm-kicker">Which compass value does it serve?</span>${valueChips(comp, d.values, "talkvalue")}</div>` : ""}`
      + bar("", `<button class="fm-btn pri" data-act="savetalk" data-id="${g.id}">Save</button>`);
  } else if (f === "goal") {
    const vals = [...new Set([...comp, ...Object.values(STRENGTHS).flat()])], d = (F.goalDraft = F.goalDraft || { value: "" });
    body = head("One thing I'm working on", `Something you want to grow in this season. ${esc(C.name(other))} will see it and can tell you when they notice it.`)
      + `<textarea name="goaltext" rows="3" placeholder="e.g. Stay calm in the morning rush. Finish my certification. Put the phone away after 9.">${esc(d.text || "")}</textarea>
      <span class="fm-kicker">It's about (optional)</span>${valueChips(vals, [d.value], "goalvalue")}`
      + bar("", `<button class="fm-btn pri" data-act="savegoal">Save</button>`);
  } else if (f === "checkin" && goal) {
    const cur = (goal.checkins || []).find((c) => c.month === thisMonth(C)), feel = (F.feel = F.feel || cur?.feel || "");
    body = head(`${fmtD(C.today, { month: "long" })} check-in`, esc(goal.text))
      + `<span class="fm-kicker">How's it going?</span><div class="fm-choice" role="group">${Object.entries(GOAL_FEEL).map(([k, l]) => `<button type="button" data-act="goalfeel" data-k="${k}" aria-pressed="${feel === k}">${l}</button>`).join("")}</div>
      <textarea name="ciNote" rows="4" placeholder="What helped, what got in the way? (optional)">${esc(cur?.note || "")}</textarea>`
      + bar("", `<button class="fm-btn pri" data-act="savecheckin" data-id="${goal.id}"${feel ? "" : " disabled"}>Save</button>`);
  } else if (f === "saw" && goal) {
    body = head(`You saw ${esc(C.name(goal.person))} do it`, `“${esc(goal.text)}”`)
      + `<textarea name="sawText" rows="4" placeholder="What did you see? e.g. Stayed calm when we were late for school."></textarea>`
      + bar("", `<button class="fm-btn pri" data-act="savesaw" data-id="${goal.id}">Save</button>`);
  } else if (f === "share") body = head("Share a learning or idea", `From a book, a coach, a podcast or your own thinking, while it's fresh. You each reflect during the week; you talk about it at ${TALK}.`) + shareForm(null);
  else if (f === "year") body = yearView(D, C, head);
  return `<div class="fm-focusscreen${f === "year" ? " wide" : ""}">${body}</div>`;
}

// Our year in growth: for the year-end retreat.
function yearView(D, C, head) {
  const F = ctx.S.fam, G = growthItems(D), goals = growthGoals(D), comp = compassNames(D);
  const yrOf = (d) => (d || "").slice(0, 4);
  const years = [...new Set([C.today.slice(0, 4), ...G.map((g) => yrOf(g.discussedAt || g.date)), ...goals.map((x) => yrOf(x.started))])].filter(Boolean).sort().reverse();
  const y = F.growYear || years[0];
  const talked = G.filter((g) => g.status === "discussed" && yrOf(g.discussedAt) === y);
  const exps = G.filter((g) => g.experiment && yrOf(g.experiment.from) === y);
  const gl = goals.filter((x) => yrOf(x.started) <= y && (x.status === "active" || yrOf(x.endedAt) >= y));
  const fed = comp.map((v) => [v, talked.filter((g) => (g.values || []).includes(v)).length]).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...fed.map(([, n]) => n));
  const stat = (n, l) => `<div class="tri"><b>${n}</b><span>${l}</span></div>`;
  return head(`Our year in growth · ${y}`, "What you learned together, what you tried and kept, and how each of you grew. Made for your year-end retreat.")
    + (years.length > 1 ? `<div class="fm-choice small" role="group">${years.map((yy) => `<button type="button" data-act="growyear" data-y="${yy}" aria-pressed="${yy === y}">${yy}</button>`).join("")}</div>` : "")
    + `<div class="fm-big3">${stat(talked.length, "ideas talked about")}${stat(exps.filter((g) => g.experiment.result === "keep").length, `experiments kept of ${exps.length}`)}${stat(gl.filter((x) => x.status === "done").length, `goals reached of ${gl.length}`)}</div>
    <div class="fm-yearcols"><section><span class="fm-kicker">What we learned</span>${talked.length ? `<ul class="fm-yearlist">${talked.map((g) => `<li><b>${esc(g.title)}</b><span class="sub">${fmtD(g.discussedAt)}${g.source?.name ? ` · ${esc(g.source.name)}` : ""}</span>${g.takeaway ? `<p>${esc(g.takeaway)}</p>` : ""}</li>`).join("")}</ul>` : `<p class="sub">No ideas talked about yet this year.</p>`}</section>
    <section><span class="fm-kicker">What we tried</span>${exps.length ? `<ul class="fm-yearlist">${exps.map((g) => `<li><b>${esc(g.experiment.what)}</b><span class="sub">${g.experiment.result ? EXP_RESULTS[g.experiment.result] : "still trying"}</span></li>`).join("")}</ul>` : `<p class="sub">No experiments yet.</p>`}
      ${comp.length ? `<span class="fm-kicker">Compass values we fed</span><div class="fm-fedbars">${fed.map(([v, n]) => `<div><span>${esc(v)}</span><i style="width:${Math.round((n / max) * 100)}%"></i><b>${n}</b></div>`).join("")}</div>` : ""}</section></div>
    <span class="fm-kicker">How each of us grew</span><div class="fm-goalcols">${["lokesh", "archana"].map((p) => `<div class="fm-goalcol"><b>${esc(C.name(p))}</b>${gl.filter((x) => x.person === p).map((x) => { const cs = (x.checkins || []).filter((c) => c.month.startsWith(y)).sort((a, b) => (a.month < b.month ? -1 : 1));
      return `<div class="fm-goal"><b>${esc(x.text)}</b><span class="sub">${x.status === "done" ? "Reached" : x.status === "dropped" ? "Set aside" : "Still working on it"} · seen ${((n) => `${n} time${n === 1 ? "" : "s"}`)((x.sightings || []).filter((s) => yrOf(s.date) === y).length)}</span>
        ${cs.length ? `<div class="fm-feels">${cs.map((c) => `<span class="fm-feel ${c.feel}" title="${esc(fmtD(c.month + "-15", { month: "long" }))}: ${GOAL_FEEL[c.feel]}">${fmtD(c.month + "-15", { month: "short" })}</span>`).join("")}</div>` : ""}</div>`; }).join("") || `<p class="sub">No goals this year.</p>`}</div>`).join("")}</div>`;
}
const readTalk = (root) => { const d = ctx.S.fam.talkDraft; if (!d) return; root.ownerDocument.querySelectorAll(".fm-focusscreen [data-gt]").forEach((el) => { d[el.dataset.gt] = el.value; }); };

// Arrived from a Learning source screen: open the share form with that source (and the idea that
// was tapped) filled in, and list the source's other insights and thoughts to pick from.
const KIND_OF = { book: "book", podcast: "podcast", article: "article", youtube: "video", video: "video", course: "video" };
function startShareFromLearning(sh) {
  const F = ctx.S.fam;
  ctx.S.famShare = null;
  F.tab = "growth"; F.growthEdit = "new"; F.openGrowth = null;
  F.pick = { src: sh.src, kind: KIND_OF[sh.src?.type] || "book", idea: sh.idea || "", fromLearning: true, snippets: null };
  ctx.store.learningSnippets(sh.src).then((snippets) => { if (F.pick?.fromLearning && F.growthEdit === "new") { F.pick = { ...F.pick, snippets }; draw(); } });
}
const backToLearning = (msg) => { ctx.S.view = "learning"; ctx.renderApp(); if (msg) flash(msg); };

function shareForm(g) {
  const F = ctx.S.fam, pick = F.pick || {};
  const canPick = !!ctx.store.learnGh;
  const kinds = Object.entries(KINDS).map(([k, l]) => `<option value="${k}"${(g?.source?.kind || pick.kind || "book") === k ? " selected" : ""}>${l}</option>`).join("");
  return `<div class="fm-share" data-id="${g?.id || "new"}">
    ${canPick && !g ? `<div class="fm-picker"><span class="fm-kicker">Start from your Learning library</span>
      ${pick.fromLearning ? `<p class="fm-from">From <b>${esc(pick.src?.title || "")}</b>${pick.src?.author ? ` · ${esc(pick.src.author)}` : ""} · <button class="fm-link" data-act="cancel">Back to Learning</button></p>`
        : pick.sources ? `<select data-act="picksource"><option value="">Choose a book, podcast or article…</option>${pick.sources.map((s) => `<option value="${esc(s.id)}"${pick.src?.id === s.id ? " selected" : ""}>${esc(s.title)}${s.author ? ` · ${esc(s.author)}` : ""}</option>`).join("")}</select>`
        : `<button class="fm-btn sm" data-act="loadsources">${pick.loading ? "Loading…" : "Choose from my library"}</button>`}
      ${pick.fromLearning && !pick.snippets ? `<p class="sub">Loading its insights and thoughts…</p>` : ""}
      ${pick.snippets ? (pick.snippets.length ? `<p class="sub">Tap the part you want to share; it goes into the idea below for you to put in your own words.</p><ul class="fm-snips">${pick.snippets.map((x, i) => `<li><button type="button" data-act="picksnip" data-i="${i}"><span class="fm-type">${esc(x.kind)}${x.page ? ` · p. ${esc(x.page)}` : ""}</span>${esc(x.text)}</button></li>`).join("")}</ul>` : `<p class="sub">Nothing to pick from this one yet.</p>`) : ""}</div>` : ""}
    <div class="fam-form"><input data-g="title" placeholder="A short title, e.g. Change the game, not the score" value="${esc(g?.title || pick.title || "")}"></div>
    <div class="fam-form"><select data-g="kind">${kinds}</select><input data-g="sourcename" placeholder="Book / podcast / article name" value="${esc(g?.source?.name || pick.src?.title || "")}"><input data-g="author" class="short" placeholder="Author or host" value="${esc(g?.source?.author || pick.src?.author || "")}"></div>
    <label class="fm-fld"><span>The idea · in your own words</span><textarea data-g="idea" rows="4">${esc(g?.idea || pick.idea || "")}</textarea></label>
    <label class="fm-fld"><span>Why you're sharing it · how it relates to us (optional)</span><textarea data-g="why" rows="2">${esc(g?.why || "")}</textarea></label>
    <label class="fm-fld"><span>Questions to reflect on · one per line${g ? "" : " · leave empty and Claude suggests some"}</span><textarea data-g="questions" rows="3" placeholder="e.g. Where are we playing someone else's game?">${esc((g?.questions || []).join("\n"))}</textarea></label>
    ${compassNames(data()).length ? `<div class="fm-fld"><span>Which compass value does it speak to? (optional)</span>${valueChips(compassNames(data()), g?.values || [], "sharevalue")}</div>` : ""}
    <div class="fm-btnrow"><button class="fm-btn pri" data-act="savegrowth" data-id="${g?.id || "new"}">${g ? "Save" : "Share with " + esc(ctx.S.fam.me === "lokesh" ? "Archana" : "Lokesh")}</button><button class="fm-btn" data-act="cancel">Cancel</button></div>
  </div>`;
}

/* ── Home ────────────────────────────────────────────────── */

/* ── Home: family activities — plan them, put them on the Outlook calendar, mark them done ── */

const ACT_IDEAS = ["Movie night", "Board games", "Pizza night", "Park", "Bike ride", "Hike", "Library", "Bowling", "Visit family", "Cook together"];
const wkday = (iso) => new Date(iso + "T12:00:00").getDay();
const nextDow = (today, dow) => addDays(today, (dow - wkday(today) + 7) % 7);
const dayLabel = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const timeLabel = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
// Quick day choices: this weekend, next Saturday, a date, or someday.
function dayChoices(today) {
  const sat = nextDow(today, 6), sun = addDays(sat, 1), lbl = (d, w) => (d === today ? `Today, ${w}` : `${w} ${fmtD(d)}`);
  return [["sat", lbl(sat, "Sat"), sat], ["sun", lbl(sun, "Sun"), sun], ["nsat", `Sat ${fmtD(addDays(sat, 7))}`, addDays(sat, 7)], ["pick", "Pick a date", null], ["someday", "Someday", null]];
}
// The calendar title: the kid's name, or both of yours for "just us", in front.
export const calTitle = (a, C) => (a.for === "us" ? `${C.name("lokesh")} & ${C.name("archana")}: ${a.what}` : a.for && a.for !== "family" ? `${C.name(a.for)}: ${a.what}` : a.what);
// A new Outlook event, already filled in: you only tap Save (and pick the family calendar).
export function outlookLink(a) {
  const p = new URLSearchParams({ path: "/calendar/action/compose", rru: "addevent", subject: a.what });
  if (a.time) {
    const [h, m] = a.time.split(":").map(Number), end = h + 2 > 23 ? "23:59" : `${String(h + 2).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    p.set("startdt", `${a.date}T${a.time}:00`); p.set("enddt", `${a.date}T${end}:00`);
  } else { p.set("startdt", a.date); p.set("enddt", addDays(a.date, 1)); p.set("allday", "true"); }
  if (a.where) p.set("location", a.where);
  p.set("body", "Family activity, planned on our family dashboard.");
  return `https://outlook.live.com/calendar/0/deeplink/compose?${[...p].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

function actRow(a, C, kind) {
  const meta = [timeLabel(a.time), a.where].filter(Boolean).map(esc).join(" · ");
  const cal = a.date && kind !== "done" ? `<a class="fm-btn sm fm-cal${a.calendarAt ? " added" : ""}" href="${esc(outlookLink({ ...a, what: calTitle(a, C) }))}" target="_blank" rel="noopener" data-act="actcal" data-id="${a.id}">${a.calendarAt ? "In Outlook ✓" : "Add to Outlook"}</a>` : "";
  const actions = kind === "upcoming" ? `${cal}<button class="fm-btn sm fm-donebtn" data-act="actdone" data-id="${a.id}">✓ Done</button>`
    : kind === "missed" ? `<button class="fm-btn sm pri" data-act="actdone" data-id="${a.id}">We did it</button><button class="fm-btn sm" data-act="actskip" data-id="${a.id}">Didn't happen</button>`
    : kind === "idea" ? `<button class="fm-btn sm" data-act="actschedule" data-id="${a.id}">Plan it</button>`
    : `<button class="fm-link" data-act="actundo" data-id="${a.id}">Undo</button>`;
  return `<li class="fm-act ${kind}">
    ${a.date ? `<span class="fm-actdate"><b>${new Date(a.date + "T12:00:00").getDate()}</b><span>${new Date(a.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" })}</span></span>` : `<span class="fm-actdate idea" aria-hidden="true">✦</span>`}
    <span class="fm-acttx"><b>${a.for && a.for !== "family" ? `<span class="fm-type">${esc(a.for === "us" ? "Just us" : C.name(a.for))}</span>` : ""}${esc(a.what)}</b><span class="sub">${a.date && kind !== "upcoming" ? `${dayLabel(a.date)}${meta ? " · " : ""}` : ""}${meta}${kind === "done" && a.status === "skipped" ? " · didn't happen" : ""}</span></span>
    <span class="fm-actbtns">${actions}${kind !== "done" ? `<button class="fm-link" data-act="actedit" data-id="${a.id}">Edit</button>` : ""}</span></li>`;
}


// The add/edit form for a family activity: on Home, and in Sunday's "Plan the week".
// "For" tags it: the family (default), just the two of you, or one of the kids (their appointments).
function actForm(D, C, ed, inWalk) {
  const F = ctx.S.fam, today = C.today, choices = dayChoices(today), sel = ed ? (ed.date || F.actPick ? "pick" : "someday") : F.actDay || "sat";
  const fors = [["family", "Family"], ["us", "Just us"], ...C.kids.filter((k) => !k.unnamed).map((k) => [k.id, k.name])], forSel = ed?.for || "family";
  const body = `<div class="fm-rowsplit"><h3 class="fm-name">${ed ? (F.actPick ? "Pick a date" : "Change this activity") : inWalk ? "Add to the week" : "Plan a family activity"}</h3>${ed ? `<button class="fm-link" data-act="acteditcancel">Cancel</button>` : `<span class="sub">Then add it to the Outlook family calendar</span>`}</div>
      <input name="awhat" class="fm-big" placeholder="What? e.g. Pumpkin patch, movie night, hike" value="${esc(ed?.what || "")}">
      ${ed ? "" : `<div class="fm-ideas">${ACT_IDEAS.map((x) => `<button type="button" class="fm-vchip" data-act="actidea" data-v="${esc(x)}">${esc(x)}</button>`).join("")}</div>`}
      <div class="fm-choice small" role="group" aria-label="When">${choices.map(([k, l]) => `<button type="button" data-act="actday" data-k="${k}" aria-pressed="${k === sel}">${l}</button>`).join("")}</div>
      <div class="fm-actmore"><label class="fm-fld sm"${sel === "pick" ? "" : " hidden"} data-pickdate><span>Date</span><input type="date" name="adate" value="${esc(ed?.date || "")}"></label>
        <label class="fm-fld sm"><span>Time (optional)</span><input type="time" name="atime" value="${esc(ed?.time || "")}"></label>
        <label class="fm-fld sm"><span>Where (optional)</span><input name="awhere" placeholder="e.g. Marymoor Park" value="${esc(ed?.where || "")}"></label></div>
      <div class="btnrow"><button class="fm-btn pri" data-act="${ed ? "actsave" : "actadd"}"${ed ? ` data-id="${ed.id}"` : ""}>${ed ? "Save changes" : "Add"}</button>${ed ? `<button class="fm-btn" data-act="actdel" data-id="${ed.id}">Remove</button>` : ""}</div>`;
  return body.replace('<div class="fm-choice small" role="group" aria-label="When">', `<div class="fm-choice small fm-for" role="group" aria-label="For">${fors.map(([k, l]) => `<button type="button" data-act="actfor" data-k="${k}" aria-pressed="${k === forSel}">${esc(l)}</button>`).join("")}</div><div class="fm-choice small" role="group" aria-label="When">`);
}

function home(D, C) {
  const F = ctx.S.fam, H = C.home, today = C.today, ed = F.actEdit ? (D.home?.activities || []).find((a) => a.id === F.actEdit) : null;
  const byMonth = H.upcoming.reduce((m, a) => { const k = a.date.slice(0, 7); (m[k] = m[k] || []).push(a); return m; }, {});
  return `<div class="fm-bento">
    <div class="fm-tile s4 fm-actadd" id="actadd">${actForm(D, C, ed)}</div>
    ${H.missed.length ? `<div class="fm-tile s4 fm-actmissed"><h3>Did it happen?</h3><p class="sub">Past activities not marked yet.</p><ul class="fm-acts">${H.missed.map((a) => actRow(a, C, "missed")).join("")}</ul></div>` : ""}
    <div class="fm-tile s4"><div class="fm-rowsplit"><h3>Coming up</h3><span class="sub">${H.upcoming.length} planned · ${H.upcoming.filter((a) => a.calendarAt).length} in Outlook</span></div>
      ${H.upcoming.length ? Object.entries(byMonth).map(([m, list]) => `<span class="fm-kicker">${new Date(m + "-15T12:00:00").toLocaleDateString("en-US", { month: "long" })}</span><ul class="fm-acts">${list.map((a) => actRow(a, C, "upcoming")).join("")}</ul>`).join("")
        : empty("Nothing planned yet. Add something for this weekend above.")}
      <p class="fm-hint">“Add to Outlook” opens a new event with the name, date, time and place filled in. Choose the family calendar and tap Save. Tap Done once you've done the activity.</p></div>
    <div class="fm-tile s2"><h3>Someday ideas</h3>${H.ideas.length ? `<ul class="fm-acts">${H.ideas.map((a) => actRow(a, C, "idea")).join("")}</ul>` : empty("Things you'd like to do without a date yet. Choose “Someday” when you add one.")}</div>
    <div class="fm-tile s2"><div class="fm-rowsplit"><h3>Done</h3><span class="sub"><b>${H.doneMonth}</b> this month</span></div>
      ${H.done.length ? `<ul class="fm-acts">${H.done.slice(0, 10).map((a) => actRow(a, C, "done")).join("")}</ul>` : empty("Tick an activity once you've done it and it shows here.")}</div>
  </div>`;
}
// Reads the add form: what, which day (chip or picked date), time, place.
function readAct(root, today) {
  const box = root.querySelector("#actadd"), v = (n) => box.querySelector(`[name=${n}]`)?.value?.trim() || "";
  const k = box.querySelector("[data-act=actday][aria-pressed=true]")?.dataset.k || "sat";
  const date = k === "someday" ? null : k === "pick" ? v("adate") || null : dayChoices(today).find((c) => c[0] === k)[2];
  const who = box.querySelector("[data-act=actfor][aria-pressed=true]")?.dataset.k || "family";
  return { what: v("awhat"), date, time: date ? v("atime") : "", where: v("awhere"), for: who, pickedNoDate: k === "pick" && !v("adate") };
}

/* ── events ──────────────────────────────────────────────── */

async function save(key, mutate, msg) {
  const [path, dflt] = FILES[key];
  await ctx.store.update(path, dflt, mutate, `family: ${msg}`);
  draw();
}
const form = (t) => t.closest(".fam-form, .fam-health, .fam-kid") || document;
// The ingredient editor's rows, read back into the draft before it redraws.
function readIngs(root, F) {
  if (!F.editDraft) return;
  root.ownerDocument.querySelectorAll(".fm-ingedit li").forEach((li) => { const g = F.editDraft[+li.dataset.row]; if (!g) return;
    li.querySelectorAll("[data-f]").forEach((el) => { g[el.dataset.f] = el.value; }); });
}
// The compass screen's text boxes, read back into the draft before it redraws.
function readCompass(root, d) {
  if (!d) return;
  root.ownerDocument.querySelectorAll(".fm-focusscreen [data-look]").forEach((el) => { const v = d.values[+el.dataset.look]; if (v) v.looksLike = el.value; });
  const m = root.ownerDocument.querySelector(".fm-focusscreen [data-mission]"); if (m) d.mission = m.value;
}
const val = (box, name) => box.querySelector(`[name=${name}]`)?.value?.trim() || "";

async function startRun(kind, arg) {
  const F = ctx.S.fam;
  try {
    const r = await fireRoutine(kind === "finance" ? "family finance" : `family read ${arg}`);
    F.run = { kind, url: r.sessionUrl || null, at: Date.now() };
    flash(kind === "finance" ? "Syncing from Monarch. Tap Check now in a few minutes." : kind === "kids" ? "Your coach is drafting how to say it. Tap Check now in 2–4 minutes." : "Drafting this week's read. Tap Check now in a few minutes.");
  } catch (e) {
    flash(e instanceof RoutineError ? e.message : "Couldn't start it: " + (e.message || e), true);
  }
  draw();
}

function wire(root, D, C) {
  const F = ctx.S.fam;
  root.addEventListener("keydown", (e) => {
    const t = e.target;
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || !t.matches?.("textarea[data-enter]")) return;
    e.preventDefault(); if (t.value.trim()) addEntries([t]);
  });
  root.addEventListener("input", (e) => {
    if (e.target.matches?.("textarea.fm-grow")) autoGrow(e.target);
    const t = e.target, sel = t.matches("[data-pastsearch]") ? "[data-pastsearch]" : t.matches("[data-dishsearch]") ? "[data-dishsearch]" : null; if (!sel) return;
    clearTimeout(F.pastTimer);
    F.pastTimer = setTimeout(() => { F.pastTimer = null; if (sel === "[data-pastsearch]") F.pastQ = t.value; else F.pickQ = t.value; draw(); const n = document.querySelector(sel); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250);
  });
  root.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.dataset.nutnote) { const date = t.dataset.nutnote, note = t.value.trim(); await save("nutrition", (n) => { const meals = { ...(n.meals || {}) }, m = { ...(meals[date] || {}) }; if (note) m.note = note; else delete m.note; meals[date] = m; return { ...n, meals }; }, "meal note"); return; }
    if (t.dataset.act === "picksource") {
      const src = (F.pick?.sources || []).find((x) => x.id === t.value); if (!src) return;
      const b = t.closest(".fm-share"), keep = (k) => b.querySelector(`[data-g=${k}]`)?.value || "";
      const kind = { book: "book", podcast: "podcast", article: "article", youtube: "video", video: "video", course: "video" }[src.type] || "book";
      F.pick = { ...F.pick, src, kind, snippets: null, title: keep("title"), idea: keep("idea") }; draw();
      F.pick = { ...F.pick, snippets: await ctx.store.learningSnippets(src) }; draw();
    }
  });
  root.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-tab],[data-act],[data-val]");
    if (!t || t.disabled || t.tagName === "SELECT" || t.type === "checkbox") return;
    // A search still waiting to redraw would wipe what's typed next (e.g. a dish's ingredients): settle it now.
    if (F.pastTimer) { clearTimeout(F.pastTimer); F.pastTimer = null; const ps = root.querySelector("[data-pastsearch]"), ds = root.querySelector("[data-dishsearch]"); if (ps) F.pastQ = ps.value; if (ds) F.pickQ = ds.value; }
    if (t.dataset.tab) { F.tab = t.dataset.tab; F.notesEdit = F.logEdit = null; F.kidFocus = null; F.growFocus = null; F.usFocus = null; F.walk = null; draw(); window.scrollTo(0, 0); return; }
    if (t.dataset.val !== undefined && t.closest(".fm-seg")) { t.closest(".fm-seg").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === t))); return; }
    const act = t.dataset.act, box = form(t), today = todayISO();
    const kid = t.closest(".fam-kid")?.dataset.kid;
    const ensureKid = (k) => { k[kid] = k[kid] || { appointments: [], goals: [], observations: [] }; return k[kid]; };
    if (act === "reload") { readKidTalk(); stash(); ctx.store.reviews.clear(); F.loaded = false; F.run = null; return renderFamilyView(ctx.store, ctx.S, ctx.renderApp); }
    if (act === "tag" || act === "obstype") { const on = act === "obstype" || t.getAttribute("aria-pressed") !== "true"; t.closest(".fm-tags").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === t && on))); return; }
    if (act === "saveretire") {
      const b = t.closest(".rt-set"), num = (el) => (el.value.trim() === "" ? null : +el.value.replace(/[$,%\s]/g, ""));
      const get = (k) => { const el = b.querySelector(`[data-rt=${k}]`); return el ? num(el) : undefined; };
      const years = [...b.querySelectorAll("[data-rt=birthYear]")].map(num), ssM = [...b.querySelectorAll("[data-rt=ssMonthly]")].map(num), ssA = [...b.querySelectorAll("[data-rt=ssAge]")].map(num);
      if (ssA.some((a) => a != null && (a < 62 || a > 70))) return flash("Social Security can start between 62 and 70.", true);
      if (years.some((y) => y != null && (y < 1930 || y > 2010))) return flash("Birth year looks off, e.g. 1977.", true);
      const ret = get("realReturn"), ssOn = b.querySelector("[data-rt=includeSocialSecurity]")?.checked;
      return save("config", (c) => { const rc = c.finance?.retirement || {};
        return { ...c, finance: { ...(c.finance || {}), retirement: { ...rc, people: (rc.people || []).map((p, i) => ({ ...p, birthYear: years[i] ?? null, ssMonthly: ssM[i] ?? null, ssAge: ssA[i] ?? null })),
          retireAge: get("retireAge") ?? rc.retireAge ?? null, monthlyGoal: get("monthlyGoal") ?? rc.monthlyGoal ?? null, realReturn: ret != null ? ret / 100 : rc.realReturn ?? 0.05, includeSocialSecurity: ssOn !== false } } }; }, "retirement goal");
    }
    if (act === "nutpick") { F.nutPick = { date: t.dataset.date, slot: t.dataset.slot }; F.pickSel = (D.nutrition?.meals || {})[t.dataset.date]?.[`${t.dataset.slot}Id`] || null; F.pickQ = ""; F.pickAll = false; window.scrollTo(0, 0); return draw(); }
    if (act === "pickback") { F.nutPick = null; F.pickSel = null; return draw(); }
    if (act === "picktab") { F.pickTab = t.dataset.t; F.pickQ = ""; return draw(); }
    if (act === "pickall") { F.pickAll = !F.pickAll; return draw(); }
    if (act === "pickdish") { F.pickSel = t.dataset.id; F.editDish = null; F.editDraft = null; return draw(); }
    if (act === "editdish") { F.editDish = t.dataset.id; F.editDraft = null; return draw(); }
    if (act === "canceledit") { F.editDish = null; F.editDraft = null; return draw(); }
    if (act === "ingadd" || act === "ingdel") { readIngs(root, F); if (act === "ingadd") F.editDraft.push({ item: "", qty: 1, unit: "", aisle: "Other" }); else F.editDraft.splice(+t.dataset.i, 1); return draw(); }
    if (act === "copyings") { const d = dishById(D, t.dataset.id); try { await navigator.clipboard.writeText(dishText(d)); flash("Ingredients copied."); } catch { flash("Couldn't copy on this device.", true); } return; }
    if (act === "saveings" || act === "resetings") {
      if (act === "saveings") readIngs(root, F);
      const id = F.editDish || F.pickSel, ds = dishById(D, id);
      const ings = act === "resetings" ? null : F.editDraft.filter((g) => g.item.trim()).map((g) => ({ item: g.item.trim().toLowerCase(), qty: +g.qty || 0, unit: g.unit || "", aisle: AISLES.includes(g.aisle) ? g.aisle : "Other" }));
      if (ings && !ings.length) return flash("Keep at least one ingredient.", true);
      F.editDish = null; F.editDraft = null;
      await ctx.store.update(FILES.recipes[0], FILES.recipes[1], (r) => {
        if (ds.source === "lookup") return { ...r, dishes: (r.dishes || []).map((x) => (x.id === id ? { ...x, ingredients: ings || x.ingredients } : x)) };
        const ov = { ...(r.overrides || {}) }; if (ings) ov[id] = { ingredients: ings }; else delete ov[id]; return { ...r, overrides: ov };
      }, `family: ${act === "resetings" ? "original ingredients for" : "edited ingredients of"} ${ds.name}`);
      flash(act === "resetings" ? "Back to the original ingredients." : "Ingredients saved. The grocery list uses them from now on."); return draw();
    }
    if (act === "adddish" || act === "quickmeal" || act === "nutclear") {
      const P = act === "nutclear" ? { date: t.dataset.date, slot: t.dataset.slot } : F.nutPick, ds = act === "adddish" ? dishById(D, t.dataset.id) : null;
      const name = act === "quickmeal" ? t.dataset.v : ds?.name || null;
      if (act !== "nutclear") { F.nutPick = null; F.pickSel = null; flash(`${name} added${ds ? "; ingredients are on the grocery list" : ""}.`); }
      if (ds?.source === "lookup" && !ds.confirmed) await ctx.store.update(FILES.recipes[0], FILES.recipes[1], (r) => ({ ...r, dishes: (r.dishes || []).map((x) => (x.id === ds.id ? { ...x, confirmed: true } : x)) }), `family: added ${ds.name} to our dishes`);
      return save("nutrition", (n) => { const meals = { ...(n.meals || {}) }, m = { ...(meals[P.date] || {}) };
        if (name) { m[P.slot] = name; if (ds) m[`${P.slot}Id`] = ds.id; else delete m[`${P.slot}Id`]; } else { delete m[P.slot]; delete m[`${P.slot}Id`]; }
        if (Object.keys(m).length) meals[P.date] = m; else delete meals[P.date]; return { ...n, meals }; }, "meal plan");
    }
    if (act === "lookupdish") { const name = val(box, "lookupname"); if (!name) return;
      const id = "l" + newId(), slot = F.nutPick?.slot || null;
      await ctx.store.update(FILES.recipes[0], FILES.recipes[1], (r) => ({ ...r, lookups: [...(r.lookups || []), { id, name, slot, requestedAt: new Date().toISOString(), status: "pending" }] }), `family: look up ${name}`);
      try { await fireRoutine(`family dish ${id}`); flash(`Looking up ${name}. It'll show here in a few minutes; tap Check now.`); }
      catch (e) { flash(e instanceof RoutineError ? e.message : `Couldn't start the lookup: ${e.message}`, true); }
      return draw(); }
    if (act === "checklookups") { await ctx.store.refresh?.(FILES.recipes[0]); F.loaded = false; return renderFamilyView(ctx.store, ctx.S, ctx.renderApp); }
    if (act === "grochave" || act === "grocadd" || act === "grocdel") {
      const wk = C.nutrition.plan.start, item = act === "grocadd" ? val(box, "grocitem") : null; if (act === "grocadd" && !item) return;
      return save("nutrition", (n) => { const g = { ...(n.grocery || {}) }, w = { have: [], extra: [], ...(g[wk] || {}) };
        if (act === "grochave") w.have = w.have.includes(t.dataset.k) ? w.have.filter((x) => x !== t.dataset.k) : [...w.have, t.dataset.k];
        if (act === "grocadd") w.extra = [...w.extra, { id: newId(), item }];
        if (act === "grocdel") { w.extra = w.extra.filter((x) => x.id !== t.dataset.id); w.have = w.have.filter((x) => x !== `x:${t.dataset.id}`); }
        g[wk] = w; return { ...n, grocery: g }; }, "grocery list"); }
    if (act === "groccopy" || act === "grocshare") {
      const N = C.nutrition, G = (D.nutrition?.grocery || {})[N.plan.start] || {};
      const text = groceryText(groceryList(D, N.plan.days), G.have || [], G.extra || [], `Groceries for ${fmtD(N.plan.start)} – ${fmtD(addDays(N.plan.start, 6))}`);
      if (act === "grocshare") { try { await navigator.share({ title: "Grocery list", text }); } catch {} return; }
      try { await navigator.clipboard.writeText(text); flash("Copied. Paste it into your shopping list."); } catch { flash("Couldn't copy on this device.", true); }
      return; }
    if (act === "nuttab") { F.nutTab = t.dataset.t; return draw(); }
    if (act === "nutfav") { const empty = [...root.querySelectorAll(".fm-nutplan [data-meal=dinner]")].find((i) => !i.value.trim()); if (!empty) return flash("Every night already has a dinner."); empty.value = t.dataset.v; empty.focus(); return; }
    if (act === "saveplan") { const vals = [...root.querySelectorAll(".fm-nutplan [data-meal]")].map((i) => [i.dataset.date, i.dataset.meal, i.value.trim()]);
      flash("Meal plan saved.");
      return save("nutrition", (n) => { const meals = { ...(n.meals || {}) }; for (const [d, k, v] of vals) { const m = { ...(meals[d] || {}) }; if (v) m[k] = v; else delete m[k]; if (Object.keys(m).length) meals[d] = m; else delete meals[d]; } return { ...n, meals }; }, "meal plan"); }
    if (act === "nutset") { const { date, k, v } = t.dataset; return save("nutrition", (n) => { const meals = { ...(n.meals || {}) }, m = { ...(meals[date] || {}) }; m[k] = m[k] === v ? undefined : v; if (k === "status" && m.status !== "cooked") delete m.again; meals[date] = JSON.parse(JSON.stringify(m)); return { ...n, meals }; }, "meal review"); }
    if (act === "pastmode") { F.pastMode = t.dataset.m; F.pastWeek = null; return draw(); }
    if (act === "pastmonth") { F.pastMonth = t.dataset.m; return draw(); }
    if (act === "pastweek") { F.pastWeek = t.dataset.w || null; if (t.dataset.tomode) F.pastMode = t.dataset.tomode; if (t.dataset.clear) F.pastQ = ""; window.scrollTo(0, 0); return draw(); }
    if (act === "usfocus") { F.usFocus = t.dataset.f; F.valDraft = F.compDraft = null; window.scrollTo(0, 0); return draw(); }
    if (act === "usback") { F.usFocus = null; F.valDraft = F.compDraft = null; return draw(); }
    if (act === "pickvalue") { const v = t.dataset.v, d = F.valDraft || []; F.valDraft = d.includes(v) ? d.filter((x) => x !== v) : d.length < 10 ? [...d, v] : d; if (d.length >= 10 && !d.includes(v)) flash("Ten is the most. Tap one to swap it out."); return draw(); }
    if (act === "compvalue") { const d = F.compDraft; readCompass(root, d); const v = t.dataset.v; d.values = d.values.some((x) => x.name === v) ? d.values.filter((x) => x.name !== v) : [...d.values, { name: v, looksLike: "" }]; return draw(); }
    if (act === "thanksto") { F.thanksTo = t.dataset.to; return draw(); }
    if (act === "meetkind") { F.meetKind = t.dataset.k; return draw(); }
    if (act === "plankind") { F.planKind = t.dataset.k; return draw(); }
    if (["savevalues", "savecompass", "answerq", "revealq", "savethanks", "savemeeting", "addplan", "raiseissue", "delgrowing", "keptritual", "addritual"].includes(act)) {
      const M = meetDates(D, today), me = F.me, other = me === "lokesh" ? "archana" : "lokesh", scr = t.closest(".fm-focusscreen") || box;
      const v = (n) => scr.querySelector(`[name=${n}]`)?.value?.trim() || "";
      const grow = (r, fn) => { const g = { ...(r.growing || {}) }; g[M.next] = fn({ plans: [], issues: [], ...(g[M.next] || {}) }); return { ...r, growing: g }; };
      const done = (msg) => { F.usFocus = null; F.valDraft = F.compDraft = null; if (msg) flash(msg); };
      if (act === "savevalues") { const picks = F.valDraft || []; done(`Saved. ${C.name(other)} won't see them until you've both picked.`); return save("rel", (r) => ({ ...r, valuePicks: { ...(r.valuePicks || {}), [me]: picks } }), "value picks"); }
      if (act === "savecompass") { const d = F.compDraft; readCompass(root, d); const vals = d.values.filter((x) => x.name); if (!vals.length) return; done("Your family compass is saved."); return save("rel", (r) => ({ ...r, compass: { mission: d.mission.trim(), values: vals.map((x) => ({ name: x.name, looksLike: (x.looksLike || "").trim() })), setAt: today } }), "family compass"); }
      if (act === "answerq") { const text = v("answer"); if (!text) return; done(`Saved. It unlocks when ${C.name(other)} answers too.`);
        return save("rel", (r) => { const qs = r.questions || [], cur = qs.find((q) => q.week === M.next) || { week: M.next, text: qFor(M.next), answers: {} };
          const upd = { ...cur, answers: { ...(cur.answers || {}), [me]: { text, at: new Date().toISOString() } } };
          return { ...r, questions: [...qs.filter((q) => q.week !== M.next), upd] }; }, "question of the week"); }
      if (act === "revealq") return save("rel", (r) => ({ ...r, questions: (r.questions || []).map((q) => (q.week === M.next ? { ...q, revealed: true, revealedAt: today } : q)) }), "read the week's answers");
      if (act === "savethanks") { const text = v("text"); if (!text) return; const to = F.thanksTo || other; done("Thank you saved."); return save("rel", (r) => ({ ...r, appreciation: [...(r.appreciation || []), { id: newId(), date: today, from: me, to, text }] }), "appreciation"); }
      if (act === "savemeeting" || act === "addplan" || act === "raiseissue") {
        const issue = act === "raiseissue" || (act === "savemeeting" && (F.meetKind || "plan") === "issue");
        if (issue) { const text = v("issue"); if (!text) return; done(`Saved for ${TALK}.`); return save("rel", (r) => grow(r, (g) => ({ ...g, issues: [...g.issues, { id: newId(), by: me, date: today, text }] })), "growing together: on my mind"); }
        const what = v("what"); if (!what) return; const kind = act === "addplan" ? v("kind") || "us" : F.planKind || "us"; done(`Saved for ${TALK}.`);
        return save("rel", (r) => grow(r, (g) => ({ ...g, plans: [...g.plans, { id: newId(), by: me, kind, what, when: v("when") }] })), "growing together: plan");
      }
      if (act === "delgrowing") return save("rel", (r) => grow(r, (g) => ({ ...g, [t.dataset.list]: (g[t.dataset.list] || []).filter((x) => x.id !== t.dataset.id) })), "growing together: removed");
      if (act === "keptritual") return save("rel", (r) => { const log = { ...(r.ritualLog || {}) }, wk = C.week, cur = log[wk] || []; log[wk] = cur.includes(t.dataset.id) ? cur.filter((x) => x !== t.dataset.id) : [...cur, t.dataset.id]; return { ...r, ritualLog: log }; }, "ritual");
      if (act === "addritual") { const text = val(box, "ritual"); if (!text) return; return save("rel", (r) => ({ ...r, rituals: [...(r.rituals || []), { id: newId(), text, every: val(box, "every") || "weekly" }] }), "ritual added"); }
    }
    if (act === "talknotes") { F.tab = "hq"; draw(); setTimeout(() => root.ownerDocument.querySelector(".fm-notes")?.scrollIntoView({ behavior: "smooth" }), 50); return; }
    if (act === "pyfrange") { F[t.dataset.scope === "navya" ? "nvRange" : "pyfRange"] = t.dataset.range; return draw(); }
    if (act === "opennavya") { ctx.S.view = "navya"; return ctx.renderApp(); }
    if (act === "draftread") return startRun("read", sundayOf(today));
    if (act === "syncmoney") return startRun("finance");
    if (act === "approveread") { await ctx.store.update(`review/${t.dataset.week}.json`, null, (r) => withSnapshot(t.dataset.week)({ ...r, status: "approved", approvedAt: new Date().toISOString() }), `family: read ${t.dataset.week} approved`); return draw(); }
    if (act === "editreview") { F.notesEdit = t.dataset.week; F.logEdit = null; return draw(); }
    if (act === "editlog") { F.logEdit = t.dataset.id; F.notesEdit = null; return draw(); }
    if (act === "cancel") { const back = F.pick?.fromLearning; F.notesEdit = F.logEdit = F.growthEdit = F.reflectEdit = F.discussing = null; F.pick = null; F.growFocus = null; return back ? backToLearning() : draw(); }
    if (["savereview", "addlog", "savelog", "dellog"].includes(act)) {
      const b = t.closest(".fm-logadd, li, .fm-note") || root, v = (s) => b.querySelector(s)?.value?.trim() || "";
      const tag = b.querySelector(".fm-tags [aria-pressed=true]")?.dataset.tag || null;
      let mutate;
      if (act === "savereview") { const discussed = v("[data-notes=discussed]"), changes = (b.querySelector("[data-notes=changes]")?.value || "").split("\n").map((x) => x.trim()).filter(Boolean); mutate = (n) => ({ ...n, discussed, changes, updatedAt: new Date().toISOString() }); }
      else if (act === "addlog") { const text = v("[data-log=text]"); if (!text) return; mutate = (n) => ({ ...n, log: [...(n.log || []), { id: newId(), date: today, by: F.me, text, tag }] }); }
      else if (act === "savelog") { const text = v("[data-logedit=text]"); if (!text) return; mutate = (n) => ({ ...n, log: (n.log || []).map((x) => (x.id === t.dataset.id ? { ...x, text, tag } : x)) }); }
      else mutate = (n) => ({ ...n, log: (n.log || []).filter((x) => x.id !== t.dataset.id) });
      t.disabled = true; F.notesEdit = F.logEdit = null;
      await ctx.store.update(`review/${t.dataset.week}.json`, reviewDefault(t.dataset.week), (r) => withSnapshot(t.dataset.week)({ ...r, notes: mutate(r.notes || {}) }), `family: week ${t.dataset.week} notes`);
      flash(act === "dellog" ? "Note deleted." : "Notes saved."); return draw();
    }
    // ── money
    if (act === "oneoff") { const { id, d } = t.dataset; flash(d === "include" ? "Included in income, spending and savings." : "Left out of the numbers.");
      return save("config", (c) => ({ ...c, finance: { ...(c.finance || {}), oneOffs: { ...(c.finance?.oneOffs || {}), [id]: d } } }), `one-off ${d === "include" ? "included" : "left out"}`); }
    if (act === "savewatch") return save("config", (c) => ({ ...c, finance: { ...(c.finance || {}), watch: val(box, "watch").split(",").map((x) => x.trim()).filter(Boolean) } }), "watched categories");
    // ── us
    if (act === "addtogether") { const what = val(box, "what"); if (!what) return; return save("rel", (r) => ({ ...r, together: [...(r.together || []), { id: newId(), date: val(box, "date") || today, kind: val(box, "kind") || "us", what }] }), "time together"); }
    if (act === "addappreciation") { const text = val(box, "text"); if (!text) return; return save("rel", (r) => ({ ...r, appreciation: [...(r.appreciation || []), { id: newId(), date: today, from: F.me, to: val(box, "to"), text }] }), "appreciation"); }
    if (act === "addgoal") { const text = val(box, "text"); if (!text) return; return save("rel", (r) => ({ ...r, goals: [...(r.goals || []), { id: newId(), text, added: today }] }), "relationship goal"); }
    if (act === "addlearning") { const text = val(box, "text"); if (!text) return; return save("rel", (r) => ({ ...r, learnings: [...(r.learnings || []), { id: newId(), date: today, source: val(box, "source"), text }] }), "learning"); }
    if (act === "addperson") { const name = val(box, "name"), bd = val(box, "birthday"); if (!name) return; if (bd && !/^\d{2}-\d{2}$/.test(bd)) return flash("Birthday as MM-DD, e.g. 03-14.", true); return save("rel", (r) => ({ ...r, people: [...(r.people || []), { id: newId(), name, relation: val(box, "relation"), ...(bd ? { birthday: bd } : {}) }] }), "person"); }
    if (act === "contacted") return save("rel", (r) => ({ ...r, people: r.people.map((p) => (p.id === t.dataset.id ? { ...p, lastContact: today } : p)) }), "in touch");
    if (act === "del") return save(t.dataset.file, (r) => ({ ...r, [t.dataset.list]: (r[t.dataset.list] || []).filter((x) => x.id !== t.dataset.id) }), `removed from ${t.dataset.list}`);
    // ── health
    if (act === "savehealth") {
      const num = (n) => { const x = val(box, n); return x === "" ? null : +x; };
      const scale = (n) => +(box.querySelector(`[data-field=${n}] [aria-pressed=true]`)?.dataset.val || 0) || null;
      const entry = { weekStart: C.week, person: t.dataset.person, sleepHours: num("sleepHours"), exerciseDays: num("exerciseDays"), eating: scale("eating"), energy: scale("energy"), ...(num("weight") != null ? { weight: num("weight") } : {}), ...(val(box, "note") ? { note: val(box, "note") } : {}) };
      await save("health", (h) => ({ ...h, entries: [...(h.entries || []).filter((x) => !(x.weekStart === entry.weekStart && x.person === entry.person)), entry] }), `health ${entry.person}`);
      return flash("Saved.");
    }
    // ── kids
    if (act === "namekid") { const name = val(t.closest(".fam-form"), "kidname"); if (!name) return; return save("config", (c) => ({ ...c, kids: c.kids.map((k) => (k.id === kid ? { ...k, name } : k)) }), "kid's name"); }
    // ── Sunday's walk-through: Next saves the step you're on, then moves on
    if (act === "walkstart") { F.walk = walkSteps(D, C)[0][0]; F.ktDraft = F.talkDraft = null; F.growId = null; F.thFrom = F.me; F.kHalf = "g"; F.planDay = null; window.scrollTo(0, 0); return draw(); }
    if (act === "thfrom") { F.thFrom = t.dataset.p; return draw(); }
    if (act === "enteradd") { const ta = t.closest(".fm-entry")?.querySelector("textarea[data-enter]"); if (ta?.value.trim()) return addEntries([ta]); ta?.focus(); return; }
    if (act === "khalf") { F.kHalf = t.dataset.v; return draw(); }
    if (act === "usesay" || act === "useopen") { const sec = t.closest(".fm-kidtalk"), box = sec.querySelector(`[data-kt=${act === "usesay" ? "callOut" : "opener"}]`);
      box.value = t.textContent; autoGrow(box); t.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("used", b === t)); return; }
    if (act === "kdraft") { readKidTalk(); const note = t.dataset.note, who = t.dataset.kid; return startRun("kids", `${C.week} kids${who ? ` ${who}` : ""}${note ? `: ${note}` : ""}`); }
    if (act === "kcopy") { readKidTalk(); const d = F.ktDraft?.[t.dataset.kid], cw = coachKidTalk(D, meetDates(D, today))?.kids?.[t.dataset.kid]?.workOn; if (!d) return;
      const text = [d.opener.trim() && `Open with: ${d.opener.trim()}`, d.script.length && d.script.map((x, i) => `${i + 1}. ${x.step}: ${x.say.trim()}`).join("\n"), cw?.avoid && `Avoid: ${cw.avoid}`, d.plan.trim() && `Our plan: ${d.plan.trim()}`].filter(Boolean).join("\n\n");
      try { await navigator.clipboard.writeText(text); flash("Copied."); } catch { flash("Couldn't copy on this device.", true); } return; }
    if (act === "kobsdel") { const who = t.dataset.kid; return save("kids", (k) => { k[who].observations = (k[who].observations || []).filter((o) => o.id !== t.dataset.id); return k; }, `${who} observation removed`); }
    if (act === "plday") { F.planDay = t.dataset.d; draw(); root.ownerDocument.querySelector(".fm-pladd textarea")?.focus(); return; }
    if (act === "plfor") { F.plFor = t.dataset.k; t.closest("[role=group]").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === t))); return; }
    if (act === "plidea") { const i = root.querySelector(".fm-pladd [name=plwhat]"); i.value = t.dataset.v; autoGrow(i); i.focus(); return; }
    if (act === "plics") {
      const M = meetDates(D, today), days = Array.from({ length: 7 }, (_, j) => addDays(M.next, j + 1));
      const acts = (D.home?.activities || []).filter((a) => a.status === "planned" && a.date && days.includes(a.date) && !a.calendarAt);
      if (!acts.length) return flash("Everything planned this week is already on the calendar.");
      const url = URL.createObjectURL(new Blob([weekIcs(acts, C)], { type: "text/calendar;charset=utf-8" })), a = document.createElement("a");
      a.href = url; a.download = `family-week-${days[0]}.ics`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
      flash(`${acts.length} activit${acts.length === 1 ? "y" : "ies"} in the file. Open it to add ${acts.length === 1 ? "it" : "them"} to Outlook.`);
      const ids = new Set(acts.map((x) => x.id)), at = new Date().toISOString();
      return save("home", (h) => ({ ...h, activities: (h.activities || []).map((x) => (ids.has(x.id) ? { ...x, calendarAt: at } : x)) }), "week added to Outlook"); }
    if (act === "walkexit") { readKidTalk(); const kd = F.walk === "kids" ? F.ktDraft : null; F.walk = null; F.ktDraft = F.talkDraft = null; if (kd) return saveKidTalk(kd, meetDates(D, today)); return draw(); }
    if (act === "walknext" || act === "walkprev") {
      const steps = walkSteps(D, C), i = Math.max(0, steps.findIndex((x) => x[0] === F.walk)), cur = steps[i][0], M = meetDates(D, today);
      const fwd = act === "walknext", finish = fwd && i === steps.length - 1;
      let notes = null;
      if (cur === "wrap") { const v = (k) => root.ownerDocument.querySelector(`.fm-walk [data-notes=${k}]`)?.value || ""; notes = { changes: v("changes").split("\n").map((x) => x.trim()).filter(Boolean), discussed: v("discussed").trim() }; }
      const isKid = cur === "kids";
      if (isKid) readKidTalk();
      // Anything typed but not added yet (a thank-you, a win, the week's plan) is added on the way.
      const pending = [...root.ownerDocument.querySelectorAll(".fm-walk textarea[data-enter]")].filter((x) => x.value.trim());
      if (pending.length) await addEntries(pending);
      if (cur === "growth") readTalk(root);
      const kd = isKid ? F.ktDraft : null, gd = cur === "growth" ? F.talkDraft : null, gid = F.growId;
      F.walk = finish ? null : steps[Math.min(steps.length - 1, Math.max(0, i + (fwd ? 1 : -1)))][0];
      if (isKid) F.ktDraft = null;
      if (cur === "growth") { F.talkDraft = null; F.growId = null; }
      window.scrollTo(0, 0);
      if (kd) await saveKidTalk(kd, M);
      if (gd && gid && (gd.takeaway.trim() || gd.what.trim())) {
        const what = gd.what.trim();
        await save("growth", (gr) => ({ ...gr, items: (gr.items || []).map((x) => { if (x.id !== gid) return x; const n = { ...x, status: "discussed", discussedAt: today, takeaway: gd.takeaway.trim(), values: gd.values };
          if (!n.takeaway) delete n.takeaway; if (what) n.experiment = { what, from: today, until: addDays(today, +gd.days) }; return n; }) }), "talked about an idea");
      }
      if (notes) { await ctx.store.update(`review/${C.week}.json`, reviewDefault(C.week), (r) => withSnapshot(C.week)({ ...r, notes: { ...(r.notes || {}), ...notes, updatedAt: new Date().toISOString() } }), `family: ${TALK} ${C.week}`); }
      if (finish) flash(`${TALK} saved. See you next week.`);
      return draw();
    }
    if (act === "kidfocus") { const first = C.kids.find((k) => !k.unnamed); if (!first) return flash("Add the kids' names first.", true);
      F.kidFocus = t.dataset.f; F.kidId = t.dataset.kid || first.id; F.kn = { kid: t.dataset.kid || first.id, type: t.dataset.type || "encourage", trait: null, note: "" }; F.hopeDraft = F.ktDraft = null; window.scrollTo(0, 0); return draw(); }
    if (act === "kidback") { F.kidFocus = null; F.hopeDraft = F.ktDraft = null; return draw(); }
    if (act === "knset") { const n = F.kn; n.note = root.ownerDocument.querySelector(".fm-focusscreen [name=note]")?.value || ""; const { k, v } = t.dataset;
      if (k === "trait") n.trait = n.trait === v ? null : v; else { n[k] = v; if (k === "kid") n.trait = null; } return draw(); }
    if (act === "savenotice") { const n = F.kn, note = root.ownerDocument.querySelector(".fm-focusscreen [name=note]")?.value?.trim() || "";
      if (!note && !n.trait) return flash("Choose a value or write what you saw.", true);
      const who = n.kid; F.kidFocus = null; flash(n.type === "encourage" ? `Glow saved for ${C.name(who)}.` : `Saved. You'll look at it together at ${TALK}.`);
      return save("kids", (k) => { k[who] = k[who] || { appointments: [], goals: [], observations: [] }; k[who].observations = [...(k[who].observations || []), { id: newId(), date: today, by: F.me, trait: n.trait || "", type: n.type, note }]; return k; }, `${who} ${GLOW[n.type].toLowerCase()}`); }
    if (act === "hopepick") { const v = t.dataset.v, d = F.hopeDraft || []; if (!d.includes(v) && d.length >= 3) { flash("Three is the most. Tap one to swap it out."); return; } F.hopeDraft = d.includes(v) ? d.filter((x) => x !== v) : [...d, v]; return draw(); }
    if (act === "savehopes") { const who = F.kidId, h = F.hopeDraft || []; F.kidFocus = null; F.hopeDraft = null; flash("Saved.");
      return save("kids", (k) => { k[who] = { appointments: [], goals: [], observations: [], ...(k[who] || {}), hopes: h }; return k; }, `${who} values to focus on`); }
    if (act === "ktresult") { readKidTalk(root); const { kid: who, w, r } = t.dataset;
      return save("kids", (k) => { const T = { ...(k[who].talks || {}) }; T[w] = { ...T[w], result: T[w].result === r ? undefined : r }; if (!T[w].result) delete T[w].result; k[who].talks = T; return k; }, `${who} follow-up`); }
    if (act === "savekidtalk") { readKidTalk(root); const M = meetDates(D, today), dr = F.ktDraft || {}; F.kidFocus = null; F.ktDraft = null; flash(`Saved for ${TALK}.`); return saveKidTalk(dr, M); }
    if (act === "delobs") return save("kids", (k) => { ensureKid(k).observations = k[kid].observations.filter((o) => o.id !== t.dataset.id); return k; }, `${kid} observation removed`);
    // ── growth
    if (act === "newgrowth") { F.growthEdit = "new"; F.pick = {}; return draw(); }
    if (act === "editgrowth") { F.growthEdit = t.dataset.id; return draw(); }
    if (act === "opengrowth") { F.openGrowth = F.openGrowth === t.dataset.id ? null : t.dataset.id; return draw(); }
    if (act === "loadsources") { F.pick = { ...(F.pick || {}), loading: true }; draw(); const sources = await ctx.store.learningSources(); F.pick = { ...F.pick, loading: false, sources }; if (!sources.length) flash("Couldn't open your Learning library from this device.", true); return draw(); }
    if (act === "picksnip") {
      const x = F.pick.snippets[+t.dataset.i], b = t.closest(".fm-share"), keep = (k) => b.querySelector(`[data-g=${k}]`)?.value || "";
      const cur = keep("idea").trim();
      F.pick = { ...F.pick, title: keep("title"), idea: cur ? `${cur}\n\n${x.text}` : x.text };
      return draw();
    }
    if (act === "savegrowth") {
      const b = t.closest(".fm-share"), v = (k) => b.querySelector(`[data-g=${k}]`)?.value?.trim() || "";
      const title = v("title"), idea = v("idea");
      if (!title || !idea) return flash("Add a short title and the idea.", true);
      const fields = { title, idea, why: v("why"), questions: v("questions").split("\n").map((x) => x.trim()).filter(Boolean),
        source: { kind: v("kind") || "thought", ...(v("sourcename") ? { name: v("sourcename") } : {}), ...(v("author") ? { author: v("author") } : {}), ...(F.pick?.src && t.dataset.id === "new" ? { ref: F.pick.src.id } : {}) } };
      const vals = [...b.querySelectorAll("[data-act=sharevalue][aria-pressed=true]")].map((x) => x.dataset.v); if (b.querySelector("[data-act=sharevalue]")) fields.values = vals;
      const id = t.dataset.id, fromLearning = !!F.pick?.fromLearning, newIdea = id === "new", nid = newId(), ask = newIdea && !fields.questions.length;
      F.growthEdit = null; F.pick = null; F.growFocus = null;
      const item = { id: nid, date: today, from: F.me, ...fields, status: "open", reflections: [], ...(ask ? { questionsPending: true } : {}) };
      // No questions? Claude suggests a few (the routine, Mode G); they show to the sharer first.
      const askClaude = async () => { if (!ask) return; try { await fireRoutine(`family growth ${nid}`); } catch (e) { flash(e instanceof RoutineError ? `Shared. Claude couldn't suggest questions: ${e.message}` : "Shared. Claude couldn't suggest questions right now.", true); } };
      if (fromLearning) { await ctx.store.update(FILES.growth[0], FILES.growth[1], (gr) => ({ ...gr, items: [...(gr.items || []), item] }), "family: shared an idea"); await askClaude(); return backToLearning(`Shared with ${C.name(F.me === "lokesh" ? "archana" : "lokesh")}. It's in Family → Growth.`); }
      await save("growth", (gr) => ({ ...gr, items: newIdea ? [...(gr.items || []), item] : (gr.items || []).map((x) => { if (x.id !== id) return x; const n = { ...x, ...fields }; if (x.questionsBy === "claude") { delete n.questionsBy; delete n.questionsOk; } return n; }) }), newIdea ? "shared an idea" : "idea edited");
      if (ask) { flash("Shared. Claude is suggesting a few questions; they'll show here for you to keep or change."); await askClaude(); }
      return;
    }
    if (act === "delgrowth") return save("growth", (gr) => ({ ...gr, items: (gr.items || []).filter((x) => x.id !== t.dataset.id) }), "idea removed");
    if (act === "growfocus") { F.growFocus = t.dataset.f; F.growId = t.dataset.id || null; F.talkDraft = F.goalDraft = null; F.feel = null; window.scrollTo(0, 0); return draw(); }
    if (act === "growback") { F.growFocus = null; F.talkDraft = F.goalDraft = null; F.feel = null; return draw(); }
    if (act === "growyear") { F.growYear = t.dataset.y; return draw(); }
    const scr = root.ownerDocument.querySelector(".fm-focusscreen"), sv = (n) => scr?.querySelector(`[name=${n}]`)?.value?.trim() || "";
    const gdone = (msg) => { F.growFocus = null; F.talkDraft = F.goalDraft = null; F.feel = null; if (msg) flash(msg); };
    const setItem = (id, fn, msg) => save("growth", (gr) => ({ ...gr, items: (gr.items || []).map((x) => (x.id === id ? fn(x) : x)) }), msg);
    const setGoal = (id, fn, msg) => save("growth", (gr) => ({ ...gr, goals: (gr.goals || []).map((x) => (x.id === id ? fn(x) : x)) }), msg);
    if (act === "savereflect") { const text = sv("reflection"); if (!text) return; gdone("Reflection saved.");
      return setItem(t.dataset.id, (x) => ({ ...x, reflections: [...(x.reflections || []).filter((r) => r.by !== F.me), { id: newId(), by: F.me, date: today, text }] }), "reflection"); }
    if (act === "talkdays") { readTalk(root); F.talkDraft.days = t.dataset.k; return draw(); }
    if (act === "talkvalue") { readTalk(root); const d = F.talkDraft, v = t.dataset.v; d.values = d.values.includes(v) ? d.values.filter((x) => x !== v) : [...d.values, v]; return draw(); }
    if (act === "savetalk") { readTalk(root); const d = F.talkDraft, what = d.what.trim(); gdone(what ? `Saved. You'll check in on it at ${TALK} in ${CHECK_IN.find(([k]) => k === d.days)[1]}.` : "Saved.");
      return setItem(t.dataset.id, (x) => { const n = { ...x, status: "discussed", discussedAt: today, takeaway: d.takeaway.trim(), values: d.values };
        if (!n.takeaway) delete n.takeaway; if (what) n.experiment = { what, from: today, until: addDays(today, +d.days) }; else delete n.experiment; return n; }, "talked about an idea"); }
    if (act === "exresult") { const r = t.dataset.r; flash(r === "keep" ? "Kept. It's part of how you live now." : r === "change" ? "Noted. Share a new version as an idea when you're ready." : "Dropped. Trying was the point.");
      return setItem(t.dataset.id, (x) => ({ ...x, experiment: { ...x.experiment, result: r, resultAt: today } }), "experiment check-in"); }
    if (act === "qok") return setItem(t.dataset.id, (x) => ({ ...x, questionsOk: true }), "kept Claude's questions");
    if (act === "sharevalue") { t.setAttribute("aria-pressed", String(t.getAttribute("aria-pressed") !== "true")); return; }
    if (act === "goalvalue") { F.goalDraft = { ...F.goalDraft, text: sv("goaltext"), value: F.goalDraft?.value === t.dataset.v ? "" : t.dataset.v }; return draw(); }
    if (act === "savegoal") { const text = sv("goaltext"); if (!text) return flash("What's the one thing?", true); const value = F.goalDraft?.value || ""; gdone(`Saved. ${C.name(F.me === "lokesh" ? "archana" : "lokesh")} can see it now.`);
      return save("growth", (gr) => ({ ...gr, goals: [...(gr.goals || []), { id: newId(), person: F.me, text, ...(value ? { value } : {}), started: today, status: "active", sightings: [], checkins: [] }] }), "a goal I'm working on"); }
    if (act === "goalfeel") { const note = sv("ciNote"); F.feel = t.dataset.k; draw(); const n = root.ownerDocument.querySelector("[name=ciNote]"); if (n) n.value = note; return; }
    if (act === "savecheckin") { const m = today.slice(0, 7), feel = F.feel, note = sv("ciNote"); if (!feel) return; gdone("Checked in.");
      return setGoal(t.dataset.id, (x) => ({ ...x, checkins: [...(x.checkins || []).filter((c) => c.month !== m), { month: m, date: today, feel, ...(note ? { note } : {}) }] }), "goal check-in"); }
    if (act === "savesaw") { const text = sv("sawText"); if (!text) return; gdone("Saved. They'll see you noticed.");
      return setGoal(t.dataset.id, (x) => ({ ...x, sightings: [...(x.sightings || []), { id: newId(), by: F.me, date: today, text }] }), "saw it"); }
    if (act === "goalstatus2") { const st = t.dataset.s; flash(st === "done" ? "Well done. It moves to your year." : "Set aside.");
      return setGoal(t.dataset.id, (x) => ({ ...x, status: st, endedAt: today }), st === "done" ? "goal reached" : "goal set aside"); }
    // ── home
    if (act === "actfor") { t.closest("[role=group]").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === t))); return; }
    if (act === "actidea") { const i = root.querySelector("#actadd [name=awhat]"); i.value = t.dataset.v; i.focus(); return; }
    if (act === "actday") { t.closest("[role=group]").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === t))); root.querySelector("[data-pickdate]").hidden = t.dataset.k !== "pick"; F.actDay = t.dataset.k; return; }
    if (act === "actadd" || act === "actsave") {
      const a = readAct(root, today); if (!a.what) return flash("What's the activity?", true); if (a.pickedNoDate) return flash("Pick a date, or choose Someday.", true);
      const fields = { what: a.what, ...(a.date ? { date: a.date } : {}), ...(a.time ? { time: a.time } : {}), ...(a.where ? { where: a.where } : {}), ...(a.for !== "family" ? { for: a.for } : {}) };
      if (act === "actsave") { const id = t.dataset.id; F.actEdit = null; F.actPick = false; flash("Saved.");
        return save("home", (h) => ({ ...h, activities: (h.activities || []).map((x) => { if (x.id !== id) return x; const { date, time, where, for: _f, ...rest } = x; const moved = (date || "") !== (fields.date || "") || (time || "") !== (fields.time || ""); const n = { ...rest, ...fields }; if (moved) delete n.calendarAt; return n; }) }), "family activity changed"); }
      F.actDay = null; flash(a.date ? `Added for ${dayLabel(a.date)}. Tap “Add to Outlook” to put it on the calendar.` : "Added to someday ideas.");
      return save("home", (h) => ({ ...h, activities: [...(h.activities || []), { id: newId(), ...fields, status: "planned", by: F.me, added: today }] }), "family activity"); }
    if (act === "actcal") { const id = t.dataset.id; setTimeout(() => save("home", (h) => ({ ...h, activities: (h.activities || []).map((x) => (x.id === id ? { ...x, calendarAt: new Date().toISOString() } : x)) }), "added to Outlook"), 0); return; }
    const setAct = (id, fn, msg) => save("home", (h) => ({ ...h, activities: (h.activities || []).map((x) => (x.id === id ? fn(x) : x)) }), msg);
    if (act === "actdone") { flash("Done. Nice one."); return setAct(t.dataset.id, (x) => ({ ...x, status: "done", doneAt: today }), "family activity done"); }
    if (act === "actskip") return setAct(t.dataset.id, (x) => ({ ...x, status: "skipped", doneAt: today }), "family activity didn't happen");
    if (act === "actundo") return setAct(t.dataset.id, (x) => { const { doneAt, ...r } = x; return { ...r, status: "planned" }; }, "family activity back to planned");
    if (act === "actedit" || act === "actschedule") { F.actEdit = t.dataset.id; F.actPick = act === "actschedule"; draw(); root.ownerDocument.querySelector("#actadd")?.scrollIntoView({ behavior: "smooth" }); return; }
    if (act === "acteditcancel") { F.actEdit = null; F.actPick = false; return draw(); }
    if (act === "actdel") { F.actEdit = null; flash("Removed."); return save("home", (h) => ({ ...h, activities: (h.activities || []).filter((x) => x.id !== t.dataset.id) }), "family activity removed"); }
  });
}
