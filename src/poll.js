// The offsite poll: its Google Form, the presentation sheet's formulas, and the Gemini workflow that maps free-text
// answers to areas and buckets. Pure, so it runs in tests. See docs/offsite-talk.md.
import { tabRange } from "./sheets.js";
import { METHOD_COLUMNS } from "./buckets.js";
import { METHOD_KEYS, techLeadTeams, reportsByLevel, leadsNeeded, startingPlan, plannedReports, withPlanned } from "./plan.js";
import { staffingFromSnapshot } from "./live.js";

// --- Leadership demand --------------------------------------------------------------------------------------------

// People leadership is a role the discipline staffs itself, so no project asks for it, but it is work at conceptual
// and above. Positions are worked out the way the discipline survey and model do (src/plan.js): people leads per
// level from the plan's ratios, over engineers at each level plus the planned headcount change. Each position counts
// as PEOPLE_LEAD_TIME of a person: leading is part of a lead's week, on top of their own work.
// Tech leads count the same way: one per team at its default working method (or the plan's override), and a
// comprehensive one per engagement of several teams, each as PEOPLE_LEAD_TIME of a person, for the leading on top of
// the work their team already counts them for.
// snapshot: the discipline sheet's staffing tab; plan: its plan tab. Counts only: no names leave the function.
export const LEADERSHIP_TAB = "leadership";
export const PEOPLE_LEAD_TIME = 0.1;

// How each level spends its week across the working methods, in percent: a discipline judgement, not data, editable
// beside the other settings, in the settings tab's WEIGHTS_RANGE. Written once with these starting values (or the
// values from the level-weights tab earlier versions used); each row should sum to 100.
// Level 3 stands for 3 and below; levels above 6 are left out.
export const WEIGHTS_TAB = "level-weights";
export const WEIGHTS_RANGE = "D1:H5";
export const WEIGHTS_HEADER = ["level", "operative", "conceptual", "strategic", "comprehensive"];
// Numbers as numbers, so the sheet stores them as numbers.
export const weightValues = (rows) => [WEIGHTS_HEADER, ...rows.map((r) => WEIGHTS_HEADER.map((h) => (r[h] === undefined || r[h] === "" ? "" : Number(r[h]))))];
// Whether a stored weights range (as readRange gives it) holds any weight as text, such as "80" rather than 80.
export const weightsAsText = (values) => values.slice(1).some((r) => r.some((v) => typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))));
export const DEFAULT_WEIGHTS = [
  { level: "3", operative: "80", conceptual: "20", strategic: "0", comprehensive: "0" },
  { level: "4", operative: "40", conceptual: "50", strategic: "10", comprehensive: "0" },
  { level: "5", operative: "20", conceptual: "40", strategic: "35", comprehensive: "5" },
  { level: "6", operative: "10", conceptual: "25", strategic: "40", comprehensive: "25" },
];
export function leadershipDemand(snapshot, plan, quarter) {
  // The model reads levels as numbers; the snapshot may say "L5" or "Level 5".
  const numbered = snapshot.map((r) => ({ ...r, Level: String(r.Level ?? "").match(/\d+/)?.[0] ?? "" }));
  const staffing = staffingFromSnapshot(numbered, quarter);
  const { techLeads, ratios, adjustments } = startingPlan(plan, quarter);
  const positions = Object.fromEntries(METHOD_KEYS.map((m) => [m, 0]));
  const reports = withPlanned(reportsByLevel(staffing), plannedReports(adjustments));
  for (const r of ratios) positions[r.method] += leadsNeeded(reports[r.level] ?? 0, r.ratio);
  const round = (n) => String(Math.round(n * 100) / 100);
  const tech = Object.fromEntries(METHOD_KEYS.map((m) => [m, 0]));
  for (const team of techLeadTeams(staffing)) {
    const counts = techLeads[team.team] ?? { [team.default]: 1 };
    for (const m of METHOD_KEYS) tech[m] += counts[m] ?? 0;
  }
  return METHOD_KEYS.map((m) => ({
    method: m, people_leads: round(positions[m]), tech_leads: round(tech[m]), leadership_time: round((positions[m] + tech[m]) * PEOPLE_LEAD_TIME),
  }));
}

// Question titles are also the response sheet's column headers, which the formulas look up by name.
export const DIRECTION = "Which area of expertise would you most like to grow in over the next year?";
export const PROJECT_AREAS = ["Area 1", "Area 2", "Area 3"];
export const DISCIPLINE = "Which area of expertise will we need in a year that few or no projects ask for today?";
const PROJECTS_SECTION = "What do our projects need most right now?";
const DISCIPLINE_SECTION = "Looking a year ahead";

// Which question an answer belongs to, as the presentation sheet labels it.
export const QUESTIONS = { direction: "direction", projects: "projects", discipline: "discipline" };
export const COLUMNS = [[DIRECTION, QUESTIONS.direction], ...PROJECT_AREAS.map((a) => [a, QUESTIONS.projects]), [DISCIPLINE, QUESTIONS.discipline]];

// What Gemini, or the mapping tab, says for an answer that names no area: "don't know", blank, a joke.
export const UNSURE = "unsure";
export const NO_BUCKET = "none";
export const MAPPING_HEADER = ["answer", "area", "bucket"];

export const POLL_INFO = {
  title: "Engineering expertise: what do you see?",
  description: "Three short questions, in your own words. Anonymous: no names or emails are collected.",
};

const text = (title, required, description) => ({
  title,
  ...(description ? { description } : {}),
  questionItem: { question: { required, textQuestion: { paragraph: false } } },
});

// One section per question, so each is answered before the next is seen. Own direction comes first, before
// thinking about demand can shape it.
export function pollItems() {
  return [
    text(DIRECTION, false, "One area, in your own words. “Don't know yet” is a fine answer."),
    { title: PROJECTS_SECTION, description: "Up to three areas of expertise, in your own words.", pageBreakItem: {} },
    ...PROJECT_AREAS.map((a, i) => text(a, i === 0)),
    { title: DISCIPLINE_SECTION, pageBreakItem: {} },
    text(DISCIPLINE, true, "One area, in your own words."),
  ];
}

// --- Presentation sheet -------------------------------------------------------------------------------------------

export const SETTINGS_HEADER = ["setting", "value"];
// B2: the quarter the findings are for.
export const settingsRows = (quarter) => [{ setting: "quarter", value: quarter }];
const QUARTER = "'settings'!B2";
// How many buckets each top list holds: the projects' list (most demand) and leadership's strategic growth areas.
const RANKED = 5;

const quote = (s) => `"${s.replaceAll('"', '""')}"`;
const row = (values) => `{${values.map(quote).join(",")}}`;
const column = (values) => `{${values.map(quote).join(";")}}`;

// LET and LAMBDA names: Sheets rejects names that read as a cell reference or R1C1 (c, r, rc, ab, an…) with
// #NAME?, and names shadowing a function (rows, all…) are fragile. So every name here is snake_case with an
// underscore, which can be neither.

// A whole tab with a header row as a LET prelude, every name prefixed: <p>_head the header, <p>_body the rows with a
// first cell, <p>_col(name) a column by header. No DROP: Sheets doesn't have it.
const table = (tab, p) => `${p}_data, ${tabRange(tab)}!A:Z, ${p}_head, CHOOSEROWS(${p}_data, 1),
  ${p}_body, FILTER(${p}_data, SEQUENCE(ROWS(${p}_data)) > 1, CHOOSECOLS(${p}_data, 1) <> ""),
  ${p}_col, LAMBDA(col_name, CHOOSECOLS(${p}_body, XMATCH(col_name, ${p}_head)))`;

// The aggregate sheet's tabs, imported as they are. Each needs one "Allow access" click in the presentation sheet.
export const IMPORTS = ["demand", "plan", "areas", "buckets", "bucket-history"];
const importFormula = (aggregateId, tab) => `=IMPORTRANGE(${quote(aggregateId)}, ${quote(`${tabRange(tab)}!A:Z`)})`;

// Demand for the chosen quarter, one submission per team: the latest, as a team that submits again replaces its
// answers but older sheets can hold both. Same columns as the demand tab.
const PROJECTS = `=LET(${table("demand", "dem")},
  dem_kept, FILTER(dem_body, dem_col("quarter") = ${QUARTER}),
  dem_team, CHOOSECOLS(dem_kept, XMATCH("team", dem_head)), dem_at, CHOOSECOLS(dem_kept, XMATCH("submitted_at", dem_head)),
  dem_latest, MAP(dem_team, LAMBDA(one_team, INDEX(SORT(FILTER(dem_at, dem_team = one_team), 1, FALSE), 1, 1))),
  VSTACK(dem_head, FILTER(dem_kept, dem_at = dem_latest)))`;

