import { test } from "node:test";
import assert from "node:assert/strict";
import { formRequests } from "../src/icform.js";
import { readAreas } from "../src/areas.js";
import {
  pollItems, presentationLayout, answersFormula, latestQuarter, pollAnswers, unmatched, mappingPrompt, parseMapping,
  mappingAfter, mappingChanges, leadershipDemand, DEFAULT_WEIGHTS, weightValues, weightsAsText, chartRequests, chartSpec, CHARTS, dummyResponses, IMPORTS, DUMMY_TAB, DUMMY_HEADER, DIRECTION, DISCIPLINE, PROJECT_AREAS, MAPPING_HEADER, UNSURE, NO_BUCKET,
} from "../src/poll.js";

const catalogue = readAreas([
  { area: "Frontend", bucket: "Web" },
  { area: "FE", same_as: "Frontend" },
  { area: "Threat modelling", bucket: "Security" },
]);
const buckets = ["Web", "Security"];

test("the poll asks your direction first, each question in its own section", () => {
  const items = pollItems();
  const kinds = items.map((i) => (i.pageBreakItem ? "section" : i.title));
  assert.deepEqual(kinds, [DIRECTION, "section", ...PROJECT_AREAS, "section", DISCIPLINE]);
  assert.equal(items[0].questionItem.question.required, false);
  assert.deepEqual(items.filter((i) => PROJECT_AREAS.includes(i.title)).map((i) => i.questionItem.question.required), [true, false, false]);
});

test("a re-run of the poll set-up updates the items in place", () => {
  const existing = pollItems().map((item, i) => ({ ...structuredClone(item), itemId: `i${i}` }));
  const requests = formRequests(existing, pollItems());
  assert.ok(requests.every((r) => r.updateItem));
});

test("the answers tab reads the linked responses tab by name and question headers", () => {
  const f = answersFormula("Form responses 1");
  assert.match(f, /'Form responses 1'!A:Z/);
  for (const title of [DIRECTION, ...PROJECT_AREAS, DISCIPLINE]) assert.ok(f.includes(`"${title}"`), title);
  assert.match(f, /'mapping'!A2:C/);
});

test("without linked responses, the answers come from the dummy responses alone", () => {
  const without = presentationLayout("agg", null);
  assert.ok(without.answers && without["compare-direction"]);
  assert.deepEqual(without[DUMMY_TAB], { header: DUMMY_HEADER });
  assert.match(without.answers.formula, /'dummy-responses'!A:Z/);
  assert.doesNotMatch(without.answers.formula, /Form responses/);
  const layout = presentationLayout("agg", "Form responses 1");
  assert.match(layout.demand.formula, /IMPORTRANGE\("agg", "'demand'!A:Z"\)/);
  assert.deepEqual(layout.mapping, { header: MAPPING_HEADER });
  assert.ok(layout["compare-direction"]);
});

test("every computed tab works on whole arrays, imports stay plain", () => {
  const layout = presentationLayout("agg", "Form responses 1");
  for (const [tab, spec] of Object.entries(layout)) {
    if (!spec.formula) continue;
    if (IMPORTS.includes(tab)) assert.match(spec.formula, /^=IMPORTRANGE\(/, tab);
    else assert.match(spec.formula, /^=ARRAYFORMULA\(/, tab);
  }
});

test("bucket findings count areas answered on their own towards their bucket", () => {
  const f = presentationLayout("agg", null)["findings-buckets"].formula;
  assert.match(f, /MAP\(prj_col\("expertise"\), prj_col\("areas"\), bucket_key\)/);
  assert.match(f, /'bucket-history'!A:Z/);
  assert.doesNotMatch(presentationLayout("agg", null)["findings-methods"].formula, /bucket_key/);
});

test("every formula's brackets balance, outside quoted text", () => {
  for (const [tab, spec] of Object.entries(presentationLayout("agg", "Form responses 1"))) {
    if (!spec.formula) continue;
    let depth = 0;
    let quoted = false;
    for (const ch of spec.formula) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === "(") depth++;
      else if (!quoted && ch === ")") depth--;
      assert.ok(depth >= 0, `${tab}: a ) closes nothing`);
    }
    assert.equal(depth, 0, `${tab}: unclosed (`);
  }
});

