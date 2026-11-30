import { test } from "node:test";
import assert from "node:assert/strict";
import { nextQuarter, startingPlan, techLeadTeams, reportsByLevel, leadsNeeded, planRows, planProblems, isDefaultLeads, plannedReports, withPlanned, peopleLeadsToday, DEFAULT_RATIOS } from "../src/plan.js";

test("the survey is for the quarter after today's", () => {
  assert.equal(nextQuarter(new Date(2026, 10, 25)), "2027-Q1");
  assert.equal(nextQuarter(new Date(2027, 0, 1)), "2027-Q2");
});

const staffing = [
  { quarter: "2026-Q4", person: "P1", project: "Alpha", team: "Alpha / Search", level: "4" },
  { quarter: "2026-Q4", person: "P2", project: "Alpha", team: "Alpha / Search", level: "3" },
  { quarter: "2026-Q4", person: "P3", project: "Alpha", team: "Alpha / Intake", level: "5" },
  { quarter: "2026-Q4", person: "P4", project: "Beta", team: "Beta", level: "3" },
  { quarter: "2026-Q4", person: "P5", project: "Beta", team: "Beta", level: "3" },
  { quarter: "2026-Q4", person: "P6", project: "Beta", team: "Beta", level: "3" },
  { quarter: "2026-Q4", person: "P7", project: "Beta", team: "Beta", level: "6" },
  { quarter: "2026-Q3", person: "P8", project: "Gone", team: "Gone", level: "3" },
];

test("every staffed team needs a tech lead, with the model's default, plus one engagement lead per multi-team project", () => {
  assert.deepEqual(techLeadTeams(staffing), [
    { team: "Alpha / Engagement", project: "Alpha", size: 3, default: "comprehensive" },
    { team: "Alpha / Intake", project: "Alpha", size: 1, default: "conceptual" },
    { team: "Alpha / Search", project: "Alpha", size: 2, default: "conceptual" },
    { team: "Beta", project: "Beta", size: 4, default: "strategic" },
  ]);
});

test("reports per level come from the latest staffing, and leads round up to a quarter person like the model", () => {
  assert.deepEqual(reportsByLevel(staffing), { 3: 4, 4: 1, 5: 1, 6: 1 });
  assert.equal(leadsNeeded(4, 7), 0.75);
  assert.equal(leadsNeeded(14, 7), 2);
  assert.equal(leadsNeeded(3, 0), 0);
});

const plan = [
  { quarter: "2026-Q3", kind: "domain", subject: "Old", value: "Tax", submitted_at: "1" },
  { quarter: "2026-Q4", kind: "adjust", subject: "AI", method: "conceptual", value: "2", reason: "Business development", submitted_at: "1" },
  { quarter: "2026-Q4", kind: "adjust", subject: "AI", method: "strategic", value: "1", reason: "Expected project", submitted_at: "2" },
  { quarter: "2026-Q4", kind: "tech-lead", subject: "Beta", method: "strategic", value: "2", submitted_at: "2" },
  { quarter: "2026-Q4", kind: "tech-lead", subject: "Beta", method: "conceptual", value: "1", submitted_at: "2" },
  { quarter: "2026-Q4", kind: "tech-lead", subject: "Alpha / Search", method: "", value: "0", submitted_at: "2" },
  { quarter: "2026-Q4", kind: "people-lead", subject: "3", method: "conceptual", value: "8", submitted_at: "2" },
  { quarter: "2026-Q4", kind: "domain", subject: "Alpha", value: "Legislation", submitted_at: "2" },
];

test("the form starts from the latest submission of the latest quarter, with domains carried forward from any quarter", () => {
  const start = startingPlan(plan, "2027-Q1");
  assert.equal(start.from, "2026-Q4");
  assert.deepEqual(start.adjustments, [{ subject: "AI", values: { strategic: { value: 1, reason: "Expected project" } } }]);
  assert.deepEqual(start.techLeads, { Beta: { strategic: 2, conceptual: 1 }, "Alpha / Search": {} });
  assert.deepEqual(start.ratios.find((r) => r.level === 3), { level: 3, ratio: 8, method: "conceptual" });
  assert.deepEqual(start.ratios.find((r) => r.level === 6), DEFAULT_RATIOS.find((r) => r.level === 6));
  assert.deepEqual(start.domains, { Old: "Tax", Alpha: "Legislation" });
});

test("a first survey starts from the default ratios and nothing else", () => {
  const start = startingPlan([], "2027-Q1");
  assert.equal(start.from, null);
  assert.deepEqual(start.ratios, DEFAULT_RATIOS);
  assert.deepEqual([start.adjustments, start.techLeads, start.domains], [[], {}, {}]);
});