// One row per team and area it picked, with whether it ticked the area critical.
const PROJECT_AREAS_FORMULA = `=LET(${table("projects", "prj")},
  prj_team, prj_col("team"), prj_areas, prj_col("areas"), prj_crit, prj_col("critical"),
  split_list, LAMBDA(list_text, IF(TRIM(list_text) = "", "", TRIM(TOCOL(SPLIT(list_text, ";"))))),
  team_areas, REDUCE(${row(["team", "area", "critical"])}, SEQUENCE(ROWS(prj_body)), LAMBDA(acc_rows, row_i, LET(
    row_areas, split_list(INDEX(prj_areas, row_i, 1)),
    IF(INDEX(row_areas, 1, 1) = "", acc_rows, VSTACK(acc_rows, HSTACK(IF(SEQUENCE(ROWS(row_areas)), INDEX(prj_team, row_i, 1)), row_areas,
      IF(ISNUMBER(XMATCH(row_areas, split_list(INDEX(prj_crit, row_i, 1)))), "yes", ""))))))),
  UNIQUE(team_areas))`;

// Findings: areas by how many teams picked them.
// % of teams: of the teams that answered for the quarter (every team in the projects tab), the share that picked the area.
const FINDINGS_AREAS = `=LET(${table("projects", "prj")}, team_total, ROWS(UNIQUE(prj_col("team"))),
  pa_rows, FILTER('project-areas'!A2:C, 'project-areas'!B2:B <> ""),
  pa_team, CHOOSECOLS(pa_rows, 1), pa_area, CHOOSECOLS(pa_rows, 2), pa_crit, CHOOSECOLS(pa_rows, 3),
  area_list, UNIQUE(pa_area),
  team_count, MAP(area_list, LAMBDA(one_area, ROWS(UNIQUE(FILTER(pa_team, pa_area = one_area))))),
  crit_count, MAP(area_list, LAMBDA(one_area, SUM((pa_area = one_area) * (pa_crit = "yes")))),
  VSTACK(${row(["area", "teams", "teams marking it critical", "% of teams"])},
    SORT(HSTACK(area_list, team_count, crit_count, IF(team_total = 0, 0 * team_count, ROUND(100 * team_count / team_total, 1))), 2, FALSE, 3, FALSE)))`;

// Teams with rows where prj_key is the_key, and also holds (an array of TRUE/FALSE): 0 when none.
const teamsWhere = (also = "") => `IFERROR(ROWS(UNIQUE(FILTER(prj_team, prj_key = the_key${also}))), 0)`;
// The bucket a demand row's expertise counts towards. Usually it is one already. It isn't for an area a team
// wrote in and answered on its own ("None of these"), or one from before the last regrouping: those go to the
// bucket the areas tab now puts them in (through other names too), or where the bucket history says a former
// bucket went. One still in no bucket shows as "<area> (no bucket)", as the poll's answers do.
// In order: a current bucket stays; a former bucket the history knows goes where it went (explicit, so it wins);
// an area goes to its bucket; and a former bucket the history doesn't know (renamed by hand in the buckets tab, which
// records no history) goes where most of the areas the team picked in it are now. picked: the row's areas column.
const BUCKET_KEY = `${table("areas", "are")}, ${table("buckets", "bkt")}, ${table("bucket-history", "his")},
  official, IFERROR(bkt_col("bucket"), ""),
  listed, LAMBDA(b, AND(b <> "", ISNUMBER(XMATCH(b, official)))),
  area_bucket_of, LAMBDA(some_area, LET(
    canon_area, IFERROR(XLOOKUP(some_area, are_col("area"), IF(are_col("same_as") <> "", are_col("same_as"), are_col("area"))), some_area),
    IFERROR(XLOOKUP(canon_area, are_col("area"), are_col("bucket")), ""))),
  bucket_key, LAMBDA(some_name, picked, LET(
    moved_to, IFERROR(XLOOKUP(some_name, his_col("bucket"), his_col("now")), ""),
    area_bucket, area_bucket_of(some_name),
    picked_buckets, IFERROR(FILTER(MAP(TRIM(TOCOL(SPLIT(picked, ";"))), area_bucket_of), MAP(MAP(TRIM(TOCOL(SPLIT(picked, ";"))), area_bucket_of), listed)), ""),
    picked_bucket, IF(INDEX(picked_buckets, 1, 1) = "", "", LET(
      picked_unique, UNIQUE(picked_buckets),
      INDEX(SORT(HSTACK(picked_unique, MAP(picked_unique, LAMBDA(one_bucket, SUM(--(picked_buckets = one_bucket))))), 2, FALSE), 1, 1))),
    IF(OR(listed(some_name), some_name = "Domain expertise"), some_name,
      IF(listed(moved_to), moved_to, IF(listed(area_bucket), area_bucket, IF(picked_bucket <> "", picked_bucket, some_name & " (no bucket)"))))))`;

// The projects tab's columns these findings need, keyed by key_column (expertise, as buckets, or method).
const findingsPrelude = (keyColumn) => `${table("projects", "prj")},${keyColumn === "expertise" ? ` ${BUCKET_KEY},` : ""}
  prj_team, prj_col("team"), prj_key, ${keyColumn === "expertise" ? 'MAP(prj_col("expertise"), prj_col("areas"), bucket_key)' : `prj_col(${quote(keyColumn)})`}, prj_cover, prj_col("coverage"),
  prj_people, IFERROR(VALUE(prj_col("people")), 0),
  prj_short, (prj_cover = "critical") + (prj_cover = "under")`;
const PER_KEY = {
  teams: `LAMBDA(the_key, ${teamsWhere()})`,
  people: "LAMBDA(the_key, SUM((prj_key = the_key) * prj_people))",
  short: "LAMBDA(the_key, SUM((prj_key = the_key) * prj_short * prj_people))",
  critical: `LAMBDA(the_key, ${teamsWhere(', prj_cover = "critical"')})`,
};

// Findings: buckets by how many teams need them, with headcount and how much of it is short. The rank decides
// which buckets are "the projects' list" in the comparisons: the top RANKED.
// Every bucket shows, a bucket no team asked for with zeros: that is a finding too.
const FINDINGS_BUCKETS = `=LET(${findingsPrelude("expertise")},
  every_key, VSTACK(IFERROR(bkt_col("bucket"), ""), prj_key),
  key_list, UNIQUE(FILTER(every_key, every_key <> "")),
  sorted_rows, SORT(HSTACK(key_list, MAP(key_list, ${PER_KEY.teams}), MAP(key_list, ${PER_KEY.people}), MAP(key_list, ${PER_KEY.short}), MAP(key_list, ${PER_KEY.critical})), 2, FALSE, 3, FALSE),
  VSTACK(${row(["bucket", "teams", "people needed", "people needed in rows marked critical or under", "teams marking a row critical", "rank"])},
    HSTACK(sorted_rows, SEQUENCE(ROWS(sorted_rows)))))`;

