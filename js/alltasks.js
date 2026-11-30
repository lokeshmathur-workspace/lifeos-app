// "All your tasks" on the Month page: every open task in the master list (and the career plan's
// actions due this month that aren't tasks yet), grouped by category, with filters. "+ <Month>"
// makes it one of the month's intentions, linked to the task, so it shows up when you plan the
// week (From this month's intentions) and on Today. Nothing is hidden for being planned already:
// a planned task says so ("In November", "This week") instead.
import { PILLARS } from "./constants.js";
import { setTaskStatus, removeTask, addTasks, shortDue } from "./tasks.js";
import { flash } from "./flash.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const SHOW = 8; // rows per category before "Show all"

// rows: [{ kind: "task"|"plan", id, text, pillar, due, gate?, source?, inMonth, inWeek, created? }]
// planActions: every open career-plan action that isn't a task yet. Those due this month (or
// overdue, or already in the month) are part of "All tasks"; the rest show under "Career plan".
export function allTasksModel({ tasks, planActions, dismissed = new Set(), intentIds = new Set(), inMonth, weekIds, today, monthStart, monthEnd }) {
  const rows = [
    ...tasks.map((t) => ({ kind: "task", id: t.id, text: t.task, pillar: t.pillar, due: t.due || "", source: t.source, created: t.created || "", inMonth: inMonth(t), inWeek: weekIds.has(t.id) })),
    ...planActions.map((a) => ({ kind: "plan", id: a.id, text: a.title, pillar: a.pillar, due: a.due || "", gate: !!a.gate, source: "career", inMonth: intentIds.has(a.id), inWeek: false, hidden: dismissed.has(a.id) })),
  ];
  for (const r of rows) {
    r.overdue = !!r.due && r.due < today;
    r.dueMonth = !!r.due && r.due <= monthEnd && (r.overdue || r.due >= monthStart);
    r.career = r.pillar === "career" || r.source === "career";
    r.inAll = r.kind === "task" || ((r.dueMonth || r.inMonth) && !r.hidden);
  }
  const order = (r) => (r.overdue ? `0${r.due}` : r.due ? `1${r.due}` : `2${r.created}`);
  rows.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  const count = (f) => rows.filter(f).length;
  const all = (f) => count((r) => r.inAll && f(r));
  return { rows, counts: { all: all(() => true), overdue: all((r) => r.overdue), month: all((r) => r.dueMonth), notin: all((r) => !r.inMonth), inMonth: all((r) => r.inMonth), career: count((r) => r.career), plan: count((r) => r.kind === "plan") } };
}

const FILTERS = (mon) => [["all", "All tasks"], ["notin", `Not in ${mon} yet`], ["overdue", "Overdue"], ["month", `Due in ${mon}`], ["career", "Career plan"]];
const FILTER_WORDS = (mon) => ({ notin: `not in ${mon} yet`, overdue: "overdue", month: `due in ${mon}`, career: "career tasks and your whole career plan" });

// The strip under the month's name: how many are open, overdue and in the month; tap to jump.
export function allTasksStripHtml(model, mon) {
  const c = model.counts;
  return `<button type="button" class="mtstrip" id="mtjump">
    <span class="k">Your tasks</span>
    <span class="v"><b>${c.all}</b> open</span>
    ${c.overdue ? `<span class="v late"><b>${c.overdue}</b> overdue</span>` : ""}
    <span class="v"><b>${c.inMonth}</b> in ${esc(mon)}</span>
    ${c.notin ? `<span class="v"><b>${c.notin}</b> not in ${esc(mon)} yet</span>` : ""}
    ${c.plan ? `<span class="v"><b>${c.plan}</b> in your career plan</span>` : ""}
    <span class="go">See all tasks ↓</span></button>`;
}

