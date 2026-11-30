// The discipline survey's logic (docs/discipline-survey.md): what the form starts from, the defaults the model
// applies, and the plan rows the answers become. Pure, so it runs in tests; the page is src/disciplinesurvey.js.
import { latestSubmissions } from "./sheets.js";
import { quarterOf } from "./live.js";
import { ENGAGEMENT, METHODS as METHOD_LEVEL } from "./model.js";

export const METHOD_KEYS = ["operative", "conceptual", "strategic", "comprehensive"];
// Headcount a strategic adjustment may add or remove per working method.
export const ADJUST_VALUES = [-2, -1, 0, 1, 2, 3, 4];
export const REASONS = {
  "Business development": "opening up a new type of project",
  "Expected project": "won or likely work not yet staffed",
  "Building a capability": "growing expertise the discipline lacks",
  "Winding down": "demand the discipline expects to fall away",
};
export const DEFAULT_RATIOS = [
  { level: 3, ratio: 7, method: "conceptual" },
  { level: 4, ratio: 6, method: "conceptual" },
  { level: 5, ratio: 5, method: "strategic" },
  { level: 6, ratio: 4, method: "comprehensive" },
];

export function nextQuarter(date) {
  return quarterOf(new Date(date.getFullYear(), date.getMonth() + 3, 1));
}

const latestStaffing = (staffing) => {
  const quarter = staffing.map((r) => r.quarter).sort().at(-1);
  return staffing.filter((r) => r.quarter === quarter);
};

// The teams that need a tech lead, with the working method the model assumes unless the plan says otherwise:
// conceptual for up to three people, strategic above, and a comprehensive lead for an engagement of several teams.
export function techLeadTeams(staffing) {
  const byTeam = Map.groupBy(latestStaffing(staffing), (r) => r.team);
  const teams = [...byTeam].map(([team, members]) => ({ team, project: members[0].project, size: members.length, default: members.length <= 3 ? "conceptual" : "strategic" }));
  const engagements = [...Map.groupBy(teams, (t) => t.project)]
    .filter(([, ts]) => ts.length > 1)
    .map(([project, ts]) => ({ team: `${project} / ${ENGAGEMENT}`, project, size: ts.reduce((n, t) => n + t.size, 0), default: "comprehensive" }));
  return [...teams, ...engagements].sort((a, b) => a.team.localeCompare(b.team));
}

export function reportsByLevel(staffing) {
  const counts = Object.fromEntries(DEFAULT_RATIOS.map((r) => [r.level, 0]));
  for (const r of latestStaffing(staffing)) if (Number(r.level) in counts) counts[Number(r.level)] += 1;
  return counts;
}

// As the model counts it: reports divided by the ratio, rounded up to a quarter person.
export const leadsNeeded = (reports, ratio) => (ratio > 0 ? Math.ceil((reports / ratio) * 4) / 4 : 0);

// What the form starts from: the latest submission for the latest quarter up to this one, so a quarter without
// changes repeats the last. Domains are mapped once, so they carry forward from every quarter.
export function startingPlan(plan, quarter) {
  const rows = latestSubmissions(plan.filter((r) => r.quarter <= quarter));
  const from = rows.map((r) => r.quarter).sort().at(-1) ?? null;
  const of = (kind) => rows.filter((r) => r.quarter === from && r.kind === kind);
  const adjustments = [...Map.groupBy(of("adjust"), (r) => r.subject)].map(([subject, rs]) => ({
    subject, values: Object.fromEntries(rs.map((r) => [r.method, { value: Number(r.value), reason: r.reason }])),
  }));
  const ratios = DEFAULT_RATIOS.map((d) => {
    const r = of("people-lead").find((x) => Number(x.subject) === d.level);
    return r ? { level: d.level, ratio: Number(r.value), method: r.method } : d;
  });
  const domains = Object.fromEntries(rows.filter((r) => r.kind === "domain").sort((a, b) => a.quarter.localeCompare(b.quarter)).map((r) => [r.subject, r.value]));
  const techLeads = {};
  for (const r of of("tech-lead")) {
    techLeads[r.subject] ??= {};
    if (r.method && Number(r.value) > 0) techLeads[r.subject][r.method] = Number(r.value);
  }
  // null: the last plan said nothing, so the form follows part 1 until changed.
  const newRows = of("new-people");
  const newPeople = newRows.length ? Object.fromEntries(newRows.map((r) => [Number(r.subject), Number(r.value)])) : null;
  return { from, adjustments, techLeads, ratios, domains, newPeople };
}