// Findings: headcount per working method, most senior first, against the discipline's own shape. Demand is not a
// count of people: each team answers per bucket, so one person working in several buckets, or at several working
// methods, counts in each. So both sides are compared as shares of their own total.
// The discipline's shape: active engineers in the discipline sheet's staffing tab, each once, by level, read straight
// from that sheet inside the formula so no names or emails land in this one. Levels map to working methods as the
// level structure does: 3 operative, 4 conceptual, 5 strategic, 6 comprehensive; below 3 counts as operative, above
// 6 is left out. So is a level without a number.
export const METHODS_NOTE = "Demand is what projects asked for, plus the strategic change the discipline plans (a planned reduction subtracts, never below zero), plus leadership: the people leads the plan's ratios call for and one tech lead per team, each counted as 10% of a person's time for the leading on top of their own work. Work that projects don't ask for by name, such as cross-team architecture or mentoring, is still not counted. Demand counts overlap: one person doing more than one job, or working at more than one level, counts in each. So both sides are shown as a share of their own total. Engineers' levels map to working methods: 3 or below operative, 4 conceptual, 5 strategic, 6 comprehensive. Engineers above level 6 are left out. The engineers' current level mix spreads each level across the working methods by the weights in the settings tab: a judgement of how levels spend their week, not measured.";
const METHODS_TOP_FIRST = [...METHOD_COLUMNS].reverse();
const findingsMethods = (disciplineId) => `=LET(${findingsPrelude("method")},
  key_list, ${column(METHODS_TOP_FIRST)},
  need_count, MAP(key_list, ${PER_KEY.people}),
  st_data, IMPORTRANGE(${quote(disciplineId)}, "'staffing'!A:Z"), st_head, CHOOSEROWS(st_data, 1),
  st_body, FILTER(st_data, SEQUENCE(ROWS(st_data)) > 1, CHOOSECOLS(st_data, 1) <> ""),
  st_col, LAMBDA(col_name, CHOOSECOLS(st_body, XMATCH(col_name, st_head))),
  st_people, UNIQUE(FILTER(HSTACK(LOWER(st_col("Email")), st_col("Level") & ""),
    st_col("Status") = "Active", REGEXMATCH(st_col("Department") & "", "^Engineering(\\s*/|$)"))),
  st_level, IFERROR(VALUE(REGEXEXTRACT(CHOOSECOLS(st_people, 2), "\\d+")), 0),
  st_method, IF(st_level = 0, "", IF(st_level <= 3, "operative", IF(st_level = 4, "conceptual", IF(st_level = 5, "strategic", IF(st_level = 6, "comprehensive", ""))))),
  eng_count, MAP(key_list, LAMBDA(the_key, SUM(--(st_method = the_key)))),
  w_data, 'settings'!D1:H, w_head, CHOOSEROWS(w_data, 1),
  w_body, IFERROR(FILTER(w_data, SEQUENCE(ROWS(w_data)) > 1, CHOOSECOLS(w_data, 1) <> ""), {"", "0", "0", "0", "0"}),
  st_band, IF(st_level = 0, 0, IF(st_level <= 3, 3, IF(st_level <= 6, st_level, 0))),
  time_count, MAP(key_list, LAMBDA(the_key, SUM(MAP(CHOOSECOLS(w_body, 1), CHOOSECOLS(w_body, XMATCH(the_key, w_head)),
    LAMBDA(w_level, w_share, SUM(--(st_band = IFERROR(VALUE(w_level), -1))) * IFERROR(VALUE(w_share), 0) / 100))))),
  st_status, IF(ISERROR(INDEX(st_data, 1, 1)),
    "Engineers: the staffing tab can't be read yet. Click the cell in ${STAFFING_ACCESS_CELL} on this tab and choose Allow access.",
    IF(ISERROR(INDEX(st_people, 1, 1)),
      "Engineers: none found. The staffing tab needs Status = Active and a Department starting with Engineering.",
      "Engineers counted: " & SUM(eng_count) & " active, each once." & IF(ROWS(st_people) > SUM(eng_count), " " & (ROWS(st_people) - SUM(eng_count)) & " left out: above level 6, or no number in their Level.", ""))),
  dl_rows, IFERROR(FILTER('discipline-list'!A2:E, 'discipline-list'!A2:A <> ""), ${row(["", "", "", "", "0"])}),
  plan_change, MAP(key_list, LAMBDA(the_key, SUM((CHOOSECOLS(dl_rows, 3) = the_key) * IFERROR(VALUE(CHOOSECOLS(dl_rows, 5)), 0)))),
  lead_rows, IFERROR(FILTER('leadership'!A2:D, 'leadership'!A2:A <> ""), {"", "0", "0", "0"}),
  lead_count, MAP(key_list, LAMBDA(the_key, SUM((CHOOSECOLS(lead_rows, 1) = the_key) * IFERROR(VALUE(CHOOSECOLS(lead_rows, 4)), 0)))),
  total_count, IF(need_count + plan_change + lead_count < 0, 0, need_count + plan_change + lead_count),
  VSTACK(${row(["working method", "teams", "people needed (overlapping)", "of which in rows marked critical or under", "strategic change", "leadership (10% of a person per people or tech lead)", "total", "% of demand", "% of engineers (by level)", "% engineers current level mix"])},
    HSTACK(key_list, MAP(key_list, ${PER_KEY.teams}), need_count, MAP(key_list, ${PER_KEY.short}), plan_change, lead_count, total_count, ${percentOf("total_count")}, ${percentOf("eng_count")}, ${percentOf("time_count")}),
    ${row(["", "", "", "", "", "", "", "", "", ""])},
    HSTACK(${quote(METHODS_NOTE)}, "", "", "", "", "", "", "", "", ""),
    HSTACK(st_status, "", "", "", "", "", "", "", "", "")))`;

// Google shows its "Allow access" button only on a cell whose own error comes from IMPORTRANGE, never on one nested
// in a bigger formula. So this cell imports just the staffing tab's first header (a column name, nobody's data):
// allowing it once lets the formula above read the tab too.
export const STAFFING_ACCESS_CELL = "L1";

// A copy of the level weights below the table, for the weights chart: "Level n" labels (a bare number would make the
// chart's axis numeric), most senior first, so level 6 is at the top.
export const WEIGHTS_CHART_CELL = "A11";
const WEIGHTS_CHART_DATA = `=ARRAYFORMULA(VSTACK(${row(WEIGHTS_HEADER)},
  SORT(HSTACK("Level " & 'settings'!D2:D5, 'settings'!E2:H5), 1, FALSE)))`;
const staffingAccess = (disciplineId) => `=IMPORTRANGE(${quote(disciplineId)}, "'staffing'!A1")`;

// Findings: areas teams added that the area list doesn't hold yet. Once regrouped, an added area joins the list
// and drops out of here.
const FINDINGS_NEW = `=LET(${table("areas", "are")},
  pa_area, 'project-areas'!B2:B, area_list, UNIQUE(FILTER(pa_area, pa_area <> "")),
  VSTACK("added by teams, not yet in the area list", IFERROR(FILTER(area_list, ISNA(XMATCH(area_list, are_col("area")))), "(none)")))`;

// An area's bucket from the imported areas tab, or the name itself when it is a bucket or in none.
const BUCKET_OF = `bucket_of, LAMBDA(some_name, LET(found_bucket, IFNA(XLOOKUP(some_name, are_col("area"), are_col("bucket")), ""), IF(found_bucket = "", some_name, found_bucket)))`;

// The discipline plan's strategic adjustments for the quarter, per subject, working method and reason, grouped by
// bucket with its working methods in order. Columns: subject, bucket, working method, reason, headcount change.
const DISCIPLINE_LIST = `=IFERROR(LET(${table("plan", "pln")}, ${table("areas", "are")}, ${BUCKET_OF},
  pln_kept, FILTER(pln_body, pln_col("quarter") = ${QUARTER}, pln_col("kind") = "adjust"),
  kept_col, LAMBDA(col_name, CHOOSECOLS(pln_kept, XMATCH(col_name, pln_head))),
  pln_subject, kept_col("subject"), pln_method, kept_col("method"), pln_reason, kept_col("reason"), pln_value, IFERROR(VALUE(kept_col("value")), 0),
  key_rows, UNIQUE(HSTACK(pln_subject, pln_method, pln_reason)),
  key_subject, CHOOSECOLS(key_rows, 1), key_method, CHOOSECOLS(key_rows, 2), key_reason, CHOOSECOLS(key_rows, 3),
  key_change, MAP(key_subject, key_method, key_reason, LAMBDA(one_subject, one_method, one_reason,
    SUM((pln_subject = one_subject) * (pln_method = one_method) * (pln_reason = one_reason) * pln_value))),
  method_rank, IFNA(XMATCH(key_method, ${column(METHOD_COLUMNS)}), 9),
  key_bucket, MAP(key_subject, bucket_of),
  VSTACK(${row(["subject", "bucket", "working method", "reason", "headcount change"])},
    CHOOSECOLS(SORT(HSTACK(key_subject, key_bucket, key_method, key_reason, key_change, method_rank), 2, TRUE, 6, TRUE), 1, 2, 3, 4, 5))), "No strategic adjustments for this quarter yet.")`;

// The plan per bucket and working method, one column per method, for the stacked chart.
const DISCIPLINE_BY_METHOD = `=IFERROR(LET(dl_rows, FILTER('discipline-list'!A2:E, 'discipline-list'!A2:A <> ""),
  dl_bucket, CHOOSECOLS(dl_rows, 2), dl_method, CHOOSECOLS(dl_rows, 3), dl_value, IFERROR(VALUE(CHOOSECOLS(dl_rows, 5)), 0),
  key_list, UNIQUE(dl_bucket), method_list, ${row(METHOD_COLUMNS)},
  VSTACK(HSTACK("bucket", method_list),
    HSTACK(key_list, MAKEARRAY(ROWS(key_list), COLUMNS(method_list), LAMBDA(row_i, col_j,
      SUM((dl_bucket = INDEX(key_list, row_i, 1)) * (dl_method = INDEX(method_list, 1, col_j)) * dl_value)))))), "No strategic adjustments for this quarter yet.")`;