test("answers become one plan row each; zero adjustments, default tech leads and blank domains are left out", () => {
  const rows = planRows("2027-Q1", {
    adjustments: [{ subject: " AI ", values: { conceptual: { value: 2, reason: "Business development" }, strategic: { value: 0, reason: "" } } }],
    techLeads: { Beta: { conceptual: 0, strategic: 2, comprehensive: 1 }, "Alpha / Search": { conceptual: 0 } },
    ratios: [{ level: 3, ratio: 7, method: "conceptual" }],
    domains: { Alpha: "Legislation", Beta: " " },
  });
  assert.deepEqual(rows, [
    { quarter: "2027-Q1", kind: "adjust", subject: "AI", method: "conceptual", value: 2, reason: "Business development" },
    { quarter: "2027-Q1", kind: "tech-lead", subject: "Beta", method: "strategic", value: 2, reason: "" },
    { quarter: "2027-Q1", kind: "tech-lead", subject: "Beta", method: "comprehensive", value: 1, reason: "" },
    // No tech lead at all is saved too, so it isn't mistaken for the default.
    { quarter: "2027-Q1", kind: "tech-lead", subject: "Alpha / Search", method: "", value: 0, reason: "" },
    { quarter: "2027-Q1", kind: "people-lead", subject: 3, method: "conceptual", value: 7, reason: "" },
    { quarter: "2027-Q1", kind: "domain", subject: "Alpha", method: "", value: "Legislation", reason: "" },
  ]);
});

test("a team's tech leads are the default only when they are exactly one at the default working method", () => {
  assert.equal(isDefaultLeads({ strategic: 1, conceptual: 0 }, "strategic"), true);
  assert.equal(isDefaultLeads({ strategic: 2 }, "strategic"), false);
  assert.equal(isDefaultLeads({ strategic: 1, conceptual: 1 }, "strategic"), false);
  assert.equal(isDefaultLeads({}, "strategic"), false);
});

test("problems: an adjustment needs an expertise and a reason, and a ratio a whole number of reports", () => {
  assert.deepEqual(planProblems({
    adjustments: [
      { subject: "", values: { operative: { value: 1, reason: "Winding down" } } },
      { subject: "AI", values: { strategic: { value: -1, reason: "" } } },
    ],
    ratios: [{ level: 4, ratio: 0, method: "conceptual" }],
  }), [
    "An adjustment has no expertise.",
    "AI, strategic: choose a reason.",
    "Reports at level 4: reports per lead must be a whole number above 0.",
  ]);
  assert.deepEqual(planProblems({ adjustments: [], ratios: DEFAULT_RATIOS }), []);
});

test("reports per level include the headcount strategic adjustments add or remove, never below zero", () => {
  const adjustments = [
    { subject: "AI", values: { operative: { value: 2 }, strategic: { value: 1 } } },
    { subject: "X", values: { comprehensive: { value: -2 } } },
  ];
  assert.deepEqual(plannedReports(adjustments), { 3: 2, 4: 0, 5: 1, 6: -2 });
  assert.deepEqual(withPlanned({ 3: 4, 4: 1, 5: 1, 6: 1 }, plannedReports(adjustments)), { 3: 6, 4: 1, 5: 2, 6: 0 });
});

test("people leads today, by the working method their level allows, from the staffing's people_lead column", () => {
  const rows = [
    { quarter: "Q", person: "P1", level: "5", people_lead: "" },
    { quarter: "Q", person: "P2", level: "3", people_lead: "P1" },
    { quarter: "Q", person: "P3", level: "4", people_lead: "P1" },
    { quarter: "Q", person: "P4", level: "4", people_lead: "P3" },
  ];
  assert.deepEqual(peopleLeadsToday(rows), { known: true, byMethod: { strategic: 1, conceptual: 1 } });
  assert.deepEqual(peopleLeadsToday(rows.map((r) => ({ ...r, people_lead: "" }))), { known: false, byMethod: {} });
});

test("new engineers per level start from the last plan and are saved when not zero", () => {
  const start = startingPlan([
    { quarter: "2026-Q4", kind: "new-people", subject: "3", value: "2", submitted_at: "1" },
    { quarter: "2026-Q4", kind: "new-people", subject: "6", value: "-1", submitted_at: "1" },
  ], "2027-Q1");
  assert.deepEqual(start.newPeople, { 3: 2, 6: -1 });
  assert.deepEqual(startingPlan([], "2027-Q1").newPeople, null);
  assert.deepEqual(planRows("2027-Q1", { newPeople: { 3: 2, 4: 0 } }), [
    { quarter: "2027-Q1", kind: "new-people", subject: 3, method: "", value: 2, reason: "" },
  ]);
});