test("charts replace their earlier copies and skip tabs that don't exist yet", () => {
  const sheets = [
    { properties: { sheetId: 1, title: "findings-buckets" }, charts: [{ chartId: 9, spec: { title: "Teams needing each bucket" } }, { chartId: 8, spec: { title: "Mine" } }] },
    { properties: { sheetId: 2, title: "compare-direction" } },
  ];
  const { requests } = chartRequests(sheets);
  assert.deepEqual(requests[0], { deleteEmbeddedObject: { objectId: 9 } });
  const added = requests.slice(1).map((r) => r.addChart.chart);
  assert.deepEqual(added.map((c) => c.spec.title), ["Teams needing each bucket", "People needed in rows marked critical or under", "Where you want to grow", "Where you want to grow: the answers in each group"]);
  const series = added[2].spec.basicChart.series[0];
  assert.equal(series.series.sourceRange.sources[0].sheetId, 2);
  assert.deepEqual(series.dataLabel, { type: "DATA" });
});

test("every chart is on a tab the layout makes; only stacked charts have several series and a legend", () => {
  const layout = presentationLayout("agg", "Form responses 1");
  for (const c of CHARTS) {
    assert.ok(layout[c.tab], c.tab);
    // A new tab has 26 columns (A–Z); Sheets rejects a chart anchored beyond them.
    assert.ok(c.at[0] < 26, `${c.tab}: ${c.title}`);
    if (c.kind === "treemap") continue;
    const spec = chartSpec(c, 0).basicChart;
    assert.equal(spec.series.length, c.values?.length ?? 1, c.title);
    // The slope chart names its lines on the points instead (legend: false).
    assert.equal(spec.legendPosition, c.values && c.legend !== false ? "BOTTOM_LEGEND" : "NO_LEGEND", c.title);
  }
});