// Every poll answer, one per row: question, answer, the area it names, and its bucket. The mapping tab (Gemini's,
// via the portal) wins; otherwise an answer naming an area or one of its other names exactly is matched here.
// A blank answer to the first question counts as unsure: it is optional, and "don't know yet" is a fine answer.
// Answers come from the form's responses tab, when linked, and the dummy-responses tab: an empty or missing source
// gives the NONE marker, which is left out.
export function answersFormula(responsesTab) {
  const sources = [responsesTab, DUMMY_TAB].filter(Boolean);
  const one = ([title, label]) => `one_question(${quote(title)}, ${quote(label)})`;
  return `=IFERROR(LET(${sources.map((tab, i) => table(tab, `src${i}`)).join(", ")}, ${table("areas", "are")}, ${table("buckets", "bkt")},
  official, IFERROR(bkt_col("bucket"), ""),
  one_question, LAMBDA(col_name, q_label, LET(q_values, VSTACK(${sources.map((_, i) => `IFERROR(TRIM(src${i}_col(col_name)), "${NONE}")`).join(", ")}), HSTACK(IF(SEQUENCE(ROWS(q_values)), q_label), q_values))),
  all_answers, VSTACK(${COLUMNS.map(one).join(", ")}),
  kept_answers, FILTER(all_answers, CHOOSECOLS(all_answers, 2) <> "${NONE}", (CHOOSECOLS(all_answers, 1) = ${quote(QUESTIONS.direction)}) + (CHOOSECOLS(all_answers, 2) <> "")),
  ans_question, CHOOSECOLS(kept_answers, 1), ans_text, CHOOSECOLS(kept_answers, 2), ans_key, LOWER(ans_text),
  map_rows, 'mapping'!A2:C, map_key, LOWER(TRIM(CHOOSECOLS(map_rows, 1))),
  area_names, are_col("area"), area_same, are_col("same_as"), area_canon, IF(area_same <> "", area_same, area_names),
  ans_area, MAP(ans_key, LAMBDA(one_key, IF(one_key = "", ${quote(UNSURE)}, IFNA(XLOOKUP(one_key, map_key, CHOOSECOLS(map_rows, 2)), IFNA(XLOOKUP(one_key, LOWER(area_names), area_canon), ""))))),
  ans_bucket, MAP(ans_key, ans_area, LAMBDA(one_key, one_area, IFNA(XLOOKUP(one_key, map_key, CHOOSECOLS(map_rows, 3)), IFNA(XLOOKUP(one_area, area_names, are_col("bucket")), "")))),
  ans_group, MAP(ans_area, ans_bucket, LAMBDA(one_area, one_bucket, IF(OR(one_area = ${quote(UNSURE)}, one_bucket = ${quote(UNSURE)}), ${quote(UNSURE)},
    IF(ISNUMBER(XMATCH(one_bucket, official)), one_bucket, IF(one_area = "", "(not grouped yet)", one_area & " (no bucket)"))))),
  VSTACK(${row(["question", "answer", "area", "bucket"])}, HSTACK(ans_question, ans_text, ans_area, ans_group))), "No answers yet.")`;
}

// The bucket column of the answers to one question, or a single blank when there are none.
const answered = (question) => `ans_bucket, IFERROR(FILTER('answers'!D2:D, 'answers'!A2:A = ${quote(question)}), "")`;
const votesFor = "MAP(key_list, LAMBDA(the_key, SUM(--(ans_bucket = the_key))))";

// Normalised so the two sides compare: each bucket's share of its side's total, in percent to one decimal. The
// projects' side counts team picks of a bucket, so a team needing three buckets counts in each; both sides sum to 100.
// An all-zero side gives zeros, one per row: a single 0 would leave the rest of the column #N/A.
const percentOf = (counts) => `IF(SUM(${counts}) = 0, 0 * ${counts}, ROUND(100 * ${counts} / SUM(${counts}), 1))`;

// The buckets on either side, without the poll's unsure answers, which name no bucket.
const KEYS_WITHOUT_UNSURE = (side) => `key_all, VSTACK(${side}, ans_bucket),
  key_list, UNIQUE(FILTER(key_all, key_all <> "", key_all <> ${quote(UNSURE)}))`;

// Reveal: the projects' answer (findings-buckets) next to the poll's predictions of it.
// A bucket is on the projects' list when it is in the top RANKED of findings-buckets and some team needs it.
const COMPARE_PROJECTS = `=LET(fb_rows, FILTER('findings-buckets'!A2:F, 'findings-buckets'!A2:A <> ""), fb_name, CHOOSECOLS(fb_rows, 1),
  ${answered(QUESTIONS.projects)},
  ${KEYS_WITHOUT_UNSURE("fb_name")},
  team_count, MAP(key_list, LAMBDA(the_key, IFNA(XLOOKUP(the_key, fb_name, CHOOSECOLS(fb_rows, 2)), 0))),
  on_list, MAP(key_list, team_count, LAMBDA(the_key, the_count, LET(the_rank, IFNA(XLOOKUP(the_key, fb_name, CHOOSECOLS(fb_rows, 6)), 0),
    IF(AND(the_count > 0, the_rank > 0, the_rank <= ${RANKED}), "yes", "")))),
  vote_count, ${votesFor},
  VSTACK(${row(["bucket", "project teams", "on the projects' list", "poll answers", "% of project demand", "% of poll answers"])},
    SORT(HSTACK(key_list, team_count, on_list, vote_count, ${percentOf("team_count")}, ${percentOf("vote_count")}), 2, FALSE, 4, FALSE)))`;
// For the slides, A1:C6 goes in a table chart added by hand (Insert > Chart > Table): the Sheets API can't make one.
// Reveal: leadership's top growth buckets next to the poll's top predictions, ranked by answers. Ranks only: the two
// sides count different things, so their numbers don't compare. Leadership's ranking is typed by hand into B2:B6, in
// order: set-up writes only its header, so a re-run keeps it. Unsure or ungrouped answers name no bucket; ties go
// alphabetically.
export const DISCIPLINE_CELLS = { leadership: "B1", poll: "C1" };
export const LEADERSHIP_HEADER = "leadership top 5";
const COMPARE_DISCIPLINE_RANKS = `=VSTACK("rank", SEQUENCE(${RANKED}))`;
const COMPARE_DISCIPLINE_POLL = `=LET(${answered(QUESTIONS.discipline)},
  poll_keys, UNIQUE(ans_bucket),
  poll_count, MAP(poll_keys, LAMBDA(the_key, SUM(IF(ans_bucket = the_key, 1, 0)))),
  poll_sorted, SORT(HSTACK(poll_keys, poll_count), 2, FALSE, 1, TRUE),
  poll_name, CHOOSECOLS(poll_sorted, 1),
  poll_top, IFERROR(FILTER(poll_name, poll_name <> "", poll_name <> ${quote(UNSURE)}, poll_name <> "(not grouped yet)"), "(no answers yet)"),
  VSTACK("what you think will matter", MAP(SEQUENCE(${RANKED}), LAMBDA(the_rank, IFERROR(INDEX(poll_top, the_rank, 1), "")))))`;
// Worded as the slides say it: the projects' list is the project top 5, the strategic growth areas leadership's top 5.
export const DIRECTION_GROUPS = ["in both leadership & project top 5", "in project top 5 only", "in leadership top 5 only", "the rest", "don't know yet", "not grouped yet"];
// What the direction counts, grid and treemap show: "don't know yet" says nothing about where people want to go.
const SHOWN_GROUPS = DIRECTION_GROUPS.filter((g) => g !== DIRECTION_GROUPS[4]);