export function allTasksHtml(model, S, { mon, monthEnd }) {
  const f = S.mtFilter || "all", more = (S.mtMore ||= new Set());
  const row = (r) => `
    <div class="mtrow${r.inMonth ? " in" : ""}" data-id="${esc(r.id)}" data-kind="${r.kind}" data-text="${esc(r.text.toLowerCase())}"
      data-f="${[r.inAll && "all", r.inAll && r.overdue && "overdue", r.inAll && r.dueMonth && "month", r.career && "career", r.inAll && !r.inMonth && "notin"].filter(Boolean).join(" ")}">
      ${r.kind === "task" ? `<button type="button" class="mtdone" title="Mark done" aria-label="Mark “${esc(r.text)}” done"></button>` : `<span class="mtdone plan" title="From your career plan" aria-hidden="true"></span>`}
      <div class="mttx"><span class="t">${r.gate ? `<b class="gatechip">Gate</b> ` : ""}${esc(r.text)}</span>
        <span class="meta">${r.due ? `<span class="tag${r.overdue ? " late" : ""}">${r.overdue ? "overdue " : "due "}${esc(shortDue(r.due))}</span>` : ""}${r.kind === "plan" ? `<span class="tag cplan">Career plan</span>` : ""}${r.inWeek ? `<span class="tag wk">This week</span>` : ""}${r.source === "outlook" ? `<span class="tag">Outlook</span>` : ""}</span></div>
      <div class="mtact">${r.inMonth ? `<span class="mtin">✓ In ${esc(mon)}</span>` : `<button type="button" class="mtadd" title="Add to ${esc(mon)}'s intentions">+ ${esc(mon)}</button>`}
        <button type="button" class="mtx" title="${r.kind === "task" ? "Delete from your list" : `Not in ${esc(mon)}`}" aria-label="${r.kind === "task" ? "Delete" : "Hide this month"}">×</button></div>
    </div>`;
  const groups = Object.entries(PILLARS).map(([key, label]) => {
    const list = model.rows.filter((r) => r.pillar === key);
    if (!list.length) return "";
    return `<div class="mtgroup" data-pillar="${key}">
      <div class="mtgh"><span class="pdot" data-p="${key}"></span><b>${esc(label)}</b><span class="tlcount" data-n></span></div>
      <div class="mtrows">${list.map(row).join("")}</div>
      <button type="button" class="mtmore" data-pillar="${key}" hidden></button>
      ${key === "career" ? `${model.counts.plan ? `<button type="button" class="mtroad" data-mtf="career" data-all-plan>Show every action in your career plan (${model.counts.plan})</button>` : ""}<button type="button" class="mtroad" id="mtroadmap">Open the career roadmap →</button>` : ""}
    </div>`;
  }).join("");
  const opt = Object.entries(PILLARS).map(([k, l]) => `<option value="${k}"${k === (S.mtCat || "personal") ? " selected" : ""}>${esc(l)}</option>`).join("");
  return `
    <section class="blk mt" id="alltasks">
      <h2>All your tasks <span class="count">${model.counts.all} open</span></h2>
      <p class="fldnote mtnote">Tap <b>+ ${esc(mon)}</b> on the ones for this month. They show up when you plan the week, and the week's go on Today.</p>
      <div class="mtaddbox">
        <input type="text" id="mtnew" placeholder="Add a task…" autocomplete="off" enterkeyhint="done">
        <div class="mtaddopts">
          <select id="mtcat" aria-label="Category">${opt}</select>
          <input type="date" id="mtdue" aria-label="Due date (optional)" max="2099-12-31">
          <label class="mtchk"><input type="checkbox" id="mtinmonth" ${S.mtInMonth === false ? "" : "checked"}> In ${esc(mon)}</label>
          <button type="button" class="btn pri sm" id="mtaddbtn">Add</button>
        </div>
      </div>
      <div class="mtfilters" role="group" aria-label="Show">${FILTERS(mon).map(([k, l]) => `<button type="button" data-mtf="${k}" aria-pressed="${k === f}">${esc(l)} <span>${k === "career" ? model.counts.career : model.counts[k]}</span></button>`).join("")}</div>
      <p class="mtshowing" id="mtshowing" hidden><span></span> <button type="button" class="mtshowall">Show all tasks</button></p>
      ${model.rows.length > 6 ? `<input type="search" id="mtsearch" class="tlsearch" placeholder="Search your tasks…" autocomplete="off" value="${esc(S.mtQ || "")}">` : ""}
      <div class="mtgroups">${groups}</div>
      <p class="empty" id="mtempty" hidden>Nothing here.</p>
      <p class="caterr" id="mterr" hidden></p>
    </section>`;
}

