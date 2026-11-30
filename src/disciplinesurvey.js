// The discipline survey as a working page (docs/discipline-survey.md), for discipline heads only. It starts from
// the last quarter's plan, so a quarter without changes is one click. On submit it shows the rows the answers would
// add to the plan tab; live, it saves them to the discipline sheet. The logic is in src/plan.js.
import { toCsv } from "./csv.js";
import { load, SHEET_LABEL } from "./source.js";
import { whoAmI, appendRows, withSheet, canEdit } from "./google.js";
import { PLAN_HEADER } from "./sheets.js";
import { readAreas } from "./areas.js";
import { METHOD_NAME, METHODS as METHOD_LEVEL } from "./model.js";
import { METHOD_KEYS, ADJUST_VALUES, REASONS, nextQuarter, startingPlan, techLeadTeams, reportsByLevel, leadsNeeded, planRows, planProblems, isDefaultLeads, TECH_LEAD_COUNTS, plannedReports, withPlanned, peopleLeadsToday } from "./plan.js";

const QUARTER = nextQuarter(new Date());
const nameOf = (method) => METHOD_NAME[METHOD_LEVEL[method]];
const quarterLabel = (q) => q.replace(/^(\d{4})-(Q\d)$/, "$2, $1");
const GIST = { operative: "level 3", conceptual: "level 4", strategic: "level 5", comprehensive: "level 6" };

const $ = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};
const options = (pairs, selected) => pairs.map(([value, label]) => {
  const o = $("option", { value }, label);
  o.selected = String(value) === String(selected);
  return o;
});
const methodOptions = (selected, first = []) => options([...first, ...METHOD_KEYS.map((m) => [m, nameOf(m)])], selected);

// Data: staffing for teams, projects and reports; the plan for where to start; buckets for the expertise names.
const session = await load(["staffing", "discipline-plan", "buckets", "areas"]);
const { data } = session;
const live = session.mode === "live";

async function isHead({ config, token }) {
  const id = config.sheets.discipline;
  try {
    return await withSheet(config, token, id, SHEET_LABEL.discipline, () => canEdit(token, id));
  } catch {
    return false;
  }
}
const form = document.getElementById("plan");
if (live && !(await isHead(session))) {
  form.replaceChildren($("section", {}, "Only discipline heads, who can edit the discipline sheet, can answer the discipline survey."));
  throw new Error("Not a discipline head.");
}

const staffing = data.staffing ?? [];
const plan = data["discipline-plan"] ?? [];
const start = startingPlan(plan, QUARTER);
document.getElementById("quarter").textContent = quarterLabel(QUARTER);
document.getElementById("start-note").textContent = start.from
  ? `Every part is optional. Answers start from the plan for ${quarterLabel(start.from)}: submit as it is to keep it, or change what differs.`
  : "Every part is optional. This is the first discipline survey, so it starts from the defaults.";

// ---- 1. Strategic adjustments: one card per expertise, a row per working method.
const areaInfo = readAreas(data.areas ?? []);
const expertiseNames = [...new Set([...(data.buckets ?? []).map((r) => r.bucket).filter(Boolean), ...areaInfo.buckets, ...start.adjustments.map((a) => a.subject)])].sort();
document.getElementById("expertise-list").replaceChildren(...expertiseNames.map((n) => $("option", { value: n })));
const adjustments = document.getElementById("adjustments");
const signed = (v) => (v > 0 ? `+${v}` : String(v));