// Each direction answer (its bucket) and the group it falls in against both lists: the start of all three
// compare-direction formulas.
const DIRECTION_PRELUDE = `${answered(QUESTIONS.direction)},
  on_projects, IFERROR(FILTER('compare-projects'!A2:A, 'compare-projects'!C2:C = "yes"), ""),
  on_discipline, IFERROR(FILTER('compare-discipline'!B2:B${1 + RANKED}, 'compare-discipline'!B2:B${1 + RANKED} <> ""), ""),
  ans_group, MAP(ans_bucket, LAMBDA(the_key, IF(the_key = ${quote(UNSURE)}, ${quote(DIRECTION_GROUPS[4])}, IF(the_key = "(not grouped yet)", ${quote(DIRECTION_GROUPS[5])},
    LET(in_p, ISNUMBER(XMATCH(the_key, on_projects)), in_d, ISNUMBER(XMATCH(the_key, on_discipline)),
      IF(AND(in_p, in_d), ${quote(DIRECTION_GROUPS[0])}, IF(in_p, ${quote(DIRECTION_GROUPS[1])}, IF(in_d, ${quote(DIRECTION_GROUPS[2])}, ${quote(DIRECTION_GROUPS[3])})))))))),
  group_count, LAMBDA(one_label, SUM(--(ans_group = one_label)))`;

// Reveal: where people want to grow, against both lists. Counts people, as the question takes one answer each.
const COMPARE_DIRECTION = `=LET(${DIRECTION_PRELUDE},
  group_labels, ${column(SHOWN_GROUPS)},
  VSTACK(${row(["where people want to grow", "people"])}, HSTACK(group_labels, MAP(group_labels, group_count))))`;

// Reveal, as a Venn diagram would say it: a 2×2 grid, each cell listing the answers in it, most given first.
const DIRECTION_GRID = `=LET(${DIRECTION_PRELUDE},
  cell_text, LAMBDA(one_label, LET(
    cell_buckets, IFERROR(UNIQUE(FILTER(ans_bucket, ans_group = one_label)), ""),
    IF(INDEX(cell_buckets, 1, 1) = "", "—", LET(
      cell_counts, MAP(cell_buckets, LAMBDA(one_bucket, SUM((ans_bucket = one_bucket) * (ans_group = one_label)))),
      cell_sorted, SORT(HSTACK(cell_buckets, cell_counts), 2, FALSE),
      group_count(one_label) & " people: " & TEXTJOIN(", ", TRUE, CHOOSECOLS(cell_sorted, 1) & " ×" & CHOOSECOLS(cell_sorted, 2)))))),
  VSTACK(
    ${row(["", "In leadership top 5", "Not in leadership top 5"])},
    HSTACK("In project top 5", cell_text(${quote(DIRECTION_GROUPS[0])}), cell_text(${quote(DIRECTION_GROUPS[1])})),
    HSTACK("Not in project top 5", cell_text(${quote(DIRECTION_GROUPS[2])}), cell_text(${quote(DIRECTION_GROUPS[3])})),
    ${row(["", "", ""])},
    HSTACK("Not grouped yet", group_count(${quote(DIRECTION_GROUPS[5])}) & " people", "")))`;

// For a Venn diagram built by hand on the slides: one table per region, each pasted in as a table chart (Insert >
// Chart > Table; the Sheets API can't make one). Each lists the answers (buckets) in it and how many people gave them,
// most given first. Side by side on the direction-venn tab, a blank column between them.
export const VENN_TAB = "direction-venn";
export const VENN_CELLS = ["A1", "D1", "G1", "J1"];
// Each region's header and its group in DIRECTION_GROUPS, in the order of VENN_CELLS.
export const VENN_REGIONS = [0, 2, 1, 3].map((group) => [DIRECTION_GROUPS[group], group]);
const vennRegion = ([header, group]) => `=LET(${DIRECTION_PRELUDE},
  cell_buckets, IFERROR(UNIQUE(FILTER(ans_bucket, ans_group = ${quote(DIRECTION_GROUPS[group])})), ""),
  VSTACK(${row([header, "people"])},
    IF(INDEX(cell_buckets, 1, 1) = "", ${row(["—", ""])}, SORT(HSTACK(cell_buckets,
      MAP(cell_buckets, LAMBDA(one_bucket, SUM((ans_bucket = one_bucket) * (ans_group = ${quote(DIRECTION_GROUPS[group])}))))), 2, FALSE, 1, TRUE))))`;

// A three-circle Venn diagram as text, for markdown.org's Venn tool (copy the cell, paste it there): leadership's top 5
// (A), the projects' top 5 (B) and the top 5 of where you want to grow (C), each bucket in the region of the lists it's
// on. Every bucket is on at least one, so nothing falls outside the circles.
export const VENN_TEXT_CELL = "M1";
const VENN_CODES = ["A", "B", "C", "AB", "AC", "BC", "ABC"];
const VENN_TEXT = `=LET(${answered(QUESTIONS.direction)},
  lead_list, IFERROR(FILTER('compare-discipline'!B2:B${1 + RANKED}, 'compare-discipline'!B2:B${1 + RANKED} <> ""), ""),
  proj_list, IFERROR(FILTER('compare-projects'!A2:A, 'compare-projects'!C2:C = "yes"), ""),
  dir_keys, IFERROR(UNIQUE(FILTER(ans_bucket, ans_bucket <> "", ans_bucket <> ${quote(UNSURE)}, ans_bucket <> "(not grouped yet)")), ""),
  dir_sorted, CHOOSECOLS(SORT(HSTACK(dir_keys, MAP(dir_keys, LAMBDA(the_key, SUM(--(ans_bucket = the_key))))), 2, FALSE, 1, TRUE), 1),
  mine_list, FILTER(dir_sorted, SEQUENCE(ROWS(dir_sorted)) <= ${RANKED}),
  key_all, VSTACK(lead_list, proj_list, mine_list),
  key_list, UNIQUE(FILTER(key_all, key_all <> "")),
  on_list, LAMBDA(the_key, the_list, ISNUMBER(XMATCH(the_key, the_list))),
  key_codes, MAP(key_list, LAMBDA(the_key, IF(on_list(the_key, lead_list), "A", "") & IF(on_list(the_key, proj_list), "B", "") & IF(on_list(the_key, mine_list), "C", ""))),
  region_line, LAMBDA(the_code, LET(region_keys, IFERROR(FILTER(key_list, key_codes = the_code), ""),
    IF(INDEX(region_keys, 1, 1) = "", "", "region " & the_code & " """ & TEXTJOIN(", ", TRUE, region_keys) & """"))),
  TEXTJOIN(CHAR(10), TRUE, VSTACK(${column(["venn", 'title "Where you want to grow"', 'set A "Leadership top 5"', 'set B "Project top 5"', 'set C "Your top 5"'])},
    MAP(${column(VENN_CODES)}, region_line))))`;

// The treemap's data: the groups under one root, each answer (bucket) under its group, sized by people. Labels carry
// their count, as the boxes alone don't show it. Colour follows alignment, not size: the darker, the more lists the
// answer is on (4 both, 3 project top 5 only, 2 leadership top 5 only, 1 neither, 0 not grouped yet), the same for a group
// and its answers. Sheets lays boxes out by size, so this order can't be set; the grid beside it is the ordered view.
export const TREEMAP_ROOT = "All answers";
// The groups as the counts name them, capitalised as box labels.
const GROUP_DISPLAY = SHOWN_GROUPS.map((g) => g[0].toUpperCase() + g.slice(1));
const GROUP_SCORE = ["4", "3", "2", "1", "0"];
const DIRECTION_TREEMAP = `=LET(${DIRECTION_PRELUDE},
  key_rows, UNIQUE(FILTER(HSTACK(ans_bucket, ans_group), ans_bucket <> "", ans_group <> ${quote(DIRECTION_GROUPS[4])})),
  key_bucket, CHOOSECOLS(key_rows, 1), key_group, CHOOSECOLS(key_rows, 2),
  key_count, MAP(key_bucket, key_group, LAMBDA(one_bucket, one_label, SUM((ans_bucket = one_bucket) * (ans_group = one_label)))),
  group_labels, ${column(SHOWN_GROUPS)},
  group_display, ${column(GROUP_DISPLAY)} & " (" & MAP(group_labels, group_count) & ")",
  group_score, VALUE(${column(GROUP_SCORE)}),
  VSTACK(${row(["answer", "group", "people", "alignment"])},
    HSTACK(${quote(TREEMAP_ROOT)}, "", "", ""),
    HSTACK(group_display, IF(SEQUENCE(ROWS(group_labels)), ${quote(TREEMAP_ROOT)}), IF(SEQUENCE(ROWS(group_labels)), ""), group_score),
    HSTACK(key_bucket & " (" & key_count & ")", XLOOKUP(key_group, group_labels, group_display), key_count, XLOOKUP(key_group, group_labels, group_score))))`;