// Filter + search + "Show all", in place (no redraw).
function applyView(S, model, mon) {
  const f = S.mtFilter || "all", q = (S.mtQ || "").trim().toLowerCase(), more = (S.mtMore ||= new Set());
  let any = 0;
  document.querySelectorAll("#alltasks .mtgroup").forEach((g) => {
    const rows = [...g.querySelectorAll(".mtrow")].filter((r) => r.dataset.f.split(" ").includes(f) && (!q || r.dataset.text.includes(q)));
    const all = q || f !== "all" || more.has(g.dataset.pillar);
    g.querySelectorAll(".mtrow").forEach((r) => { r.hidden = true; });
    rows.forEach((r, i) => { r.hidden = !all && i >= SHOW; });
    // Career stays in view with its "every action in your career plan" link, even with nothing due.
    const planLink = g.dataset.pillar === "career" && f === "all" && !q && model.counts.plan > 0;
    g.hidden = !rows.length && !planLink;
    g.classList.toggle("onlylink", !rows.length && planLink);
    g.querySelector("[data-n]").textContent = String(rows.length);
    const btn = g.querySelector(".mtmore");
    btn.hidden = all || rows.length <= SHOW;
    btn.textContent = `Show all ${rows.length}`;
    any += rows.length;
  });
  const e = $("#mtempty");
  if (e) { e.hidden = !!any; e.textContent = q ? "No tasks match." : "Nothing here."; }
  // Say plainly when the list is narrowed, with the way back to everything.
  const sh = $("#mtshowing");
  if (sh) {
    sh.hidden = f === "all" && !q;
    sh.querySelector("span").textContent = q ? `Showing ${any} matching “${S.mtQ.trim()}”.` : `Showing ${any}: ${FILTER_WORDS(mon)[f] || ""}.`;
    sh.querySelector("button").textContent = `Show all ${model.counts.all} tasks`;
  }
  document.querySelectorAll("#alltasks .mtfilters [data-mtf]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mtf === f)));
}

// ctx: { store, S, renderApp, model, mon, addToMonth(task) → Promise<bool>, dismissPlan(id) → Promise<bool>, goCareer() }
export function wireAllTasks({ store, S, renderApp, model, mon, addToMonth, dismissPlan, goCareer }) {
  const box = $("#alltasks");
  const showAll = () => { S.mtFilter = "all"; S.mtQ = ""; const q = $("#mtsearch"); if (q) q.value = ""; applyView(S, model, mon); };
  // See all tasks: always everything (no filter, no search), from any step.
  $("#mtjump")?.addEventListener("click", () => {
    S.mtFilter = "all"; S.mtQ = "";
    if (!box) { S.monthStep = "progress"; S.mtScroll = true; return renderApp(); }
    showAll();
    box.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  if (!box) return;
  if (S.mtScroll) { S.mtScroll = false; box.scrollIntoView({ block: "start" }); }
  applyView(S, model, mon);
  box.querySelector(".mtshowall")?.addEventListener("click", showAll);
  const err = (m) => { const e = $("#mterr"); e.textContent = m; e.hidden = false; };
  // Redraw, keeping the list at the same place on screen.
  const redraw = async () => { const before = $("#alltasks")?.getBoundingClientRect().top; await renderApp(); const after = $("#alltasks")?.getBoundingClientRect().top; if (before != null && after != null) window.scrollBy(0, after - before); };

  box.querySelectorAll("[data-mtf]").forEach((b) => b.addEventListener("click", () => {
    S.mtFilter = b.dataset.mtf;
    applyView(S, model, mon);
    if (b.dataset.allPlan !== undefined) S.mtMore.add("career");
    if (b.dataset.allPlan !== undefined) { applyView(S, model, mon); box.querySelector('.mtgroup[data-pillar="career"]')?.scrollIntoView({ behavior: "smooth", block: "start" }); }
  }));
  $("#mtsearch")?.addEventListener("input", (e) => { S.mtQ = e.target.value; applyView(S, model, mon); });
  box.querySelectorAll(".mtmore").forEach((b) => b.addEventListener("click", () => { S.mtMore.add(b.dataset.pillar); applyView(S, model, mon); }));
  $("#mtroadmap")?.addEventListener("click", goCareer);
  $("#mtcat")?.addEventListener("change", (e) => { S.mtCat = e.target.value; });
  $("#mtinmonth")?.addEventListener("change", (e) => { S.mtInMonth = e.target.checked; });

  const add = async () => {
    const input = $("#mtnew"), text = input.value.trim();
    if (!text) return input.focus();
    const btn = $("#mtaddbtn"); btn.disabled = true;
    const due = $("#mtdue").value, pillar = $("#mtcat").value, toMonth = $("#mtinmonth").checked;
    const created = await addTasks(store, [{ task: text, pillar, ...(due ? { due } : {}) }], `life-os: month-plan task`).catch(() => null);
    if (!created?.length) { btn.disabled = false; return err("Couldn't add it — try again."); }
    if (toMonth && !(await addToMonth(created[0]).catch(() => false))) err("Added to your list, but couldn't add it to the month.");
    flash(toMonth ? `Added, and in ${mon}.` : "Added to your list.");
    S.mtFocusNew = true;
    await redraw();
  };
  $("#mtaddbtn")?.addEventListener("click", add);
  $("#mtnew")?.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); add(); } });
  if (S.mtFocusNew) { S.mtFocusNew = false; $("#mtnew")?.focus({ preventScroll: true }); }

  box.querySelectorAll(".mtrow").forEach((row) => {
    const id = row.dataset.id, r = model.rows.find((x) => x.id === id && x.kind === row.dataset.kind);
    row.querySelector("button.mtdone")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      if (!(await setTaskStatus(store, [id], "done", "life-os: task done").catch(() => null))) { e.currentTarget.disabled = false; return err("Couldn't mark it done — try again."); }
      row.classList.add("gone"); flash("Done.");
      setTimeout(redraw, 350);
    });
    row.querySelector(".mtadd")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      let task = { id, task: r.text, pillar: r.pillar, status: "not_started" };
      if (r.kind === "plan") { // a career action becomes a task first (same id), so the week can pick it up
        const c = await addTasks(store, [{ id, task: r.text, pillar: r.pillar, due: r.due, source: "career" }], `life-os: month-plan career`).catch(() => null);
        if (!c?.length) { e.currentTarget.disabled = false; return err("Couldn't add it — try again."); }
        task = c[0];
      }
      if (!(await addToMonth(task).catch(() => false))) { e.currentTarget.disabled = false; return err("Couldn't add it to the month — try again."); }
      flash(`In ${mon}. You'll see it when you plan the week.`);
      await redraw();
    });
    row.querySelector(".mtx")?.addEventListener("click", async (e) => {
      const b = e.currentTarget;
      if (r.kind === "plan") { b.disabled = true; if (await dismissPlan(id).catch(() => false)) { flash(`Hidden for ${mon}.`); return redraw(); } b.disabled = false; return err("Couldn't hide it — try again."); }
      if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Delete?"; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ""; b.textContent = "×"; } }, 3000); return; }
      b.disabled = true;
      if (!(await removeTask(store, id).catch(() => null))) { b.disabled = false; return err("Couldn't delete it — try again."); }
      flash("Deleted from your list."); await redraw();
    });
  });
}