function adjustmentCard({ subject = "", values = {} } = {}) {
  const card = $("div", { class: "adjustment" });
  const name = $("input", { type: "text", class: "subject", list: "expertise-list", value: subject, placeholder: "Expertise, e.g. AI engineering", "aria-label": "Expertise" });
  const remove = $("button", { type: "button", class: "link", "aria-label": "Remove this expertise" }, "Remove");
  remove.addEventListener("click", () => card.remove());
  const body = $("tbody");
  for (const m of METHOD_KEYS) {
    const value = $("select", { "data-method": m, class: "value", "aria-label": `${nameOf(m)}: headcount to add or remove` },
      ...options(ADJUST_VALUES.map((v) => [v, v === 0 ? "No change" : `${signed(v)} ${Math.abs(v) === 1 ? "person" : "people"}`]), values[m]?.value ?? 0));
    const reason = $("select", { "data-method": m, class: "reason wide", "aria-label": `${nameOf(m)}: reason` },
      ...options([["", "Choose a reason"], ...Object.entries(REASONS).map(([r, d]) => [r, `${r}: ${d}`])], values[m]?.reason ?? ""));
    const sync = () => {
      const v = Number(value.value);
      reason.disabled = v === 0;
      value.className = `value ${v > 0 ? "plus" : v < 0 ? "minus" : ""}`;
    };
    value.addEventListener("change", sync);
    sync();
    body.append($("tr", {}, $("td", {}, nameOf(m), $("span", { class: "def" }, GIST[m])), $("td", {}, value), $("td", {}, reason)));
  }
  const table = $("table", {}, $("thead", {}, $("tr", {}, $("th", {}, "Working method"), $("th", {}, "Headcount"), $("th", {}, "Reason"))), body);
  card.append($("div", { class: "head" }, name, remove), $("div", { class: "table-wrap" }, table));
  return card;
}
const addAdjustment = (a) => {
  const card = adjustmentCard(a);
  adjustments.append(card);
  return card;
};
for (const a of start.adjustments) addAdjustment(a);
document.getElementById("add-adjustment").addEventListener("click", () => addAdjustment().querySelector(".subject").focus());

const readAdjustments = () => [...adjustments.querySelectorAll(".adjustment")].map((card) => ({
  subject: card.querySelector(".subject").value,
  values: Object.fromEntries(METHOD_KEYS.map((m) => [m, {
    value: Number(card.querySelector(`.value[data-method="${m}"]`).value),
    reason: card.querySelector(`.reason[data-method="${m}"]`).value,
  }])),
}));

// ---- 2. Tech lead targets: per team, the project survey's people-needed grid without the coverage columns.
// Only teams that differ from the default are saved. Teams no longer staffed are dropped: the model can't use them.
const teams = techLeadTeams(staffing);
const techLeadBox = document.getElementById("tech-leads");
const tlSearch = document.getElementById("tl-search");
const tlChanged = document.getElementById("tl-changed");
const COUNT_LABEL = { 0: "None", 1: "1", 2: "2", 3: "3" };
const leadsText = (counts) => {
  const parts = METHOD_KEYS.filter((m) => counts[m] > 0).map((m) => `${counts[m]} ${nameOf(m).toLowerCase()}`);
  return parts.length ? parts.join(", ") : "No tech lead";
};
const teamCounts = (box) => Object.fromEntries(METHOD_KEYS.map((m) => [m, Number(box.querySelector(`input[data-method="${m}"]:checked`)?.value ?? 0)]));