// How the poll's answers were assigned to buckets, as a treemap's data: each bucket under one root, the answers it
// got under it as typed (in lower case, so "React" and "react" are one box), sized by how often given across all
// three questions. Unsure answers are left out. Labels must be unique, so a bucket reads "Name (n)" and an answer
// "text ×n": an answer typed exactly as a bucket's name still gets its own box.
export const MAPPING_ROOT = "All poll answers";
const ANSWER_MAPPING = `=IFERROR(LET(ans_rows, FILTER('answers'!A2:D, 'answers'!B2:B <> "", 'answers'!D2:D <> ${quote(UNSURE)}),
  ans_key, LOWER(TRIM(CHOOSECOLS(ans_rows, 2))), ans_bucket, CHOOSECOLS(ans_rows, 4),
  pair_rows, UNIQUE(HSTACK(ans_key, ans_bucket)), pair_key, CHOOSECOLS(pair_rows, 1), pair_bucket, CHOOSECOLS(pair_rows, 2),
  pair_count, MAP(pair_key, pair_bucket, LAMBDA(one_key, one_bucket, SUM((ans_key = one_key) * (ans_bucket = one_bucket)))),
  bucket_list, UNIQUE(pair_bucket),
  bucket_count, MAP(bucket_list, LAMBDA(one_bucket, SUM(--(ans_bucket = one_bucket)))),
  bucket_label, bucket_list & " (" & bucket_count & ")",
  VSTACK(${row(["answer", "bucket", "answers", "colour"])},
    HSTACK(${quote(MAPPING_ROOT)}, "", "", ""),
    HSTACK(bucket_label, IF(SEQUENCE(ROWS(bucket_list)), ${quote(MAPPING_ROOT)}), IF(SEQUENCE(ROWS(bucket_list)), ""), bucket_count),
    HSTACK(pair_key & " ×" & pair_count, XLOOKUP(pair_bucket, bucket_list, bucket_label), pair_count, pair_count))), "No answers yet.")`;

// Where they go on compare-direction, beside the counts in A:B.
export const DIRECTION_CELLS = { grid: "D1", treemap: "H1" };

// The presentation sheet's tabs, in setUpTabs' layout. responsesTab: where the poll form writes, or null when it
// isn't linked yet: the tabs built on the answers then wait for a later run.
// Sheets only works element by element on whole arrays (TRIM, LOWER, IF, a = b, a * b inside SUM) under
// ARRAYFORMULA. Without it, those take the first value only: one answer per question, one row per sum.
export const arrayFormula = (formula) => `=ARRAYFORMULA(${formula.slice(1)})`;

export function presentationLayout(aggregateId, responsesTab, disciplineId = "") {
  const computed = {
    projects: PROJECTS,
    "project-areas": PROJECT_AREAS_FORMULA,
    "findings-areas": FINDINGS_AREAS,
    "findings-buckets": FINDINGS_BUCKETS,
    "findings-new-areas": FINDINGS_NEW,
    "discipline-list": DISCIPLINE_LIST,
    "discipline-by-method": DISCIPLINE_BY_METHOD,
    answers: answersFormula(responsesTab),
    "compare-projects": COMPARE_PROJECTS,
  };
  return {
    ...Object.fromEntries(IMPORTS.map((tab) => [tab, { formula: importFormula(aggregateId, tab) }])),
    mapping: { header: MAPPING_HEADER },
    // Kept even when empty: deleting the tab would turn the answers formula's reference into #REF! for good.
    [DUMMY_TAB]: { header: DUMMY_HEADER },
    ...Object.fromEntries(Object.entries(computed).map(([tab, formula]) => [tab, { formula: arrayFormula(formula) }])),
    // H1 held the access cell before the table grew to column H: emptied so the table can spill over it.
    "findings-methods": { formula: arrayFormula(findingsMethods(disciplineId)), cells: { H1: "", J1: "", [STAFFING_ACCESS_CELL]: staffingAccess(disciplineId), [WEIGHTS_CHART_CELL]: WEIGHTS_CHART_DATA } },
    "answer-mapping": { formula: arrayFormula(ANSWER_MAPPING) },
    "compare-discipline": {
      formula: arrayFormula(COMPARE_DISCIPLINE_RANKS),
      cells: {
        [DISCIPLINE_CELLS.leadership]: LEADERSHIP_HEADER,
        [DISCIPLINE_CELLS.poll]: arrayFormula(COMPARE_DISCIPLINE_POLL),
        // The slope chart's data used to start here; emptied so nothing stale is left beside the table.
        E1: "",
      },
    },
    [VENN_TAB]: {
      formula: arrayFormula(vennRegion(VENN_REGIONS[0])),
      cells: {
        ...Object.fromEntries(VENN_CELLS.slice(1).map((cell, i) => [cell, arrayFormula(vennRegion(VENN_REGIONS[i + 1]))])),
        [VENN_TEXT_CELL]: arrayFormula(VENN_TEXT),
      },
    },
    "compare-direction": {
      formula: arrayFormula(COMPARE_DIRECTION),
      cells: { [DIRECTION_CELLS.grid]: arrayFormula(DIRECTION_GRID), [DIRECTION_CELLS.treemap]: arrayFormula(DIRECTION_TREEMAP) },
    },
  };
}

// --- Dummy responses ----------------------------------------------------------------------------------------------

// Simulated poll responses, for trying the sheet and charts before the talk. Same columns as the form's responses,
// in a tab of their own, so clearing it leaves real answers untouched.
export const DUMMY_TAB = "dummy-responses";
export const DUMMY_HEADER = ["Timestamp", ...COLUMNS.map(([title]) => title)];
const NONE = "#none";

// Free text that names no area as listed, so the Gemini mapping has something to do.
const WRITE_INS = ["React", "k8s", "LLMs", "agentic coding", "Kotlin", "accessibility testing", "OpenSearch", "data protection", "estimation", "stakeholder management"];
const UNSURE_ANSWERS = ["don't know yet", "not sure", "?"];

// A small seeded random generator, so the same seed gives the same responses (and tests can check them).
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// count responses written the way people type: area names, sometimes in lower case or by another name, some write-ins,
// some unsure, the optional first question sometimes blank. A few popular areas come up more, like real answers.
// catalogue: readAreas(). Returns rows keyed by DUMMY_HEADER.
export function dummyResponses(catalogue, count = 70, seed = 1) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const names = catalogue.names.length ? catalogue.names : WRITE_INS;
  const popular = names.slice(0, Math.max(3, Math.ceil(names.length / 4)));
  const spelled = (area) => {
    const others = catalogue.aliasesOf.get(area) ?? [];
    const roll = next();
    if (others.length && roll < 0.2) return pick(others);
    return roll < 0.45 ? area.toLowerCase() : area;
  };
  const answer = () => {
    const roll = next();
    if (roll < 0.15) return pick(WRITE_INS);
    return spelled(roll < 0.55 ? pick(popular) : pick(names));
  };
  const start = Date.UTC(2026, 11, 1, 10, 0, 0);
  return Array.from({ length: count }, (_, i) => {
    const roll = next();
    const direction = roll < 0.1 ? "" : roll < 0.18 ? pick(UNSURE_ANSWERS) : answer();
    const areas = Array.from({ length: 1 + Math.floor(next() * 3) }, answer);
    return Object.fromEntries([
      ["Timestamp", new Date(start + i * 1500).toISOString()],
      [COLUMNS[0][0], direction],
      ...PROJECT_AREAS.map((a, j) => [a, areas[j] ?? ""]),
      [DISCIPLINE, answer()],
    ]);
  });
}

// --- Charts -------------------------------------------------------------------------------------------------------

