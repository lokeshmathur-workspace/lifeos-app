// Career tab — runs Lokesh's career plan (career/ in the Claude repo) inside Life OS.
// Owner device only (partner, family and kid modes hide unknown tabs). Build brief:
// career/docs/LIFEOS-BRIEF.md; data shapes and write rules: career/docs/SCHEMA.md.
//
// One copy of every action: plan.json holds it; once an action is a Life OS master task
// (same id) the master list is authoritative for its status and recompute mirrors it back.
//
// Layout ("This week first"): a short header with the next gate, the coach's proposals as
// an inbox bar on every step, then three steps that each answer one question:
//   ① Plan       — where am I going? quarter roadmap, actions by month, signals, habits
//   ② This week  — what do I do now? due in 7 days (tick, → Today, edit), tracks, people,
//                  signals, outside profile
//   ③ Review     — how did the week go? a five-card walk-through: wins, slipped, people,
//                  coach, next week
import { todayISO, shortDate, prettyDate, localStamp, addDays, mondayOf, dayKeyOf, dayOfWeekName } from "../dateutil.js";
import { flash } from "../flash.js";
import { setTaskStatus, addTasks } from "../tasks.js";
import { fireRoutine, RoutineError } from "../learning/routine.js";
import { quarterOf, careerSummary, applyOps, describeOp, bumpVersion, isOpenAction, daysBetween } from "./sync.js";
import { buildSections, copyRichText } from "../export.js";

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (iso) => (iso ? shortDate(iso) : "—");
const STATUS_WORD = { not_started: "Not started", in_progress: "In progress", done: "Done", dropped: "Dropped", missed: "Missed" };
const CADENCES = ["weekly", "monthly", "quarterly", "yearly"];
const RUN_KEY = "career.run", RUN_TTL = 20 * 60 * 1000;
const TRACK_COLOR = { proof: "#E8551F", leadership: "#C2410C", learning: "#2B8FB6", brand: "#B65FCF", network_inside: "#2BB673", network_outside: "#1E9E7A", giving_back: "#D9A21B", board_path: "#8A7550", wellbeing: "#E63946" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WALK = ["Wins", "Slipped", "People", "Coach", "Next week"];

const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

let ctx = null; // { cs, store, S, renderApp, tracks }
let pollTimer = null;

export async function renderCareerView(careerStore, S, renderApp) {
  const main = document.getElementById("main");
  if (!careerStore) { main.innerHTML = `<p class="empty">The Career tab needs the Claude repo token.</p>`; return; }
  ctx = { cs: careerStore, store: S.store, S, renderApp };
  if (!main.querySelector(".career")) main.innerHTML = `<p class="empty">Loading…</p>`;
  let data, master;
  try {
    [data, master] = await Promise.all([careerStore.load(), S.store.getTasks()]);
  } catch (e) {
    main.innerHTML = `<p class="empty">Couldn't load the career plan: ${esc(e.message)}</p>`;
    return;
  }
  if (S.view !== "career") return;
  if (!data.plan) { main.innerHTML = `<p class="empty">No career plan yet — <code>career/state/plan.json</code> isn't in the repo.</p>`; return; }
  ctx.tracks = Object.fromEntries((data.plan.tracks || []).map((t) => [t.key, t.name]));
  const y = window.scrollY;
  main.innerHTML = careerHtml(data, master.tasks || []);
  if (main.dataset.careerDrawn) window.scrollTo(0, y); // redraws keep your place
  main.dataset.careerDrawn = "1";
  wire(data, master.tasks || []);
  startPolling();
}

/* ─── shared pieces ─────────────────────────────────────── */

const dot = (track) => `<i class="cx-dot" style="background:${TRACK_COLOR[track] || "var(--muted)"}"></i>`;
const trackTag = (track) => `<span class="cx-trk">${dot(track)}${esc(ctx.tracks?.[track] || track)}</span>`;
const byDue = (a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0);
const live = (plan) => (plan.actions || []).filter((a) => a.status !== "dropped");

// One action, everywhere in the tab: a checkbox (done / not done), the title, its track,
// and quiet links — → Today (or + Next week) and Edit. Overdue dates turn red.
function actionRow(a, { taskIds, today, send = "today" }) {
  const S = ctx.S, done = a.status === "done", late = isOpenAction(a) && a.due < today, inLife = taskIds.has(a.id);
  const sendBtn = done || inLife ? "" : send === "today" ? ` · <button class="cx-link" data-act="today" data-id="${esc(a.id)}">→ Today</button>`
    : send === "nextweek" ? ` · <button class="cx-link" data-act="nextweek" data-id="${esc(a.id)}">+ Next week</button>` : "";
  return `<div class="cx-row${a.gate ? " gate" : ""}${done ? " done" : ""}" data-id="${esc(a.id)}">
      <input type="checkbox" class="cx-chk" data-act="toggle" data-id="${esc(a.id)}" ${done ? "checked" : ""} aria-label="Done">
      <div class="cx-tx"><span class="t">${a.gate ? `<b class="cx-gate">Gate</b> ` : ""}${esc(a.title)}</span>
        <span class="meta">${trackTag(a.track)}${a.status === "in_progress" ? ` · <b class="cx-ip">in progress</b>` : ""}${inLife && !done ? " · in Life OS" : ""}${sendBtn} · <button class="cx-link" data-act="edit" data-id="${esc(a.id)}">Edit</button></span>
        ${a.notes ? `<span class="cx-notes">${esc(a.notes)}</span>` : ""}</div>
      <span class="cx-due${late ? " late" : ""}">${late ? `${daysBetween(a.due, today)}d overdue` : esc(fmt(a.due))}</span>
    </div>${S.crEdit === a.id ? editHtml(a) : ""}`;
}

function editHtml(a) {
  return `<div class="cx-edit" id="cxedit" data-id="${esc(a.id)}">
    <label class="fld"><span>Wording</span><input name="title" value="${esc(a.title)}"></label>
    <label class="fld"><span>Due</span><input type="date" name="due" value="${esc(a.due)}"></label>
    <label class="fld"><span>Notes</span><textarea name="notes" rows="2">${esc(a.notes || "")}</textarea></label>
    <label class="fld"><span>Why (optional, one line — your coach reads it, so a new date counts as a decision, not a slip)</span><input name="why" placeholder="e.g. Manager is out the week of Dec 7"></label>
    <div class="btnrow"><button class="btn sm pri" data-act="saveedit" data-id="${esc(a.id)}">Save</button><button class="btn sm" data-act="canceledit">Cancel</button></div>
  </div>`;
}

/* ─── page ─────────────────────────────────────────────── */

function careerHtml(d, tasks) {
  const today = todayISO(), plan = d.plan, sum = careerSummary(plan, d.proposals, today), S = ctx.S;
  const taskIds = new Set(tasks.map((t) => t.id));
  const gate = sum.nextGate;
  const weekList = thisWeek(plan, today);
  if (!S.careerStep) S.careerStep = dayOfWeekName(today) === "Sunday" ? "review" : "going";
  const step = S.careerStep;
  const r = { taskIds, today };
  return `<div class="career cx">
    <header class="cx-head">
      <div class="cx-ht">
        <span class="sub">Career · plan v${esc(plan.meta?.planVersion || "—")}</span>
        <h1 class="serif">${esc(plan.northStar?.title || plan.northStar?.now || "Career")}</h1>
        <p class="cx-nm">${plan.northStar?.title && plan.northStar?.now ? `Next milestone <b>${esc(plan.northStar.now)}</b> · ` : ""}Target role <b>${esc(plan.targetRole?.primary || "—")}</b></p>
      </div>
      ${gate ? `<div class="cx-gatepill"><span class="k">Next gate · ${gate.daysLeft < 0 ? `${-gate.daysLeft} days overdue` : gate.daysLeft === 0 ? "today" : `${gate.daysLeft} day${gate.daysLeft === 1 ? "" : "s"}`}</span><b>${esc(gate.title)}</b><span class="gd">${esc(fmt(gate.due))}</span></div>` : ""}
    </header>
    <nav class="cx-steps" aria-label="Steps">
      ${[["plan", "① Plan", "roadmap"], ["going", "② This week", `${weekList.open.length} due`], ["review", "③ Review", "weekly"]]
        .map(([k, l, n]) => `<button type="button" data-step="${k}" class="${k === step ? "on" : ""}" aria-current="${k === step ? "step" : "false"}">${l}<small>${esc(n)}</small></button>`).join("")}
    </nav>
    ${inboxHtml(d)}
    <div class="cx-body">${step === "plan" ? planStep(d, r) : step === "review" ? reviewStep(d, r) : goingStep(d, r, sum, weekList)}</div>
  </div>`;
}

// The coach's proposals: a bar on every step; "Review them" opens the cards under it.
function inboxHtml(d) {
  const pending = (d.proposals?.proposals || []).filter((p) => p.status === "pending");
  if (!pending.length) return "";
  const S = ctx.S, open = !!S.crInbox;
  return `<div class="cx-inbox"><span class="ib">${pending.length}</span><span class="it"><b>Your coach suggests ${pending.length} change${pending.length === 1 ? "" : "s"}</b> — ${pending.slice(0, 2).map((p) => esc(p.title)).join("; ")}${pending.length > 2 ? "; …" : ""}</span><button class="cx-ibtn" data-act="inbox">${open ? "Hide" : "Review them"}</button></div>
    ${open ? `<div class="cx-props">${pending.map((p) => propHtml(p, d.plan)).join("")}</div>` : ""}`;
}

function propHtml(p, plan) {
  const S = ctx.S;
  return `<div class="card cr-prop" data-id="${esc(p.id)}">
      <div class="cr-proptop"><span class="tag ${p.kind === "change" ? "new" : ""}">${esc(p.kind)}</span><b>${esc(p.title)}</b></div>
      <p>${esc(p.reason)}</p>
      ${p.ops?.length ? `<ul class="cr-ops">${p.ops.map((op) => `<li>${esc(describeOp(op, plan))}</li>`).join("")}</ul>` : ""}
      ${p.sources?.length ? `<p class="cr-src">Sources: ${p.sources.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a>`).join(" · ")}</p>` : ""}
      <p class="cr-by">${esc(p.createdBy || "")}${p.created ? ` · ${esc(fmt(p.created.slice(0, 10)))}` : ""}</p>
      ${S.crReject === p.id
        ? `<label class="fld"><span>Why not? (optional — the coach reads this so it doesn't propose it again)</span><textarea class="cr-note" rows="2"></textarea></label>
           <div class="btnrow"><button class="btn sm" data-act="rejectconfirm" data-id="${esc(p.id)}">Reject</button><button class="btn sm" data-act="rejectcancel">Cancel</button></div>`
        : `<div class="btnrow">${
            p.kind === "info" ? `<button class="btn sm" data-act="dismiss" data-id="${esc(p.id)}">Dismiss</button>`
            : `<button class="btn sm pri" data-act="approve" data-id="${esc(p.id)}">${p.kind === "discuss" ? "Let's talk" : "Approve"}</button><button class="btn sm" data-act="reject" data-id="${esc(p.id)}">Reject</button>`
          }</div>`}
    </div>`;
}

// Due in the next 7 days or overdue (open), plus what was ticked off this week (so a tick
// doesn't vanish); and a peek at the week after.
function thisWeek(plan, today) {
  const L = live(plan), until = addDays(today, 7), mon = mondayOf(today);
  const open = L.filter((a) => isOpenAction(a) && a.due <= until).sort((a, b) => ((a.due < today) !== (b.due < today) ? (a.due < today ? -1 : 1) : byDue(a, b)));
  const doneNow = L.filter((a) => a.status === "done" && a.completed >= mon).sort(byDue);
  const after = L.filter((a) => isOpenAction(a) && a.due > until && a.due <= addDays(until, 7)).sort(byDue);
  return { open, doneNow, after, until };
}

/* ─── ② This week ───────────────────────────────────────── */

function goingStep(d, r, sum, w) {
  const S = ctx.S, plan = d.plan, q = quarterOf(plan, r.today);
  const L = live(plan);
  const inQ = q ? L.filter((a) => q.start <= a.due && a.due <= q.end) : [];
  const gateAfter = w.after.find((a) => a.gate);
  const tracks = (plan.tracks || []).map((t) => ({ t, items: inQ.filter((a) => a.track === t.key).sort(byDue) })).filter((g) => g.items.length);
  return `<section class="card cx-hero">
      <div class="cx-ch"><b>This week</b><span class="muted">due by ${esc(fmt(w.until))} · tick when done, or send to Today</span></div>
      ${w.open.length || w.doneNow.length ? [...w.open, ...w.doneNow].map((a) => actionRow(a, r)).join("") : `<p class="empty">Nothing due in the next 7 days.</p>`}
      ${w.after.length ? `<div class="cx-peek"><b>The week after:</b> ${w.after.length} due${gateAfter ? `, including the gate on ${esc(fmt(gateAfter.due))}` : ""}.</div>` : ""}
    </section>
    <div class="cx-two">
      <section class="card">
        <div class="cx-ch"><b>${esc(q?.id || "This quarter")} by track</b><span class="muted">${sum.done} of ${sum.total} done${sum.overdue ? ` · <span class="late">${sum.overdue} overdue</span>` : ""}</span></div>
        ${tracks.map(({ t, items }) => {
          const done = items.filter((a) => a.status === "done").length, next = items.find(isOpenAction), open = S.crTrack === t.key;
          return `<div class="cx-trow${open ? " open" : ""}"><button class="cx-tbtn" data-act="track" data-k="${esc(t.key)}">
              <span class="tn">${dot(t.key)}${esc(t.name)}</span><span class="cx-bar"><i style="width:${Math.round((100 * done) / items.length)}%"></i></span><span class="tc">${done}/${items.length}</span>
              <span class="tnext">${next ? `Next: ${esc(next.title)} · ${esc(fmt(next.due))}` : "All done this quarter"}</span></button>
            ${open ? `<div class="cx-tlist">${items.map((a) => actionRow(a, r)).join("")}</div>` : ""}</div>`;
        }).join("") || `<p class="empty">Nothing scheduled this quarter.</p>`}
      </section>
      <div class="cx-side">
        ${peopleCard(d.relationships, r.today)}
        ${signalsHtml(plan, true)}
      </div>
    </div>
    ${profileHtml(d.metrics, r.today)}`;
}

function peopleCard(rel, today) {
  if (!rel) return "";
  const S = ctx.S, every = rel.contactEveryDays || 180, people = rel.people || [];
  const stale = (p) => !p.lastContact || daysBetween(p.lastContact, today) > every;
  const due = people.filter(stale).sort((a, b) => ((a.lastContact || "") < (b.lastContact || "") ? -1 : 1));
  const person = (p) => S.crPerson === p.id ? personForm(p, today) : `
      <div class="cx-prow${stale(p) ? " flag" : ""}"><span class="tx"><b>${esc(p.name)}</b>${p.where ? ` · ${esc(p.where)}` : ""}<span class="muted">${p.lastContact ? `last ${esc(fmt(p.lastContact))}` : "never contacted"}${p.next ? ` · next: ${esc(p.next)}` : ""}</span></span>
        <button class="btn sm" data-act="contacted" data-id="${esc(p.id)}">Contacted</button><button class="cx-link" data-act="editperson" data-id="${esc(p.id)}">Edit</button></div>`;
  return `<section class="card cx-warm">
    <div class="cx-ch"><b>People</b><span class="muted">${people.length} of ${rel.target || 25} in your list</span></div>
    ${people.length ? (due.length ? `<p class="muted" style="margin:0 0 4px">${due.length} due a catch-up (not contacted in ${Math.round(every / 30)} months)</p>${due.slice(0, 5).map(person).join("")}` : `<p class="muted">Everyone's been contacted recently.</p>`)
      : `<p class="muted">Add the people you want to keep warm over the years. Anyone not contacted in ${Math.round(every / 30)} months shows up here.</p>`}
    ${people.length > 0 ? `<details class="cx-more"${S.crPerson && S.crPerson !== "new" ? " open" : ""}><summary>Everyone (${people.length})</summary>${[...people].sort((a, b) => a.name.localeCompare(b.name)).map(person).join("")}</details>` : ""}
    ${S.crPerson === "new" ? personForm(null, today) : `<button class="btn sm" data-act="addperson">+ Add a person</button>`}
  </section>`;
}

function personForm(p, today) {
  return `<div class="cx-form" id="personform" data-id="${esc(p?.id || "")}">
    <label class="fld"><span>Name</span><input name="name" value="${esc(p?.name || "")}"></label>
    <label class="fld"><span>Where (company or community)</span><input name="where" value="${esc(p?.where || "")}"></label>
    <label class="fld"><span>Why they matter</span><input name="why" value="${esc(p?.why || "")}"></label>
    <label class="fld"><span>Last contact</span><input type="date" name="lastContact" value="${esc(p?.lastContact || "")}" max="${today}"></label>
    <label class="fld"><span>Next</span><input name="next" value="${esc(p?.next || "")}" placeholder="what you'll do next"></label>
    <label class="fld"><span>Notes</span><textarea name="notes" rows="2">${esc(p?.notes || "")}</textarea></label>
    <div class="btnrow"><button class="btn sm pri" data-act="saveperson">Save</button><button class="btn sm" data-act="cancelperson">Cancel</button></div></div>`;
}

function signalsHtml(plan, editable) {
  const list = plan.leadingIndicators || [];
  if (!list.length) return "";
  return `<section class="card"><div class="cx-ch"><b>Signals it's working</b></div>
    ${list.map((li) => `<div class="cx-sig s-${esc(li.status)}"><span class="sd"></span><span class="st">${esc(li.text)}<span class="muted">by ${esc(fmt(li.by))}</span></span>
      ${editable ? `<select data-act="indicator" data-id="${esc(li.id)}" aria-label="Status">${["not_started", "in_progress", "done", "missed"].map((s) => `<option value="${s}" ${li.status === s ? "selected" : ""}>${STATUS_WORD[s]}</option>`).join("")}</select>` : `<span class="cx-chip">${esc(STATUS_WORD[li.status] || li.status)}</span>`}</div>`).join("")}
  </section>`;
}

function profileHtml(m, today) {
  if (!m?.measures?.length) return "";
  const S = ctx.S, latest = {};
  for (const e of [...(m.entries || [])].sort((a, b) => (a.date < b.date ? -1 : 1))) latest[e.key] = e;
  return `<section class="card"><div class="cx-ch"><b>Outside profile</b>${S.crReading ? "" : `<button class="btn sm" data-act="reading">+ Monthly reading</button>`}</div>
    ${S.crReading ? `<div class="cx-form" id="metricform">
      <label class="fld"><span>Measure</span><select name="key">${m.measures.map((x) => `<option value="${esc(x.key)}">${esc(x.name)}</option>`).join("")}</select></label>
      <label class="fld"><span>Value</span><input name="value" placeholder="e.g. 2 this quarter"></label>
      <label class="fld"><span>Note (optional)</span><input name="note"></label>
      <label class="fld"><span>Date</span><input type="date" name="date" value="${today}"></label>
      <div class="btnrow"><button class="btn sm pri" data-act="addmetric">Save reading</button><button class="btn sm" data-act="readingcancel">Cancel</button></div></div>` : ""}
    <div class="cx-kpis">${m.measures.map((x) => `<div class="cx-kpi"><span class="kk">${esc(x.name)}</span><b>${latest[x.key] ? esc(latest[x.key].value) : "—"}</b><span class="kt">${latest[x.key] ? `${esc(fmt(latest[x.key].date))} · ` : ""}now ${esc(x.baseline)} · 2027: ${esc(x.target2027)} · 2029: ${esc(x.target2029)}</span></div>`).join("")}</div>
  </section>`;
}

/* ─── ① Plan ────────────────────────────────────────────── */

function planStep(d, r) {
  const S = ctx.S, plan = d.plan, L = live(plan), quarters = plan.quarters || [];
  const cur = quarterOf(plan, r.today);
  const lastEnd = quarters.reduce((m, x) => (x.end > m ? x.end : m), "");
  const later = L.filter((a) => a.due > lastEnd);
  const shown = quarters.filter((q) => !(q.end < r.today && !L.some((a) => q.start <= a.due && a.due <= q.end && isOpenAction(a))));
  let sel = S.crQuarter || cur?.id || shown[0]?.id;
  if (sel !== "later" && !shown.some((q) => q.id === sel)) sel = shown[0]?.id;
  const items = sel === "later" ? later : (() => { const q = quarters.find((x) => x.id === sel); return q ? L.filter((a) => q.start <= a.due && a.due <= q.end) : []; })();
  const selQ = quarters.find((x) => x.id === sel);
  const groups = {};
  for (const a of [...items].sort(byDue)) { const k = sel === "later" ? a.due.slice(0, 4) : a.due.slice(0, 7); (groups[k] ||= []).push(a); }
  const strip = shown.map((q) => {
    const qi = L.filter((a) => q.start <= a.due && a.due <= q.end), g = qi.filter((a) => a.gate).length, done = qi.filter((a) => a.status === "done").length;
    return `<button class="cx-q${q.id === sel ? " on" : ""}${q === cur ? " now" : ""}" data-act="quarter" data-q="${esc(q.id)}"><span class="qid">${esc(q.id)}${q === cur ? " · now" : ""}</span><span class="qob">${esc(q.objective)}</span><span class="qn">${qi.length} actions${g ? ` · <b>◆ ${g} gate${g === 1 ? "" : "s"}</b>` : ""}</span><span class="cx-bar"><i style="width:${qi.length ? Math.round((100 * done) / qi.length) : 0}%"></i></span></button>`;
  }).join("") + (later.length ? `<button class="cx-q later${sel === "later" ? " on" : ""}" data-act="quarter" data-q="later"><span class="qid">Later</span><span class="qob">${esc(later[0].due.slice(0, 4))}–${esc(later[later.length - 1].due.slice(0, 4))} milestones</span><span class="qn">${later.length} actions</span></button>` : "");
  return `<h3 class="cx-sh">The road to ${esc((plan.northStar?.now || "").split(" by ")[0] || "your next milestone")}</h3>
    <div class="cx-strip">${strip}</div>
    <div class="cx-two">
      <section class="card">
        <div class="cx-ch"><b>${sel === "later" ? "Later" : `${esc(selQ?.id || "")} · ${esc(selQ?.objective || "")}`}</b><span class="muted">${items.filter((a) => a.status === "done").length} of ${items.length} done</span></div>
        ${Object.entries(groups).map(([k, list]) => `<h4 class="cx-month">${sel === "later" ? esc(k) : `${MONTHS[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`}</h4>${list.map((a) => actionRow(a, r)).join("")}`).join("") || `<p class="empty">Nothing scheduled.</p>`}
      </section>
      <div class="cx-side">
        ${signalsHtml(plan, false)}
        ${habitsHtml(plan)}
      </div>
    </div>`;
}

function habitsHtml(plan) {
  const hs = plan.habits || [];
  if (!hs.length) return "";
  return `<section class="card"><div class="cx-ch"><b>Habits</b><span class="muted">${hs.filter((h) => h.active).length} active</span></div>
    ${CADENCES.map((c) => { const items = hs.filter((h) => h.cadence === c); return items.length ? `<div class="cx-hcol"><span class="k">${c}</span>${items.map((h) => `<span class="cx-hchip${h.active ? "" : " paused"}">${dot(h.track)}${esc(h.title)}</span>`).join("")}</div>` : ""; }).join("")}
  </section>`;
}

/* ─── ③ Review ──────────────────────────────────────────── */

function reviewWeek(today) {
  const dow = new Date(today + "T12:00:00Z").getUTCDay();
  const mon = mondayOf(today);
  return dow === 0 || dow >= 5 ? mon : addDays(mon, -7);
}

function reviewStep(d, r) {
  const S = ctx.S, i = Math.min(Math.max(S.crWalk || 0, 0), WALK.length - 1);
  const mon = reviewWeek(r.today), sun = addDays(mon, 6), end = sun < r.today ? sun : r.today;
  const L = live(d.plan);
  const card = [walkWins, walkSlipped, walkPeople, walkCoach, walkNext][i](d, r, { mon, sun, end, L });
  const entries = [...(d.impact?.entries || [])].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 10);
  return `<section class="card cx-walk">
      <div class="cx-wtop"><span class="muted">Week of ${esc(fmt(mon))} – ${esc(fmt(sun))}</span>
        <div class="cx-wsteps">${WALK.map((w, k) => `<button class="${k === i ? "on" : k < i ? "done" : ""}" data-act="walkgo" data-i="${k}">${k + 1} ${esc(w)}</button>`).join("")}</div></div>
      ${card}
      <div class="cx-wnav">${i > 0 ? `<button class="btn" data-act="walkprev">← Back</button>` : ""}${i < WALK.length - 1 ? `<button class="btn pri" data-act="walknext">Next: ${esc(WALK[i + 1].toLowerCase())} →</button>` : `<button class="btn pri" data-act="walkdone">Finish the review</button>`}</div>
    </section>
    <div class="cx-two">
      <section class="card"><div class="cx-ch"><b>Impact log &amp; decisions</b><span class="muted">last ${entries.length}</span></div>
        ${entries.length ? `<ul class="cx-log">${entries.map((e) => `<li><span class="tag">${esc(e.kind)}</span> <span class="muted">${esc(fmt(e.date))}</span> ${esc(e.text)}</li>`).join("")}</ul>` : `<p class="empty">Nothing logged yet.</p>`}</section>
      <section class="card"><div class="cx-ch"><b>Market radar</b><span class="muted">${d.radar ? esc(prettyDate(d.radar.date)) : ""}</span></div>
        ${d.radar ? `<div class="cr-radar cx-md">${md(d.radar.text)}</div>` : `<p class="empty">No radar note yet. The weekly radar routine writes one on Sunday evenings.</p>`}</section>
    </div>`;
}

function walkWins(d, r, { mon, sun }) {
  const wins = (d.impact?.entries || []).filter((e) => e.date >= mon && e.date <= sun);
  return `<h3 class="cx-wq">What moved this week?</h3>
    <p class="muted">The number, and who benefited. It goes into your impact log and, later, the promotion case.</p>
    <div class="cx-form" id="impactform">
      <textarea name="text" rows="3" placeholder="e.g. Post-incident reviews now take 2 days instead of 5 for the ops team"></textarea>
      <div class="cx-kinds" role="group" aria-label="Kind">${["impact", "decision", "note"].map((k) => `<label><input type="radio" name="kindpick" value="${k}" ${k === "impact" ? "checked" : ""}><span>${k[0].toUpperCase() + k.slice(1)}</span></label>`).join("")}</div>
      <input type="hidden" name="kind" value="impact"><input type="hidden" name="date" value="${r.today < sun ? r.today : sun}">
      <div class="btnrow"><button class="btn sm pri" data-act="addimpact">Log it</button></div>
    </div>
    ${wins.length ? `<p class="muted" style="margin-top:10px">Logged this week:</p><ul class="cx-log">${wins.map((e) => `<li><span class="tag">${esc(e.kind)}</span> ${esc(e.text)}</li>`).join("")}</ul>` : ""}`;
}

function walkSlipped(d, r, { end, L }) {
  const slipped = L.filter((a) => isOpenAction(a) && a.due <= end).sort(byDue);
  return `<h3 class="cx-wq">What slipped?</h3>
    <p class="muted">For each one: tick it if it's actually done, or give it a new date with a one-line why. No lecture.</p>
    ${slipped.length ? slipped.map((a) => actionRow(a, { ...r, send: "today" })).join("") : `<p class="empty">Nothing slipped this week.</p>`}`;
}

function walkPeople(d, r, { mon, sun }) {
  const rel = d.relationships, people = rel?.people || [], every = rel?.contactEveryDays || 180;
  const met = people.filter((p) => p.lastContact >= mon && p.lastContact <= sun);
  const due = people.filter((p) => !p.lastContact || daysBetween(p.lastContact, r.today) > every);
  return `<h3 class="cx-wq">Who did you connect with?</h3>
    <p class="muted">Your plan: two networking conversations a week, and 2 of your 25 long-term people a month.</p>
    ${met.length ? `<p><b>This week:</b> ${met.map((p) => esc(p.name)).join(", ")}</p>` : `<p class="muted">No one marked as contacted this week.</p>`}
    ${due.length ? `<p class="muted">Due a catch-up:</p>${due.slice(0, 6).map((p) => `<div class="cx-prow flag"><span class="tx"><b>${esc(p.name)}</b>${p.where ? ` · ${esc(p.where)}` : ""}<span class="muted">${p.lastContact ? `last ${esc(fmt(p.lastContact))}` : "never contacted"}</span></span><button class="btn sm" data-act="contacted" data-id="${esc(p.id)}">Contacted</button></div>`).join("")}` : ""}
    ${people.length ? "" : `<p class="muted">Your list is empty — add people in ② This week.</p>`}`;
}

function walkCoach(d) {
  const run = activeRun();
  const m = String(d.log || "").match(/^## .*$[\s\S]*?(?=^## |(?![\s\S]))/m);
  return `<h3 class="cx-wq">What does your coach say?</h3>
    ${m ? `<div class="cx-md cx-note">${md(m[0])}</div>` : `<p class="muted">No coach notes yet.</p>`}
    <div class="btnrow"><button class="btn sm pri" data-act="checkin" ${run ? "disabled" : ""}>Run this week's check-in</button></div>
    <p class="muted">The coach reads your week (plan, Life OS week, journal, impact log) and replies with a new note here and any plan changes in the inbox at the top.</p>
    <div class="cx-form" id="coachform">
      <label class="fld"><span>Something happened? Ask your coach</span><textarea name="ask" rows="2" placeholder="e.g. My manager mentioned a new AI operations team forming in January"></textarea></label>
      <div class="btnrow"><button class="btn sm" data-act="ask" ${run ? "disabled" : ""}>Ask</button></div>
    </div>
    ${run ? `<p class="cr-run"><span class="pulse"></span>Your coach is on it (${esc(run.text.slice(0, 60))}${run.text.length > 60 ? "…" : ""}). Usually a few minutes.${run.sessionUrl ? ` <a href="${esc(run.sessionUrl)}" target="_blank" rel="noopener">View run</a>` : ""}</p>` : ""}`;
}

function walkNext(d, r, { end, L }) {
  const next = L.filter((a) => isOpenAction(a) && a.due > end && a.due <= addDays(end, 7)).sort(byDue);
  return `<h3 class="cx-wq">What's next week about?</h3>
    <p class="muted">Due in the 7 days after this week. Put the ones you'll do on next week's board.</p>
    ${next.length ? next.map((a) => actionRow(a, { ...r, send: "nextweek" })).join("") : `<p class="empty">Nothing due next week.</p>`}`;
}

// Small markdown → HTML for the radar note and the coach's log: headings, bullets (with
// wrapped continuation lines), paragraphs, bold/italic, `code`, links.
function md(text) {
  const inline = (x) => esc(x)
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|\W)\*([^*]+)\*(?=\W|$)/g, "$1<i>$2</i>");
  // group lines into blocks: heading, list item, paragraph
  const blocks = [];
  for (const raw of String(text || "").split("\n")) {
    const l = raw.trimEnd();
    const h = l.match(/^(#{1,4})\s+(.*)$/), li = l.match(/^\s*[-*]\s+(.*)$/);
    const last = blocks[blocks.length - 1];
    if (!l.trim()) { blocks.push({ t: "gap" }); continue; }
    if (h) blocks.push({ t: "h", n: h[1].length, s: h[2] });
    else if (li) blocks.push({ t: "li", s: li[1] });
    else if (last && (last.t === "li" || last.t === "p")) last.s += " " + l.trim(); // wrapped line
    else blocks.push({ t: "p", s: l.trim() });
  }
  const out = [];
  let list = false;
  for (const b of blocks) {
    if (b.t !== "li" && list) { out.push("</ul>"); list = false; }
    if (b.t === "h") out.push(`<h${Math.min(4, b.n + 2)}>${inline(b.s)}</h${Math.min(4, b.n + 2)}>`);
    else if (b.t === "li") { if (!list) { out.push("<ul>"); list = true; } out.push(`<li>${inline(b.s)}</li>`); }
    else if (b.t === "p") out.push(`<p>${inline(b.s)}</p>`);
  }
  if (list) out.push("</ul>");
  return out.join("");
}



/* ─── coach run state ───────────────────────────────────── */

const logHead = (log) => (String(log || "").match(/^## .*$/m) || [""])[0];

function activeRun() {
  const r = ls.get(RUN_KEY, null);
  if (!r) return null;
  if (Date.now() - r.firedAt > RUN_TTL) { ls.del(RUN_KEY); return null; }
  return r;
}

// While a coach run is going and the tab is open, look for new proposals every 20 s.
function startPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
  if (!activeRun()) return;
  pollTimer = setInterval(async () => {
    const r = activeRun();
    if (!r || ctx?.S.view !== "career") { clearInterval(pollTimer); pollTimer = null; if (!r && ctx?.S.view === "career") ctx.renderApp(); return; }
    try {
      const [{ json }, log] = await Promise.all([ctx.cs.gh.getFile("career/state/proposals.json"), ctx.cs.gh.getText("career/log/command-log.md").catch(() => null)]);
      const fresh = (json?.proposals || []).filter((p) => !r.seen.includes(p.id));
      const newNote = "logHead" in r && logHead(log) !== r.logHead;
      if (fresh.length || newNote) {
        ls.del(RUN_KEY);
        clearInterval(pollTimer);
        pollTimer = null;
        flash(fresh.length ? `Your coach sent ${fresh.length} proposal${fresh.length === 1 ? "" : "s"}.` : "Your coach added a note — see ③ Review.");
        ctx.cs.invalidate();
        ctx.renderApp();
      }
    } catch { /* keep polling */ }
  }, 20000);
}



/* ─── actions ───────────────────────────────────────────── */

function wire(d, tasks) {
  const main = document.getElementById("main"), S = ctx.S;
  main.onclick = async (e) => {
    const st = e.target.closest(".cx-steps [data-step]");
    if (st) { S.careerStep = st.dataset.step; S.crEdit = S.crReject = S.crPerson = null; S.crReading = false; ctx.renderApp(); return; }
    const t = e.target.closest("[data-act]");
    if (!t || t.tagName === "SELECT") return;
    const act = t.dataset.act;
    try {
      if (act === "toggle") await toggleDone(t.dataset.id, t.checked, tasks, t);
      else if (act === "today") { t.disabled = true; await toToday(t.dataset.id); }
      else if (act === "nextweek") { t.disabled = true; await toNextWeek(t.dataset.id); }
      else if (act === "edit") { S.crEdit = S.crEdit === t.dataset.id ? null : t.dataset.id; ctx.renderApp(); }
      else if (act === "canceledit") { S.crEdit = null; ctx.renderApp(); }
      else if (act === "saveedit") { t.disabled = true; await saveEdit(t.dataset.id, tasks); }
      else if (act === "track") { S.crTrack = S.crTrack === t.dataset.k ? null : t.dataset.k; ctx.renderApp(); }
      else if (act === "quarter") { S.crQuarter = t.dataset.q; ctx.renderApp(); }
      else if (act === "inbox") { S.crInbox = !S.crInbox; ctx.renderApp(); }
      else if (act === "walkgo") { S.crWalk = +t.dataset.i; ctx.renderApp(); }
      else if (act === "walknext") { S.crWalk = (S.crWalk || 0) + 1; ctx.renderApp(); }
      else if (act === "walkprev") { S.crWalk = Math.max(0, (S.crWalk || 0) - 1); ctx.renderApp(); }
      else if (act === "walkdone") { S.crWalk = 0; flash("Review done. Have a good week."); ctx.renderApp(); }
      else if (act === "approve") { t.disabled = true; await decide(t.dataset.id, "approve"); }
      else if (act === "reject") { S.crReject = t.dataset.id; ctx.renderApp(); }
      else if (act === "rejectcancel") { S.crReject = null; ctx.renderApp(); }
      else if (act === "rejectconfirm") { t.disabled = true; await decide(t.dataset.id, "reject", t.closest(".cr-prop").querySelector(".cr-note")?.value.trim() || ""); }
      else if (act === "dismiss") { t.disabled = true; await decide(t.dataset.id, "dismiss"); }
      else if (act === "reading") { S.crReading = true; ctx.renderApp(); }
      else if (act === "readingcancel") { S.crReading = false; ctx.renderApp(); }
      else if (act === "addmetric") { S.crReading = false; await addMetric(t); }
      else if (act === "addperson") { S.crPerson = "new"; ctx.renderApp(); }
      else if (act === "editperson") { S.crPerson = t.dataset.id; ctx.renderApp(); }
      else if (act === "cancelperson") { S.crPerson = null; ctx.renderApp(); }
      else if (act === "saveperson") await savePerson(t);
      else if (act === "contacted") await contacted(t.dataset.id, t);
      else if (act === "addimpact") await addImpact(t);
      else if (act === "ask") await ask(t);
      else if (act === "checkin") { t.disabled = true; await fireCoach("career check-in", t); }
    } catch (err) {
      flash(err?.message || "Couldn't save.", true);
      t.disabled = false;
    }
  };
  main.onchange = async (e) => {
    const kind = e.target.closest("input[name=kindpick]");
    if (kind) { const h = $("#impactform [name=kind]"); if (h) h.value = kind.value; return; }
    const sel = e.target.closest("select[data-act=indicator]");
    if (!sel) return;
    try {
      await ctx.cs.update("plan", (p) => {
        const li = (p?.leadingIndicators || []).find((x) => x.id === sel.dataset.id);
        if (!li || li.status === sel.value) return null;
        li.status = sel.value;
        return p;
      }, `career: indicator ${sel.dataset.id} ${sel.value} (life-os app)`);
      flash("Signal updated.");
      ctx.renderApp();
    } catch (err) {
      flash(err?.message || "Couldn't save.", true);
    }
  };
}

const findAction = (id) => (ctx.cs.cache?.plan?.actions || []).find((x) => x.id === id);

// Tick: done / not done. A master task decides (its status flows to the plan via
// recompute, and is mirrored here right away); an action not in Life OS changes in
// plan.json only. "In progress" is set from Today and the Week board.
async function toggleDone(id, checked, tasks, box) {
  const a = findAction(id);
  if (!a || a.status === "dropped") return;
  box.disabled = true;
  const next = checked ? "done" : "not_started", today = todayISO();
  if (tasks.some((t) => t.id === id)) {
    const ok = await setTaskStatus(ctx.store, [id], next, `life-os: ${next === "done" ? "done" : "reopened"} ${id}`);
    if (!ok) { box.checked = !checked; box.disabled = false; return; }
  }
  await ctx.cs.update("plan", (p) => {
    const x = (p?.actions || []).find((y) => y.id === id);
    if (!x || x.status === "dropped" || x.status === next) return null;
    x.status = next;
    x.completed = next === "done" ? x.completed || today : "";
    return p;
  }, `career: ${id} ${next} (life-os app)`);
  if (checked) flash("Done.");
  ctx.renderApp();
}

// The master task for an action (its own id, source career) — created if it isn't one yet.
async function asTask(a) {
  const created = await addTasks(ctx.store, [{ id: a.id, task: a.title, pillar: a.pillar, due: a.due, source: "career" }], `life-os: career ${a.id}`);
  if (!created) throw new Error("Couldn't add it to your task list.");
  return created[0];
}

async function putOnBoard(weekOf, t, assignedDay) {
  const w = await ctx.store.getWeek(weekOf);
  const has = (w.tasks || []).find((x) => x.id === t.id);
  const tasks = has ? w.tasks.map((x) => (x.id === t.id ? { ...x, assignedDay: assignedDay || x.assignedDay } : x))
    : [...(w.tasks || []), { id: t.id, task: t.task, pillar: t.pillar, assignedDay, status: "not_started", source: "career" }];
  return ctx.store.saveWeek(weekOf, { tasks }, true, `life-os: career ${t.id} on week ${weekOf}`);
}

// → Today: a master task, on this week's board for today, and on today's plan if the day
// is already planned (otherwise the morning picker pre-ticks it from the board).
async function toToday(id) {
  const a = findAction(id);
  if (!a) return;
  const today = todayISO(), t = await asTask(a);
  await putOnBoard(mondayOf(today), t, dayKeyOf(today));
  const day = await ctx.store.getDay(today);
  if (day.morning && !(day.morning.top3 || []).some((x) => x.id === t.id)) {
    await ctx.store.saveDay(today, { morning: { top3: [...(day.morning.top3 || []), { id: t.id, task: t.task, pillar: t.pillar, status: "not_started" }] } }, true, `life-os: today ${today}`);
  }
  flash(day.morning ? "Added to today's plan." : "On today — it'll be ticked when you plan the day.");
  ctx.renderApp();
}

// + Next week (Review): a master task on the board of the week after the one reviewed.
async function toNextWeek(id) {
  const a = findAction(id);
  if (!a) return;
  const t = await asTask(a);
  const weekOf = addDays(reviewWeek(todayISO()), 7);
  await putOnBoard(weekOf, t, "");
  flash(`On the board for the week of ${fmt(weekOf)}.`);
  ctx.renderApp();
}

// Edit: wording, due date and notes, directly (career/docs/SCHEMA.md → Direct edits). Each
// due/title change goes into plan.history with the optional why, so the coach reads it as a
// decision; the plan version goes up; a master task follows the new wording and date.
async function saveEdit(id, tasks) {
  const box = $("#cxedit"), v = Object.fromEntries([...box.querySelectorAll("[name]")].map((el) => [el.name, el.value.trim()]));
  if (!v.title) return flash("The action needs some wording.", true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.due)) return flash("Pick a due date.", true);
  const today = todayISO(), at = localStamp();
  let changed = [];
  await ctx.cs.update("plan", (p) => {
    const x = (p?.actions || []).find((y) => y.id === id);
    if (!x) return null;
    changed = [];
    for (const f of ["title", "due", "notes"]) {
      if ((x[f] || "") === v[f]) continue;
      if (f !== "notes") (p.history ||= []).push({ at, by: "lokesh", actionId: id, field: f, from: x[f] || "", to: v[f], why: v.why || "" });
      x[f] = v[f];
      changed.push(f);
    }
    if (!changed.length) return null;
    p.meta = { ...(p.meta || {}), planVersion: bumpVersion(p.meta?.planVersion, today) };
    return p;
  }, `career: edit ${id} (life-os app)`);
  if (changed.length && tasks.some((t) => t.id === id) && (changed.includes("title") || changed.includes("due"))) {
    await ctx.store.updateTasks((dd) => {
      dd.tasks = dd.tasks.map((t) => (t.id === id ? { ...t, task: v.title, due: v.due } : t));
      return dd;
    }, `life-os: career ${id} edited`);
  }
  ctx.S.crEdit = null;
  flash(changed.length ? "Saved." : "No changes.");
  ctx.renderApp();
}

const formVals = (root) => Object.fromEntries([...root.querySelectorAll("[name]")].filter((el) => el.type !== "radio" || el.checked).map((el) => [el.name, el.value.trim()]));


async function decide(id, how, note = "") {
  const { cs, store } = ctx, today = todayISO();
  const proposals = (await cs.gh.getFile("career/state/proposals.json")).json;
  const p = (proposals?.proposals || []).find((x) => x.id === id);
  if (!p || p.status !== "pending") { flash("That proposal was already decided elsewhere."); cs.invalidate(); ctx.renderApp(); return; }
  let status = "rejected", decisionNote = note, msg = "Rejected.";
  if (how === "dismiss") { status = "rejected"; decisionNote = ""; msg = "Dismissed."; }
  else if (how === "approve" && p.kind === "discuss") { status = "approved"; msg = "Approved — bring this to a career session."; }
  else if (how === "approve" && p.kind === "change") {
    let result = null;
    const plan = await cs.update("plan", (doc) => {
      if (!doc) return null;
      result = applyOps(doc, p.ops, today);
      doc.meta = { ...(doc.meta || {}), planVersion: bumpVersion(doc.meta?.planVersion, today) };
      return doc;
    }, `career: apply ${id} (life-os app)`);
    if (!result) throw new Error("Couldn't read the plan to apply it.");
    await syncMasterTasks(store, plan, result);
    status = "applied";
    decisionNote = result.skipped.length ? `Skipped: ${result.skipped.join("; ")}` : "";
    msg = result.skipped.length ? `Applied, with ${result.skipped.length} change${result.skipped.length === 1 ? "" : "s"} skipped.` : "Applied to your plan.";
  } else if (how === "approve") { status = "approved"; msg = "Noted."; }
  await cs.update("proposals", (doc) => {
    const x = (doc?.proposals || []).find((y) => y.id === id);
    if (!x || x.status !== "pending") return null;
    x.status = status;
    x.decidedAt = localStamp();
    if (decisionNote) x.decisionNote = decisionNote;
    return doc;
  }, `career: ${status} ${id} (life-os app)`);
  ctx.S.crReject = null;
  flash(msg);
  ctx.renderApp();
}

// After an approved proposal: master tasks that are career actions follow the plan's
// wording, category and due date; a dropped one is closed and taken off this and future
// weeks' boards (career/docs/SCHEMA.md: the proposal that drops it does that).
async function syncMasterTasks(store, plan, { touched, dropped }) {
  const ids = new Set(touched);
  const master = await store.getTasks(true);
  const affected = master.tasks.filter((t) => ids.has(t.id));
  if (!affected.length) return;
  const byId = new Map(plan.actions.map((a) => [a.id, a]));
  const today = todayISO();
  await store.updateTasks((d) => {
    d.tasks = d.tasks.map((t) => {
      const a = byId.get(t.id);
      if (!a || !ids.has(t.id)) return t;
      const n = { ...t, task: a.title, pillar: a.pillar, due: a.due };
      if (a.status === "dropped") { n.status = "done"; n.completed = t.completed || today; }
      else if (a.status !== t.status) { n.status = a.status; n.completed = a.status === "done" ? a.completed || today : ""; }
      return n;
    });
    return d;
  }, "life-os: career plan change");
  const drop = new Set(dropped.filter((x) => affected.some((t) => t.id === x)));
  if (!drop.size) return;
  for (const weekOf of [mondayOf(today), addDays(mondayOf(today), 7)]) {
    const w = await store.getWeek(weekOf);
    if ((w.tasks || []).some((t) => drop.has(t.id))) await store.saveWeek(weekOf, { tasks: w.tasks.filter((t) => !drop.has(t.id)) }, true, `life-os: career action dropped`);
  }
}


async function addMetric(btn) {
  const v = formVals($("#metricform"));
  if (!v.value) return flash("Add a value first.", true);
  btn.disabled = true;
  await ctx.cs.update("metrics", (d) => { if (!d) return null; (d.entries ||= []).push({ date: v.date || todayISO(), key: v.key, value: v.value, note: v.note || "" }); return d; }, `career: metric ${v.key} (life-os app)`);
  flash("Reading saved.");
  ctx.renderApp();
}

async function savePerson(btn) {
  const form = $("#personform"), v = formVals(form), id = form.dataset.id;
  if (!v.name) return flash("Add a name first.", true);
  btn.disabled = true;
  await ctx.cs.update("relationships", (d) => {
    if (!d) return null;
    const people = (d.people ||= []);
    const fields = { name: v.name, where: v.where, why: v.why, lastContact: v.lastContact, next: v.next, notes: v.notes };
    const p = id && people.find((x) => x.id === id);
    if (p) Object.assign(p, fields);
    else people.push({ id: `R${people.reduce((m, x) => Math.max(m, +String(x.id).replace(/\D/g, "") || 0), 0) + 1}`, ...fields });
    return d;
  }, `career: relationship ${v.name} (life-os app)`);
  ctx.S.crPerson = null;
  flash("Saved.");
  ctx.renderApp();
}

async function contacted(id, btn) {
  btn.disabled = true;
  const today = todayISO();
  await ctx.cs.update("relationships", (d) => { const p = d?.people?.find((x) => x.id === id); if (!p || p.lastContact === today) return null; p.lastContact = today; return d; }, `career: contacted ${id} (life-os app)`);
  flash("Marked as contacted today.");
  ctx.renderApp();
}

export async function addImpactEntry(cs, entry) {
  return cs.update("impact", (d) => { if (!d) return null; (d.entries ||= []).push(entry); return d; }, `career: ${entry.kind} ${entry.date} (life-os app)`);
}

async function addImpact(btn) {
  const v = formVals($("#impactform"));
  if (!v.text) return flash("Write what happened first.", true);
  btn.disabled = true;
  await addImpactEntry(ctx.cs, { date: v.date || todayISO(), kind: v.kind || "impact", text: v.text });
  flash("Logged.");
  ctx.renderApp();
}

async function ask(btn) {
  const text = ($("#coachform [name=ask]")?.value || "").trim();
  if (!text) return flash("Write what happened first.", true);
  btn.disabled = true;
  // "career check" (and any other "career …" job) goes as typed; anything else is an ask
  await fireCoach(/^career\s/i.test(text) ? text : `career ask ${text}`, btn);
}

async function fireCoach(fire, btn) {
  let fired;
  try {
    fired = await fireRoutine(fire);
  } catch (e) {
    flash(e instanceof RoutineError ? e.message : "Couldn't reach your coach.", true);
    btn.disabled = false;
    return;
  }
  const seen = (ctx.cs.cache?.proposals?.proposals || []).map((p) => p.id);
  ls.set(RUN_KEY, { firedAt: Date.now(), text: fire, sessionUrl: fired.sessionUrl || "", seen, logHead: logHead(ctx.cs.cache?.log) });
  flash("Sent to your coach.");
  ctx.renderApp();
}

/* ─── Copy for OneNote ──────────────────────────────────── */

export async function copyCareerForOneNote(cs) {
  const d = await cs.load();
  const plan = d.plan, today = todayISO();
  if (!plan) throw new Error("no plan");
  const sum = careerSummary(plan, d.proposals, today), q = quarterOf(plan, today);
  const open = (plan.actions || []).filter((a) => a.status !== "dropped" && ((q && q.start <= a.due && a.due <= q.end) || (isOpenAction(a) && a.due < today)));
  const groups = [
    { heading: "North star", blocks: [{ type: "para", text: plan.northStar?.title || plan.northStar?.now }, ...(plan.northStar?.title ? [{ type: "kv", label: "Next milestone", value: plan.northStar.now }] : []), { type: "kv", label: "Target role", value: plan.targetRole?.primary }, { type: "kv", label: "Next gate", value: sum.nextGate ? `${sum.nextGate.title} (${shortDate(sum.nextGate.due)}, ${sum.nextGate.daysLeft} days)` : "" }] },
    { heading: `This quarter${q ? ` · ${q.id}` : ""}: ${sum.done} of ${sum.total} done${sum.overdue ? `, ${sum.overdue} overdue` : ""}`, blocks: [{ type: "tasks", items: open.map((a) => ({ task: `${a.title} — ${shortDate(a.due)}`, status: a.status })) }] },
    { heading: "Recent impact", blocks: [{ type: "list", items: [...(d.impact?.entries || [])].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5).map((e) => `${e.date} · ${e.kind}: ${e.text}`) }] },
  ];
  if (sum.pendingProposals) groups.push({ heading: "Waiting for you", blocks: [{ type: "para", text: `${sum.pendingProposals} proposal${sum.pendingProposals === 1 ? "" : "s"} to approve or reject in the Career tab.` }] });
  await copyRichText(buildSections(`Career — ${prettyDate(today)}`, groups));
}