// Tech leads per team are method -> headcount. The default is exactly one at the default working method.
export const TECH_LEAD_COUNTS = [0, 1, 2, 3];
export const isDefaultLeads = (counts, def) => METHOD_KEYS.every((m) => (counts[m] ?? 0) === (m === def ? 1 : 0));

const row = (quarter, kind, subject, method, value, reason = "") => ({ quarter, kind, subject, method, value, reason });

// A team's tech leads as plan rows: one per working method with a headcount, or a single zero row for none.
const techLeadPlanRows = (quarter, team, counts) => {
  const set = METHOD_KEYS.filter((m) => counts[m] > 0);
  return set.length ? set.map((m) => row(quarter, "tech-lead", team, m, counts[m])) : [row(quarter, "tech-lead", team, "", 0)];
};

// answers: { adjustments: [{ subject, values: method -> { value, reason } }], techLeads: team -> method -> headcount
// (overrides only), ratios: [{ level, ratio, method }], newPeople: level -> net new engineers, domains: project ->
// domain }. One row per answer.
export function planRows(quarter, { adjustments = [], techLeads = {}, ratios = [], domains = {}, newPeople = {} }) {
  return [
    ...adjustments.flatMap(({ subject, values }) => METHOD_KEYS
      .filter((m) => values[m]?.value)
      .map((m) => row(quarter, "adjust", subject.trim(), m, values[m].value, values[m].reason))),
    ...Object.entries(techLeads).flatMap(([team, counts]) => techLeadPlanRows(quarter, team, counts)),
    ...ratios.map((r) => row(quarter, "people-lead", r.level, r.method, r.ratio)),
    ...Object.entries(newPeople).filter(([, n]) => n).map(([level, n]) => row(quarter, "new-people", Number(level), "", n)),
    ...Object.entries(domains).filter(([, d]) => d.trim()).map(([project, d]) => row(quarter, "domain", project, "", d.trim())),
  ];
}

// What stops the answers being saved, in words for the discipline head.
export function planProblems({ adjustments = [], ratios = [] }) {
  const problems = [];
  for (const { subject, values } of adjustments) {
    const set = METHOD_KEYS.filter((m) => values[m]?.value);
    if (set.length && !subject.trim()) problems.push("An adjustment has no expertise.");
    for (const m of set) if (subject.trim() && !values[m].reason) problems.push(`${subject.trim()}, ${m}: choose a reason.`);
  }
  for (const r of ratios) if (!Number.isInteger(r.ratio) || r.ratio < 1) problems.push(`Reports at level ${r.level}: reports per lead must be a whole number above 0.`);
  return problems;
}

// Headcount the strategic adjustments add or remove, as reports at the level of each working method.
export function plannedReports(adjustments = []) {
  const counts = Object.fromEntries(DEFAULT_RATIOS.map((r) => [r.level, 0]));
  for (const { values } of adjustments) for (const m of METHOD_KEYS) counts[METHOD_LEVEL[m]] += Number(values[m]?.value ?? 0);
  return counts;
}
export const withPlanned = (reports, planned) => Object.fromEntries(Object.entries(reports).map(([l, n]) => [l, Math.max(0, n + (planned[l] ?? 0))]));

// The people leads named in the staffing's people_lead column, by the working method their level allows, as the
// model counts them. known: false when the column is empty, as in a ds-staffing snapshot without it.
export function peopleLeadsToday(staffing) {
  const rows = latestStaffing(staffing);
  const leads = new Set(rows.map((r) => r.people_lead).filter(Boolean));
  const byMethod = {};
  for (const r of rows.filter((p) => leads.has(p.person))) {
    const m = METHOD_KEYS[Math.min(6, Math.max(3, Number(r.level))) - 3];
    byMethod[m] = (byMethod[m] ?? 0) + 1;
  }
  return { known: leads.size > 0, byMethod };
}