// One series per chart, so no legend and no second axis. Blue is what projects and the plan say, orange what the
// poll says, the same on every chart. Orange is under 3:1 against white, so every bar carries its value.
const BLUE = "#257de0";
const ORANGE = "#f47230";
const AQUA = "#00b894";
// The working methods are ordered, so one hue from light (operative) to dark (comprehensive).
const METHOD_BLUES = ["#84b9f3", "#338ced", "#1b64be", "#0e3d7e"];
// tab, the chart's title, the label and value columns (0-based), how many rows to read with the header, the value
// axis title, where the chart's top-left corner goes (0-based column and row), and its colour.
export const CHARTS = [
  { section: 3, tab: "findings-buckets", title: "Teams needing each bucket", label: 0, value: 1, rows: 21, axis: "teams", at: [7, 0], color: BLUE },
  { section: 3, tab: "findings-buckets", title: "People needed in rows marked critical or under", label: 0, value: 3, rows: 21, axis: "people", at: [7, 20], color: BLUE },
  { section: 3, tab: "findings-areas", title: "Areas picked by most teams (top 30, % of teams that answered)", label: 0, value: 3, rows: 31, axis: "% of teams", at: [4, 0], color: BLUE, height: 720 },
  // Demand against the discipline's shape, both as shares, most senior at the top. Aqua is the engineers, a third colour,
  // as it is neither projects (blue) nor the poll (orange).
  { section: 3, tab: "findings-methods", title: "Work needed (projects, strategy, leadership) vs engineers we have, by working method (% of each)", label: 0, values: [7, 9], rows: 5, axis: "% of total", at: [13, 0], colors: [BLUE, AQUA], stacked: false },
  // The level weights from the settings tab, as each level's week stacked across the working methods, light (operative) to
  // dark (comprehensive). Reads the copy below the table (A11:E15), labelled "Level n", most senior at the top.
  { section: 3, tab: "findings-methods", title: "How each level spends its week (the weights in settings)", label: 0, values: [1, 2, 3, 4], from: 10, rows: 15, axis: "% of the week", at: [13, 24], colors: METHOD_BLUES },
  { section: 4, tab: "discipline-by-method", title: "Planned headcount change by working method", label: 0, values: [1, 2, 3, 4], rows: 21, axis: "people", at: [6, 0], colors: METHOD_BLUES },
  // Prediction against reality, each side as a share of its own total, side by side on one axis.
  { section: 5, tab: "compare-projects", title: "What projects need vs what you predicted (% of each side's total)", label: 0, values: [4, 5], rows: 21, axis: "% of total", at: [7, 0], colors: [BLUE, ORANGE], stacked: false, height: 560 },
  // Below the counts and the 2×2 grid, which take A1:F7.
  { section: 5, tab: "compare-direction", title: "Where you want to grow", label: 0, value: 1, rows: 6, axis: "people", at: [0, 9], color: ORANGE },
  // Groups as blocks, the answers in them as boxes sized by people. Reads the treemap data in H:K.
  { section: 5, tab: "compare-direction", title: "Where you want to grow: the answers in each group", kind: "treemap", label: 7, parent: 8, size: 9, color: 10, rows: 200, at: [11, 0], height: 520 },
  // For the "what can I do" slide: how every poll answer, as typed, was assigned to a bucket. Coloured by how often
  // each answer was given, light to mid blue, so the scale spans whatever counts there are.
  { section: 6, tab: "answer-mapping", title: "How your answers were assigned to buckets", kind: "treemap", label: 0, parent: 1, size: 2, color: 3, rows: 400, at: [5, 0], height: 640, scale: { min: "#eef5fd", mid: "#9dc8f7", max: "#519ced" } },
];

const rgb = (hex) => Object.fromEntries(["red", "green", "blue"].map((c, i) => [c, parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255]));
const columnRange = (sheetId, rows, column, from = 0) => ({ sources: [{ sheetId, startRowIndex: from, endRowIndex: rows, startColumnIndex: column, endColumnIndex: column + 1 }] });

// A treemap: its data has no header row (it starts below it). Coloured by the color column on the scale the discipline
// head chose: blue (on neither list) through teal to yellow (on both), like viridis: the hue changes but lightness rises
// steadily, so it also reads for colour-blind viewers. The blue end stays mid-dark so the dark labels still read.
// Labels in dark grey; group headers in neutral grey.
// The direction treemap's scale: alignment 0 (on neither) to 4 (on both). Another treemap may bring its own scale;
// without a range, Sheets spans the scale over the colour data itself.
const ALIGNMENT_SCALE = { min: "#4a7ec4", mid: "#5fc3a8", max: "#f2dd4a", range: [0, 4] };
function treemapSpec(chart, sheetId) {
  const range = (column) => ({ sourceRange: columnRange(sheetId, chart.rows, column, 1) });
  const scale = chart.scale ?? ALIGNMENT_SCALE;
  return {
    title: chart.title,
    treemapChart: {
      labels: range(chart.label),
      parentLabels: range(chart.parent),
      sizeData: range(chart.size),
      colorData: range(chart.color),
      levels: 2,
      hintedLevels: 1,
      textFormat: { foregroundColorStyle: { rgbColor: rgb("#202124") }, fontSize: 11 },
      headerColorStyle: { rgbColor: rgb("#dadce0") },
      colorScale: {
        minValueColorStyle: { rgbColor: rgb(scale.min) },
        midValueColorStyle: { rgbColor: rgb(scale.mid) },
        maxValueColorStyle: { rgbColor: rgb(scale.max) },
      },
      ...(scale.range ? { minValue: scale.range[0], maxValue: scale.range[1] } : {}),
    },
  };
}

// A chart with values (several columns) and colors has one series per column, with a legend, stacked unless
// stacked is false (side by side, to compare). Stacked segments carry no value labels, which would crowd; the table
// beside it has the numbers.
// A bar's label: its value, or the text in chart.labels' column for that series (a rank such as "#1").
const dataLabelOf = (chart, i, sheetId) => (chart.labels
  ? { type: "CUSTOM", placement: "ABOVE", customLabelData: { sourceRange: columnRange(sheetId, chart.rows, chart.labels[i], chart.from) } }
  : { type: "DATA" });

export function chartSpec(chart, sheetId) {
  if (chart.kind === "treemap") return treemapSpec(chart, sheetId);
  const type = chart.type ?? "BAR";
  const valueAxis = type === "BAR" ? "BOTTOM_AXIS" : "LEFT_AXIS";
  const values = chart.values ?? [chart.value];
  const stacked = values.length > 1 && chart.stacked !== false;
  const colors = chart.colors ?? [chart.color];
  return {
    title: chart.title,
    basicChart: {
      chartType: type,
      legendPosition: values.length > 1 && chart.legend !== false ? "BOTTOM_LEGEND" : "NO_LEGEND",
      headerCount: 1,
      ...(stacked ? { stackedType: "STACKED" } : {}),
      axis: [{ position: valueAxis, title: chart.axis, ...(chart.window ? { viewWindowOptions: { viewWindowMode: "EXPLICIT", viewWindowMin: chart.window[0], viewWindowMax: chart.window[1] } } : {}) }],
      domains: [{ domain: { sourceRange: columnRange(sheetId, chart.rows, chart.label, chart.from) } }],
      series: values.map((value, i) => ({
        series: { sourceRange: columnRange(sheetId, chart.rows, value, chart.from) },
        targetAxis: valueAxis,
        colorStyle: { rgbColor: rgb(colors[i]) },
        ...(stacked ? {} : { dataLabel: dataLabelOf(chart, i, sheetId) }),
        ...(type === "LINE" ? { pointStyle: { shape: "CIRCLE", size: 8 } } : {}),
      })),
    },
  };
}

// Charts earlier versions added, removed on the next set-up: tab and title.
const RETIRED = [
  ["findings-areas", "Areas picked by most teams (top 15)"],
  ["findings-areas", "Areas picked by most teams (top 30)"],
  ["discipline-list", "Planned headcount change"],
  ["findings-methods", "People needed per working method"],
  ["compare-projects", "What projects need: teams per bucket"],
  ["compare-projects", "What you predicted projects need: poll answers"],
  ["compare-discipline", "What the discipline plans: headcount change"],
  ["compare-discipline", "What you predicted we'll need: poll answers"],
  ["compare-discipline", "Strategic growth areas vs what you predicted (% of each side's total)"],
  ["compare-discipline", "Top 5 growth areas: leadership vs what you predicted (#1 = longest bar)"],
  ["compare-discipline", "Top 5 growth areas: leadership vs what you predicted"],
  ["findings-methods", "People needed per working method (overlapping: one person can count at several)"],
  ["findings-methods", "Work asked for vs engineers we have, by working method (% of each)"],
  ["findings-methods", "Work needed (projects + strategic change) vs engineers we have, by working method (% of each)"],
  ["findings-methods", "Work needed (projects, strategy, leadership roles) vs engineers we have, by working method (% of each)"],
  ["findings-methods", "Work needed (projects, strategy, people leadership) vs engineers we have, by working method (% of each)"],
];

// Requests replacing this app's charts on the presentation sheet: its earlier ones (same tab and title) go, and
// every chart whose tab exists is added. sheets: the spreadsheet's sheets with their charts (sheetCharts).
// The charts tab records each chart's definition as set-up last made it. A chart whose definition is unchanged is
// left alone, so styling done by hand survives a re-run: a transparent background, which Sheets offers only in the
// chart editor (the API neither sets nor reads it). A changed or missing chart is (re)made; retired ones go.
export const CHARTS_TAB = "charts";
const chartKey = (tab, title) => `${tab}\u0000${title}`;
const definitionOf = (c, sheetId) => JSON.stringify({ spec: chartSpec(c, sheetId), at: c.at, height: c.height ?? 380 });