function teamGrid(t, counts) {
  const key = t.team.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const head = $("tr", {}, $("th", {}, ""), ...TECH_LEAD_COUNTS.map((n) => $("th", {}, COUNT_LABEL[n])));
  const rows = METHOD_KEYS.map((m) => $("tr", {}, $("td", {}, nameOf(m), $("span", { class: "def" }, GIST[m])),
    ...TECH_LEAD_COUNTS.map((n) => {
      const input = $("input", { type: "radio", name: `tl-${key}-${m}`, value: n, "data-method": m, "aria-label": `${t.team}, ${nameOf(m)}: ${COUNT_LABEL[n]}` });
      input.checked = (counts[m] ?? 0) === n;
      return $("td", {}, input);
    })));
  return $("table", {}, $("caption", { class: "muted", style: "text-align:left" }, "Tech leads needed next quarter (headcount)"), head, ...rows);
}
for (const t of teams) {
  const initial = start.techLeads[t.team] ?? { [t.default]: 1 };
  const summary = $("summary", {}, $("span", { class: "name" }, t.team), $("span", { class: "muted" }, `${t.size} people`), $("span", { class: "leads" }));
  const box = $("details", { class: "team", "data-team": t.team }, summary, teamGrid(t, initial));
  const sync = () => {
    const counts = teamCounts(box);
    const changed = !isDefaultLeads(counts, t.default);
    box.classList.toggle("changed", changed);
    summary.querySelector(".leads").textContent = changed ? leadsText(counts) : `${leadsText(counts)} (default)`;
  };
  box.addEventListener("change", sync);
  sync();
  techLeadBox.append(box);
}
if (!teams.length) techLeadBox.append($("p", { class: "muted" }, "No staffing to list teams from."));
function filterTeams() {
  const q = tlSearch.value.trim().toLowerCase();
  for (const box of techLeadBox.querySelectorAll("details.team")) {
    box.hidden = (q && !box.dataset.team.toLowerCase().includes(q)) || (tlChanged.checked && !box.classList.contains("changed"));
  }
}
tlSearch.addEventListener("input", filterTeams);
tlChanged.addEventListener("change", filterTeams);
const readTechLeads = () => Object.fromEntries(teams
  .map((t) => [t, teamCounts(techLeadBox.querySelector(`details.team[data-team="${CSS.escape(t.team)}"]`))])
  .filter(([t, counts]) => !isDefaultLeads(counts, t.default))
  .map(([t, counts]) => [t.team, counts]));

// ---- 3. People leadership: per group of engineers being led, the leads they need, today's staffing plus the
// net new engineers expected (suggested from part 1). Today's people leads come from the staffing's people_lead column, if filled.
const reports = reportsByLevel(staffing);
const today = peopleLeadsToday(staffing);
const ratioBody = document.getElementById("ratios");
const ratioSummary = document.getElementById("ratio-summary");
document.getElementById("leads-source").textContent = today.known
  ? "People leads today: engineers named as someone's people lead in the staffing, at the working method their level allows."
  : "People leads today aren't known: the staffing snapshot has no People Lead column, so the chart can't show whether people leadership is covered.";
for (const r of start.ratios) {
  const group = `Level ${r.level} engineers`;
  const ratio = $("input", { type: "number", min: 1, step: 1, value: r.ratio, "data-level": r.level, class: "ratio", "aria-label": `${group}: one people lead looks after up to` });
  const method = $("select", { "data-level": r.level, class: "lead-method", "aria-label": `${group}: their people lead works at least at` }, ...methodOptions(r.method));
  // New engineers: follows part 1's per-area total until edited, since overlapping areas can share people.
  const fresh = $("input", { type: "number", step: 1, value: start.newPeople?.[r.level] ?? 0, "data-level": r.level, class: "new-people", "aria-label": `${group}: net new engineers next quarter` });
  if (start.newPeople) fresh.dataset.touched = "yes";
  fresh.addEventListener("input", () => (fresh.dataset.touched = "yes"));
  ratioBody.append($("tr", {}, $("td", {}, group), $("td", { class: "num" }, String(reports[r.level])),
    $("td", {}, fresh, $("span", { class: "def hint" })),
    $("td", {}, ratio, " engineers"), $("td", {}, method), $("td", { class: "num needed" })));
}
const readRatios = () => [...ratioBody.rows].map((tr) => ({
  level: Number(tr.querySelector(".ratio").dataset.level),
  ratio: Number(tr.querySelector(".ratio").value),
  method: tr.querySelector(".lead-method").value,
}));
const readNewPeople = () => Object.fromEntries([...ratioBody.querySelectorAll(".new-people")].map((i) => [Number(i.dataset.level), Math.trunc(Number(i.value) || 0)]));
function showLeads() {
  const fromAreas = plannedReports(readAdjustments());
  for (const input of ratioBody.querySelectorAll(".new-people")) {
    const level = Number(input.dataset.level);
    if (!input.dataset.touched) input.value = fromAreas[level];
    input.nextElementSibling.textContent = fromAreas[level] ? `Part 1 sums to ${signed(fromAreas[level])} across areas` : "";
  }
  const led = withPlanned(reports, readNewPeople());
  const total = {};
  for (const [i, r] of readRatios().entries()) {
    const n = leadsNeeded(led[r.level], r.ratio);
    ratioBody.rows[i].querySelector(".needed").textContent = r.ratio > 0 ? String(n) : "–";
    total[r.method] = (total[r.method] ?? 0) + n;
  }
  const methods = METHOD_KEYS.filter((m) => total[m] || today.byMethod[m]);
  ratioSummary.replaceChildren($("strong", {}, today.known ? "People leads needed (today):" : "People leads needed:"),
    ...methods.map((m) => $("span", {}, `${nameOf(m)} ${total[m] ?? 0}${today.known ? ` (${today.byMethod[m] ?? 0})` : ""}`)));
}
ratioBody.addEventListener("input", showLeads);
// Part 1 changes the headcount being led, so the table follows it, including adding and removing an expertise.
adjustments.addEventListener("change", showLeads);
new MutationObserver(showLeads).observe(adjustments, { childList: true });
showLeads();