test("compare-direction also holds the 2×2 grid and the treemap's data, which the treemap reads below its header", () => {
  const spec = presentationLayout("agg", null)["compare-direction"];
  assert.deepEqual(Object.keys(spec.cells), ["D1", "H1"]);
  for (const f of Object.values(spec.cells)) assert.match(f, /^=ARRAYFORMULA\(LET\(ans_bucket/);
  assert.match(spec.cells.D1, /In leadership top 5/);
  assert.doesNotMatch(JSON.stringify(spec), /discipline's list/);
  for (const f of [spec.formula, spec.cells.D1]) assert.doesNotMatch(f, /HSTACK\("Don't know yet"|"don't know yet";/);
  assert.match(spec.cells.H1, /ans_group <> "don't know yet"/);
  const treemap = CHARTS.find((c) => c.kind === "treemap");
  const t = chartSpec(treemap, 3).treemapChart;
  assert.deepEqual([t.labels, t.parentLabels, t.sizeData].map((r) => [r.sourceRange.sources[0].startColumnIndex, r.sourceRange.sources[0].startRowIndex]), [[7, 1], [8, 1], [9, 1]]);
});

test("charts from earlier versions are removed", () => {
  const sheets = [{ properties: { sheetId: 1, title: "discipline-list" }, charts: [{ chartId: 5, spec: { title: "Planned headcount change" } }] }];
  assert.deepEqual(chartRequests(sheets).requests, [{ deleteEmbeddedObject: { objectId: 5 } }]);
});

test("dummy responses look like the form's, and give Gemini write-ins to map", () => {
  const rows = dummyResponses(catalogue, 70, 7);
  assert.equal(rows.length, 70);
  assert.deepEqual(Object.keys(rows[0]), DUMMY_HEADER);
  assert.ok(rows.every((r) => r["Area 1"] && r[DISCIPLINE]));
  assert.deepEqual(dummyResponses(catalogue, 70, 7), rows);
  const answers = pollAnswers(rows);
  assert.ok(unmatched(answers, catalogue).length > 0);
  assert.ok(answers.length > unmatched(answers, catalogue).length);
});

test("the latest quarter is the one the leads just answered for", () => {
  assert.equal(latestQuarter([{ quarter: "2026-Q4" }, { quarter: "2027-Q1" }, { quarter: "" }]), "2027-Q1");
  assert.equal(latestQuarter([]), "");
});

test("answers are collected once each, and those naming an area or other name skip Gemini", () => {
  const answers = pollAnswers([
    { [DIRECTION]: "fe", "Area 1": "Frontend", "Area 2": "React", [DISCIPLINE]: "Agentic coding" },
    { [DIRECTION]: "", "Area 1": "react ", [DISCIPLINE]: "threat modelling" },
  ]);
  assert.deepEqual(answers, ["fe", "Frontend", "React", "Agentic coding", "threat modelling"]);
  assert.deepEqual(unmatched(answers, catalogue), ["React", "Agentic coding"]);
});

test("an answer naming an area without an official bucket still goes to Gemini, so it gets one", () => {
  const withWriteIn = readAreas([{ area: "Frontend", bucket: "Web" }, { area: "Java" }, { area: "Old", bucket: "Gone" }]);
  assert.deepEqual(unmatched(["Frontend", "java", "Old"], withWriteIn, ["Web"]), ["java", "Old"]);
});

test("a new area must get a bucket; only unsure may have none", () => {
  const { rows, errors } = parseMapping("Kotlin | Kotlin | none\nno idea | unsure | none", { asked: ["Kotlin", "no idea"], catalogue, buckets });
  assert.deepEqual(errors, ["Kotlin: choose the bucket Kotlin fits best, not none"]);
  assert.deepEqual(rows.map((r) => r.answer), ["no idea"]);
});

test("the prompt lists buckets, areas with their other names, and earlier mappings to keep", () => {
  const prompt = mappingPrompt(["React", "AI"], { catalogue, buckets, mapping: [{ answer: "React", area: "Frontend", bucket: "Web" }] });
  assert.match(prompt, /- Frontend \(Web; FE\)/);
  assert.match(prompt, /- React \(currently: Frontend \| Web\)/);
  assert.match(prompt, /- AI$/m);
});

test("Gemini's answer is checked and spelled as listed", () => {
  const text = [
    "answer | area | bucket",
    "- react | frontend | web",
    "Agentic coding | Agentic coding | security",
    "no idea | unsure | none",
    "Kotlin | Backend | Platform",
    "Made up | X | Web",
  ].join("\n");
  const { rows, errors, missing } = parseMapping(text, { asked: ["React", "Agentic coding", "No idea", "Kotlin", "Rust"], catalogue, buckets });
  assert.deepEqual(rows, [
    { answer: "React", area: "Frontend", bucket: "Web" },
    { answer: "Agentic coding", area: "Agentic coding", bucket: "Security" },
    { answer: "No idea", area: UNSURE, bucket: NO_BUCKET },
  ]);
  assert.deepEqual(errors, ["Not one of the buckets: Platform (for Kotlin)", "Not one of the answers: Made up"]);
  assert.deepEqual(missing, ["Kotlin", "Rust"]);
});

test("applying keeps earlier mappings not asked again and replaces the rest", () => {
  const before = [{ answer: "React", area: "Backend", bucket: "Web" }, { answer: "Vue", area: "Frontend", bucket: "Web" }];
  const rows = [{ answer: "react", area: "Frontend", bucket: "Web" }];
  assert.deepEqual(mappingAfter(before, rows), [{ answer: "Vue", area: "Frontend", bucket: "Web" }, { answer: "react", area: "Frontend", bucket: "Web" }]);
  assert.deepEqual(mappingChanges(before, rows), ["react → Frontend (Web), was Backend (Web)"]);
  assert.deepEqual(mappingChanges(before, [before[1]]), []);
});

test("compare-discipline leaves B2:B6 for leadership's hand-typed top 5 and ranks the poll's top 5 in C", () => {
  const spec = presentationLayout("agg", null)["compare-discipline"];
  assert.match(spec.formula, /SEQUENCE\(5\)/);
  assert.deepEqual(Object.keys(spec.cells), ["B1", "C1", "E1"]);
  assert.equal(spec.cells.E1, "");
  assert.doesNotMatch(spec.cells.B1, /^=/);
  assert.match(spec.cells.C1, /"what you think will matter"/);
  assert.doesNotMatch(spec.cells.C1, /%/);
  assert.equal(CHARTS.filter((c) => c.tab === "compare-discipline").length, 0);
});

test("compare-direction takes the strategic growth areas from leadership's typed top 5", () => {
  assert.match(presentationLayout("agg", null)["compare-direction"].formula, /'compare-discipline'!B2:B6/);
});

test("the projects' list is the top 5 buckets by demand", () => {
  const formula = presentationLayout("agg", null)["compare-projects"].formula;
  assert.match(formula, /the_rank <= 5/);
  assert.doesNotMatch(formula, /settings'!B3/);
});

test("direction-venn holds one table per Venn region, in its own block", () => {
  const spec = presentationLayout("agg", null)["direction-venn"];
  const formulas = [spec.formula, ...Object.values(spec.cells)];
  assert.deepEqual(Object.keys(spec.cells), ["D1", "G1", "J1", "M1"]);
  ["in both leadership & project top 5", "in leadership top 5 only", "in project top 5 only", "the rest"].forEach((region, i) => assert.match(formulas[i], new RegExp(`"${region}","people"`)));
});

test("direction-venn's M1 writes the three-circle Venn as text for the markdown.org tool", () => {
  const formula = presentationLayout("agg", null)["direction-venn"].cells.M1;
  assert.match(formula, /"set A ""Leadership top 5""";"set B ""Project top 5""";"set C ""Your top 5"""/);
  assert.match(formula, /\{"A";"B";"C";"AB";"AC";"BC";"ABC"\}/);
  assert.match(formula, /TEXTJOIN\(CHAR\(10\)/);
});

test("compare charts put both sides, as percentages, side by side on one axis", () => {
  const layout = presentationLayout("agg", null);
  assert.match(layout["compare-projects"].formula, /"% of project demand","% of poll answers"/);
  for (const tab of ["compare-projects"]) {
    const charts = CHARTS.filter((c) => c.tab === tab);
    assert.equal(charts.length, 1, tab);
    const spec = chartSpec(charts[0], 0).basicChart;
    assert.equal(spec.series.length, 2);
    assert.equal(spec.stackedType, undefined);
    assert.equal(spec.legendPosition, "BOTTOM_LEGEND");
  }
});

test("the working-method findings say their counts overlap", () => {
  const f = presentationLayout("agg", null, "disc")["findings-methods"].formula;
  assert.match(f, /Demand counts overlap/);
  assert.match(f, /IMPORTRANGE\("disc", "'staffing'!A:Z"\)/);
  assert.match(f, /\{"comprehensive";"strategic";"conceptual";"operative"\}/);
  assert.match(f, /"strategic change","leadership \(10% of a person per people or tech lead\)","total","% of demand","% of engineers \(by level\)","% engineers current level mix"/);
});

test("a zero side gives a zero per row, and staffing access has a cell of its own to allow", () => {
  const spec = presentationLayout("agg", null, "disc")["findings-methods"];
  assert.match(spec.formula, /IF\(SUM\(eng_count\) = 0, 0 \* eng_count,/);
  const { A11, ...access } = spec.cells;
  assert.ok(A11);
  assert.deepEqual(access, { H1: "", J1: "", L1: "=IMPORTRANGE(\"disc\", \"'staffing'!A1\")" });
  assert.match(spec.formula, /Engineers counted: /);
});

test("engineers above level 6 are left out of the discipline's shape", () => {
  const f = presentationLayout("agg", null, "disc")["findings-methods"].formula;
  assert.match(f, /IF\(st_level = 6, "comprehensive", ""\)/);
});

test("working-method demand adds the discipline's strategic change, never below zero", () => {
  const f = presentationLayout("agg", null, "disc")["findings-methods"].formula;
  assert.match(f, /'discipline-list'!A2:E/);
  assert.match(f, /total_count, IF\(need_count \+ plan_change \+ lead_count < 0/);
  assert.match(f, /IF\(SUM\(total_count\) = 0/);
});

test("leadership demand: people leads by ratio and tech leads per team, each counted as 10% of a person", () => {
  const person = (i, engagement, team, level) => ({ Email: `p${i}@x`, Status: "Active", Department: "Engineering", Engagement: engagement, Team: team, Level: level, "% Assignment in Team": "100", "Roles in Team": "" });
  const snapshot = [
    ...[1, 2].map((i) => person(i, "A", "One", "L4")),
    ...[3, 4, 5, 6, 7].map((i) => person(i, "A", "Two", "5")),
    ...[8].map((i) => person(i, "B", "Solo", "Level 3")),
  ];
  const by = Object.fromEntries(leadershipDemand(snapshot, [], "2027-Q1").map((r) => [r.method, r]));
  // People leads, default ratios: L3 1/7 and L4 2/6 conceptual, rounded up to quarters (0.25 + 0.5); L5 5/5 strategic.
  // Tech leads: One (2 people) and Solo (1) conceptual, Two (5) strategic, engagement A (two teams) comprehensive.
  assert.deepEqual(by.conceptual, { method: "conceptual", people_leads: "0.75", tech_leads: "2", leadership_time: "0.28" });
  assert.deepEqual(by.strategic, { method: "strategic", people_leads: "1", tech_leads: "1", leadership_time: "0.2" });
  assert.deepEqual(by.comprehensive, { method: "comprehensive", people_leads: "0", tech_leads: "1", leadership_time: "0.1" });
});

test("working-method demand includes leadership roles", () => {
  const f = presentationLayout("agg", null, "disc")["findings-methods"].formula;
  assert.match(f, /'leadership'!A2:D/);
  assert.match(f, /need_count \+ plan_change \+ lead_count/);
});

test("engineers' time spreads each level across working methods by the level weights", () => {
  const f = presentationLayout("agg", null, "disc")["findings-methods"].formula;
  assert.match(f, /'settings'!D1:H/);
  assert.match(f, /percentOf|IF\(SUM\(time_count\) = 0/);
  for (const w of DEFAULT_WEIGHTS) {
    const total = ["operative", "conceptual", "strategic", "comprehensive"].reduce((n, m) => n + Number(w[m]), 0);
    assert.equal(total, 100, `level ${w.level}`);
  }
  const chart = CHARTS.find((c) => c.tab === "findings-methods");
  assert.deepEqual(chart.values, [7, 9]);
  assert.match(f, /"% engineers current level mix"/);
  assert.deepEqual(weightValues(DEFAULT_WEIGHTS)[0], ["level", "operative", "conceptual", "strategic", "comprehensive"]);
  assert.deepEqual(weightValues(DEFAULT_WEIGHTS)[1], [3, 80, 20, 0, 0]);
  assert.equal(weightsAsText([["level"], ["3", "80", "20", "0", "0"]]), true);
  assert.equal(weightsAsText([["level"], [3, 80, 20, 0, 0]]), false);
});

test("findings-methods charts the level weights as a stacked bar, from a copy below the table", () => {
  const spec = presentationLayout("agg", null, "disc")["findings-methods"];
  assert.match(spec.cells.A11, /'settings'!E2:H5/);
  const chart = CHARTS.find((c) => c.title.startsWith("How each level spends its week"));
  const basic = chartSpec(chart, 4).basicChart;
  assert.equal(basic.stackedType, "STACKED");
  assert.equal(basic.series.length, 4);
  assert.equal(basic.domains[0].domain.sourceRange.sources[0].startRowIndex, 10);
});

test("a chart whose definition is unchanged is left alone, keeping hand styling; a changed one is remade", () => {
  const sheets = [{ properties: { sheetId: 2, title: "compare-direction" }, charts: [
    { chartId: 1, spec: { title: "Where you want to grow" } },
    { chartId: 2, spec: { title: "Where you want to grow: the answers in each group" } },
  ] }];
  const first = chartRequests(sheets, []);
  assert.equal(first.kept, 0);
  assert.equal(first.requests.filter((r) => r.deleteEmbeddedObject).length, 2);
  const again = chartRequests(sheets, first.rows);
  assert.deepEqual(again.requests, []);
  assert.equal(again.kept, 2);
  const changed = first.rows.map((r) => (r.title === "Where you want to grow" ? { ...r, definition: "older" } : r));
  const third = chartRequests(sheets, changed);
  assert.deepEqual(third.requests.map((r) => Object.keys(r)[0]), ["deleteEmbeddedObject", "addChart"]);
  assert.equal(third.requests[0].deleteEmbeddedObject.objectId, 1);
});

test("findings-areas gives each area's share of the teams that answered", () => {
  const f = presentationLayout("agg", null, "disc")["findings-areas"].formula;
  assert.match(f, /team_total, ROWS\(UNIQUE\(prj_col\("team"\)\)\)/);
  assert.match(f, /"teams marking it critical","% of teams"/);
  assert.equal(CHARTS.find((c) => c.tab === "findings-areas").value, 3);
});

test("answer-mapping shows every answer, as typed, under the bucket it was assigned to", () => {
  const layout = presentationLayout("agg", null, "disc");
  const f = layout["answer-mapping"].formula;
  assert.match(f, /'answers'!D2:D <> "unsure"/);
  assert.match(f, /pair_key & " ×" & pair_count/);
  const chart = CHARTS.find((c) => c.tab === "answer-mapping");
  const t = chartSpec(chart, 7).treemapChart;
  assert.equal(t.minValue, undefined);
  assert.deepEqual([t.labels, t.parentLabels, t.sizeData, t.colorData].map((r) => r.sourceRange.sources[0].startColumnIndex), [0, 1, 2, 3]);
  // The direction treemap keeps its definition, so set-up leaves it (and any hand styling) alone.
  const direction = chartSpec(CHARTS.find((c) => c.title === "Where you want to grow: the answers in each group"), 7).treemapChart;
  assert.deepEqual([direction.minValue, direction.maxValue], [0, 4]);
});