// sheets: the spreadsheet's sheets with their charts (sheetCharts); made: the charts tab's rows (tab, title, definition).
// Returns the requests, the charts tab's rows after them, and how many charts were left as they were.
export function chartRequests(sheets, made = []) {
  const idOf = new Map(sheets.map((s) => [s.properties.title, s.properties.sheetId]));
  const madeAs = new Map(made.map((r) => [chartKey(r.tab, r.title), r.definition]));
  const wanted = CHARTS.filter((c) => idOf.has(c.tab)).map((c) => ({ c, definition: definitionOf(c, idOf.get(c.tab)) }));
  const existing = sheets.flatMap((s) => (s.charts ?? []).map((ch) => ({ key: chartKey(s.properties.title, ch.spec?.title), id: ch.chartId })));
  const present = new Set(existing.map((e) => e.key));
  const keep = new Set(wanted.filter(({ c, definition }) => present.has(chartKey(c.tab, c.title)) && madeAs.get(chartKey(c.tab, c.title)) === definition)
    .map(({ c }) => chartKey(c.tab, c.title)));
  const ours = new Set([...CHARTS.map((c) => [c.tab, c.title]), ...RETIRED].map(([tab, title]) => chartKey(tab, title)));
  const deletes = existing.filter((e) => ours.has(e.key) && !keep.has(e.key)).map((e) => ({ deleteEmbeddedObject: { objectId: e.id } }));
  const adds = wanted.filter(({ c }) => !keep.has(chartKey(c.tab, c.title))).map(({ c }) => ({
    addChart: { chart: {
      spec: chartSpec(c, idOf.get(c.tab)),
      position: { overlayPosition: { anchorCell: { sheetId: idOf.get(c.tab), columnIndex: c.at[0], rowIndex: c.at[1] }, widthPixels: 560, heightPixels: c.height ?? 380 } },
    } },
  }));
  const rows = wanted.map(({ c, definition }) => ({ tab: c.tab, title: c.title, definition }));
  return { requests: [...deletes, ...adds], rows, kept: keep.size };
}

// The latest quarter in the demand rows: the one the Tech Leads just answered for. Quarters sort as text.
export const latestQuarter = (demand) => demand.map((r) => r.quarter ?? "").filter(Boolean).sort().at(-1) ?? "";

// --- Synonyms, through Gemini -------------------------------------------------------------------------------------

const key = (s) => String(s ?? "").trim().toLowerCase();

// Every distinct non-blank answer in the response rows (objects by header), first spelling kept.
export function pollAnswers(responses) {
  const seen = new Map();
  for (const r of responses) for (const [title] of COLUMNS) {
    const a = String(r[title] ?? "").trim();
    if (a && !seen.has(key(a))) seen.set(key(a), a);
  }
  return [...seen.values()];
}

// The answers that need Gemini: those that name no area or other name exactly. catalogue: readAreas().
// An answer naming an area that is in none of buckets (a write-in not regrouped yet) goes to Gemini too, so it gets a
// bucket for the talk without a regrouping. buckets: the official ones; left out, any bucket counts.
export function unmatched(answers, catalogue, buckets) {
  const official = buckets && new Set(buckets);
  const names = new Map(catalogue.names.map((n) => [key(n), n]));
  const bucketOf = new Map(catalogue.bucketRows.map((r) => [r.area, r.bucket]));
  const placed = (area) => bucketOf.has(area) && (!official || official.has(bucketOf.get(area)));
  return answers.filter((a) => {
    const area = catalogue.aliases.get(key(a)) ?? names.get(key(a));
    return !area || !placed(area);
  });
}

// mapping: the mapping tab's rows. Answers already in it are listed with what they map to now, to keep or correct.
export function mappingPrompt(answers, { catalogue, buckets, mapping = [] }) {
  const bucketOf = new Map(catalogue.bucketRows.map((r) => [r.area, r.bucket]));
  const otherNames = (a) => catalogue.aliasesOf.get(a)?.join(", ");
  const current = new Map(mapping.map((m) => [key(m.answer), m]));
  const now = (a) => (current.has(key(a)) ? ` (currently: ${current.get(key(a)).area} | ${current.get(key(a)).bucket})` : "");
  return [
    "Engineers answered a poll with areas of software engineering expertise, in their own words. Map every answer below to the area list.",
    "For each answer: if it means the same as an area on the list, or is a tool, framework, abbreviation, spelling or translation (German or English) of one, give that area's name exactly as listed. Otherwise give a short new area name in the same style as the list.",
    `Give ${UNSURE} as the area for answers that name no area: "don't know", "not sure", blanks, jokes.`,
    `Then give the bucket: exactly one of the bucket names below, the one the area is in or, for a new area or one listed without a bucket, the one it fits best, even if loosely. Give ${NO_BUCKET} only when the area is ${UNSURE}.`,
    "Answers marked (currently: …) were mapped before: keep that mapping unless it is wrong.",
    "",
    "Buckets:",
    ...buckets.map((b) => `- ${b}`),
    "",
    "Areas (bucket; other names):",
    ...catalogue.names.map((a) => `- ${a} (${[bucketOf.get(a) ?? "no bucket", otherNames(a)].filter(Boolean).join("; ")})`),
    "",
    "Answers:",
    ...answers.map((a) => `- ${a}${now(a)}`),
    "",
    "Answer with one line for every answer, using the answer exactly as listed, formatted as:",
    MAPPING_HEADER.join(" | "),
    "Never use the character | inside a value. No other text.",
  ].join("\n");
}

// Gemini's answer, checked against what was asked. Returns rows for the mapping tab, with area names and buckets
// spelled as listed, and the lines that can't be used.
export function parseMapping(text, { asked, catalogue, buckets }) {
  const askedOf = new Map(asked.map((a) => [key(a), a]));
  const areaOf = new Map(catalogue.names.map((a) => [key(a), a]));
  const bucketOf = new Map([...buckets.map((b) => [key(b), b]), [NO_BUCKET, NO_BUCKET]]);
  const rows = new Map();
  const errors = [];
  for (const line of text.split("\n")) {
    const cells = line.replace(/^\s*[-*]\s*/, "").split("|").map((c) => c.trim());
    if (cells.length < 3 || cells.join("|").toLowerCase() === MAPPING_HEADER.join("|")) continue;
    if (cells.length > 3) { errors.push(`Too many | in: ${line.trim()}`); continue; }
    const [answer, area, bucket] = cells;
    if (!askedOf.has(key(answer))) { errors.push(`Not one of the answers: ${answer}`); continue; }
    if (!area) { errors.push(`No area for: ${answer}`); continue; }
    if (!bucketOf.has(key(bucket))) { errors.push(`Not one of the buckets: ${bucket} (for ${answer})`); continue; }
    // Every area counts under some bucket in the talk, so only an unsure answer may have none.
    if (key(bucket) === NO_BUCKET && key(area) !== UNSURE) { errors.push(`${answer}: choose the bucket ${area} fits best, not ${NO_BUCKET}`); continue; }
    const unsure = key(area) === UNSURE;
    rows.set(key(answer), {
      answer: askedOf.get(key(answer)),
      area: unsure ? UNSURE : (areaOf.get(key(area)) ?? catalogue.aliases.get(key(area)) ?? area),
      bucket: unsure ? NO_BUCKET : bucketOf.get(key(bucket)),
    });
  }
  const missing = asked.filter((a) => !rows.has(key(a)));
  return { rows: [...rows.values()], errors, missing };
}

// The mapping tab after applying: earlier rows Gemini wasn't asked about again stay, the new ones replace the rest.
export function mappingAfter(mapping, rows) {
  const replaced = new Set(rows.map((r) => key(r.answer)));
  return [...mapping.filter((m) => m.answer?.trim() && !replaced.has(key(m.answer))), ...rows]
    .map((r) => Object.fromEntries(MAPPING_HEADER.map((h) => [h, r[h] ?? ""])));
}

// What applying would change, as lines to show before writing.
export function mappingChanges(mapping, rows) {
  const before = new Map(mapping.map((m) => [key(m.answer), m]));
  return rows.flatMap((r) => {
    const was = before.get(key(r.answer));
    if (was && was.area === r.area && was.bucket === r.bucket) return [];
    return [`${r.answer} → ${r.area} (${r.bucket})${was ? `, was ${was.area} (${was.bucket})` : ""}`];
  });
}