// ---- 4. Domains: every staffed project, plus any mapped before.
const projects = [...new Set([...teams.filter((t) => !t.team.endsWith(" / Engagement")).map((t) => t.project), ...Object.keys(start.domains)])].sort();
const known = [...new Set(Object.values(start.domains).filter(Boolean))].sort();
document.getElementById("domain-list").replaceChildren(...known.map((d) => $("option", { value: d })));
const domainBody = document.getElementById("domains");
const unmapped = document.getElementById("domain-unmapped");
for (const p of projects) {
  const input = $("input", { type: "text", class: "wide", list: "domain-list", value: start.domains[p] ?? "", "data-project": p, "aria-label": `${p}: domain`, placeholder: "No domain" });
  const tr = $("tr", {}, $("td", {}, p), $("td", {}, input));
  input.addEventListener("input", () => tr.classList.toggle("changed", input.value.trim() !== (start.domains[p] ?? "")));
  domainBody.append(tr);
}
if (!projects.length) domainBody.append($("tr", {}, $("td", { colspan: 2, class: "muted" }, "No staffing to list projects from.")));
unmapped.addEventListener("change", () => {
  for (const input of domainBody.querySelectorAll("input")) input.closest("tr").hidden = unmapped.checked && Boolean(input.value.trim());
});
const readDomains = () => Object.fromEntries([...domainBody.querySelectorAll("input")].map((i) => [i.dataset.project, i.value]));

// ---- Submit
const readAnswers = () => ({ adjustments: readAdjustments(), techLeads: readTechLeads(), ratios: readRatios(), newPeople: readNewPeople(), domains: readDomains() });
const problemList = document.getElementById("problems");
const resultNote = document.getElementById("result-note");
const submitButton = form.querySelector("button[type=submit]");

// Live: appends the plan to the discipline sheet's plan tab, stamped with who and when. Only the latest
// submission per quarter counts when read.
async function save(rows) {
  const { config, token } = session;
  const me = await whoAmI(token);
  const at = new Date().toISOString();
  const stamped = rows.map((r) => ({ ...r, submitted_by: me, submitted_at: at }));
  await withSheet(config, token, config.sheets.discipline, SHEET_LABEL.discipline,
    () => appendRows(token, config.sheets.discipline, "plan", PLAN_HEADER, stamped));
}

form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const answers = readAnswers();
  const problems = planProblems(answers);
  problemList.replaceChildren(...problems.map((p) => $("li", {}, p)));
  if (problems.length) return;
  const rows = planRows(QUARTER, answers);
  document.getElementById("rows").textContent = toCsv(rows);
  document.getElementById("result").hidden = false;
  if (!live) return;
  submitButton.disabled = true;
  resultNote.textContent = "Saving…";
  try {
    await save(rows);
    resultNote.textContent = `Saved ${rows.length} rows for ${quarterLabel(QUARTER)}. Submitting again replaces them.`;
  } catch (err) {
    resultNote.textContent = `Not saved. ${err.message}`;
  } finally {
    submitButton.disabled = false;
  }
});
