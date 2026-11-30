// The portal: shows the data mode, and offers discipline heads the set-up actions: fill the prototype sheet with
// dummy data, set up the live sheets' tabs and imports, and set up the IC form.
import { generateDummyData } from "./dummy.js";
import { bar, currentMode, loadConfig, DATA_TABS, SHEET_LABEL } from "./source.js";
import { token, hasToken, canEdit, readTabs, readHeader, replaceTabs, appendRows, setUpTabs, withSheet, grantAll, tabTitles, getForm, updateForm, sheetCharts, updateSheet, writeRange, readRange } from "./google.js";
import { liveLayout } from "./sheets.js";
import { FORM_INFO, formItems, formRequests, branchRequest, supplyFormula } from "./icform.js";
import { readAreas, areaIssues, areasAfterGrouping, canonicalDemand, likelyDuplicates } from "./areas.js";
import { formRows } from "./prefill.js";
import { PROJECT_TYPE_HEADER, PROJECT_TYPE_SEED, readProjectTypes, projectTypeIssues, dummyProjectTypes, parseTypeAreas, typesAfterGrouping, typeAreaChanges } from "./projecttypes.js";
import { descriptionItems, descriptionPrompt, parseDescriptions, descriptionChanges, withDescriptions, withLevels } from "./descriptions.js";
import { POLL_INFO, SETTINGS_HEADER, pollItems, presentationLayout, settingsRows, latestQuarter, pollAnswers, unmatched, mappingPrompt, parseMapping, mappingAfter, mappingChanges, chartRequests, CHARTS_TAB, dummyResponses, DUMMY_TAB, DUMMY_HEADER, leadershipDemand, LEADERSHIP_TAB, WEIGHTS_TAB, WEIGHTS_RANGE, WEIGHTS_HEADER, weightValues, weightsAsText, DEFAULT_WEIGHTS } from "./poll.js";
import { compareBuckets, bucketPrompt, parseBuckets, readBuckets, areasToGroup, pending, bucketNames, nextHistory, aliasesOf, inferHistory, bucketsWithoutExamples, bucketRowsAfter, areaDemand, areaCritical, bucketGaps, splitFamilies, fixPrompt, typeDemand, BUCKET_COUNT } from "./buckets.js";

const mode = await currentMode();
bar(mode);

const panel = document.getElementById("sheet-setup");
const status = panel.querySelector("output");

// Runs a set-up action from a button: signs in first, while the click still counts as the person's own
// (browsers block popups opened later), and reports any failure in the panel.
function action(button, failure, run, out = status) {
  button.addEventListener("click", async () => {
    for (const b of panel.querySelectorAll("button")) b.disabled = true;
    try {
      const config = await loadConfig();
      await run(config, await token(config.clientId));
    } catch (err) {
      out.replaceChildren(`${failure} ${err.message}`);
    } finally {
      for (const b of panel.querySelectorAll("button")) b.disabled = false;
    }
  });
}

// Generates the dummy data in the browser from the staffing snapshot in the discipline sheet, and writes it to the
// prototype sheet. Only team structure and levels are used: names and emails never leave the discipline sheet.
async function loadDummyData(config, t) {
  status.replaceChildren("Reading the staffing snapshot…");
  const id = config.sheets.discipline;
  const { rows, absent } = await withSheet(config, t, id, SHEET_LABEL.discipline, () => readTabs(t, id, ["staffing", "areas", "project-types", "buckets"]));
  // project-types and buckets may not exist yet: the survey then offers no types, and generic examples.
  if (absent.some((tab) => !["project-types", "buckets"].includes(tab)) || !rows.staffing.length) {
    throw new Error("The discipline sheet's staffing tab is empty: paste the ds-staffing snapshot into it first (see Set up live sheets).");
  }
  status.replaceChildren("Generating the dummy data…");
  const data = generateDummyData(rows.staffing, readAreas(rows.areas));
  // The prototype pages read the area list from the prototype sheet, like everything else in prototype mode.
  data.areas = rows.areas;
  // The bucket list with its examples, so the prototype survey shows the real ones.
  data.buckets = rows.buckets;
  // Types the discipline sheet leaves blank get guessed areas, so the prototype shows them working.
  data["project-types"] = dummyProjectTypes(rows["project-types"], readAreas(rows.areas).names);
  status.replaceChildren("Writing to the prototype sheet…");
  await withSheet(config, t, config.sheets.prototype, SHEET_LABEL.prototype, () => replaceTabs(t, config.sheets.prototype, data));
  const total = Object.values(data).reduce((n, rows) => n + rows.length, 0);
  status.replaceChildren(`Done: ${total} rows in ${DATA_TABS.length} tabs.`);
}

// The tab a form writes to in a sheet: the IC form's in the IC responses sheet, the poll's in the presentation
// sheet. Its name depends on the form owner's language.
async function responsesTab(config, t, sheet = "icResponses", form = "IC form") {
  const id = config.sheets[sheet];
  const tabs = [...await withSheet(config, t, id, SHEET_LABEL[sheet], () => tabTitles(t, id))];
  // Re-linking a form adds a new tab ("Form responses 2") and leaves the old one behind: the highest number is current.
  const number = (name) => Number(name.match(/(\d+)\s*$/)?.[1] ?? 0);
  const tab = tabs.filter((name) => /^(Form responses|Formularantworten)/i.test(name)).sort((a, b) => number(b) - number(a))[0];
  if (!tab) throw new Error(`The ${SHEET_LABEL[sheet]} has no form responses tab (found: ${tabs.join(", ")}). Link the ${form} to it first.`);
  return tab;
}

// An empty project-types tab gets the project types, their areas left to fill in. Returns the lines to report.
async function seedProjectTypes(config, t, areaNames) {
  const id = config.sheets.discipline;
  let { rows } = await withSheet(config, t, id, SHEET_LABEL.discipline, () => readTabs(t, id, ["project-types"]));
  const lines = [];
  if (!readProjectTypes(rows["project-types"]).length) {
    await withSheet(config, t, id, SHEET_LABEL.discipline, () => appendRows(t, id, "project-types", PROJECT_TYPE_HEADER, PROJECT_TYPE_SEED));
    lines.push(`discipline sheet, project-types: added the ${PROJECT_TYPE_SEED.length} project types. Fill in the areas each suggests.`);
    rows = { "project-types": PROJECT_TYPE_SEED };
  }
  return [...lines, ...projectTypeIssues(rows["project-types"], areaNames).map((issue) => `discipline sheet, project-types: ${issue}`)];
}

// The policy domains, from the discipline plan's domain rows (project → domain): the IC form's domain grid.
async function readDomains(config, t) {
  const id = config.sheets.discipline;
  const { rows } = await withSheet(config, t, id, SHEET_LABEL.discipline, () => readTabs(t, id, ["plan"]));
  return [...new Set(rows.plan.filter((r) => r.kind === "domain" && r.value).map((r) => r.value))].sort();
}

// The buckets as a sheet holds them: the bucket list with its examples, the areas tab (its rows, and as readAreas
// gives it, with the bucket each area is in), the names the IC form and supply use, and where former buckets went.
// sheet: "discipline" holds the real buckets; "prototype" the dummy ones, written by the panel in prototype mode.
async function readBucketTabs(config, t, sheet = "discipline") {
  const id = config.sheets[sheet];
  const { rows } = await withSheet(config, t, id, SHEET_LABEL[sheet], () => readTabs(t, id, ["buckets", "bucket-history", "areas", "project-types"]));
  const catalogue = readAreas(rows.areas);
  return { list: rows.buckets, history: rows["bucket-history"], areaRows: rows.areas, catalogue, names: bucketNames(rows.buckets, catalogue.bucketRows), typeRows: rows["project-types"], projectTypes: readProjectTypes(rows["project-types"]) };
}

// Retroactive bucket history: every bucket the IC form ever asked about is a column of its responses. Former ones
// the history doesn't know yet are placed by their areas and added to the discipline sheet's bucket-history tab,
// where they can be corrected by hand. Returns the added rows; reports in lines.
async function recoverHistory(config, t, tab, history, catalogue, lines) {
  status.replaceChildren("Looking for former buckets in the IC responses…");
  const headers = await readHeader(t, config.sheets.icResponses, tab);
  // Former default buckets were recorded in the history when the buckets were merged into the areas tab.
  const { rows, unresolved } = inferHistory(headers, catalogue.bucketRows, history, {}, new Date().toISOString());
  if (rows.length) {
    const id = config.sheets.discipline;
    await withSheet(config, t, id, SHEET_LABEL.discipline, () => replaceTabs(t, id, { "bucket-history": [...history, ...rows] }));
    lines.push(`discipline sheet, bucket-history: former buckets found in the IC responses, now counted with their closest match: ${rows.map((r) => `${r.bucket} → ${r.now}`).join(", ")}. Correct any in the tab and run this again.`);
  }
  if (unresolved.length) {
    lines.push(`IC responses: answers under ${unresolved.join(", ")} aren't counted: no current bucket matches. Add a row for each to the discipline sheet's bucket-history tab (bucket, now) and run this again.`);
  }
  return rows;
}

// Survey sheets first, so the aggregate sheet's imports point at tabs that exist.
async function setUpLiveSheets(config, t) {
  // Every sheet set up below, handed over in one Picker rather than one after another.
  await grantAll(config, t, ["discipline", "projects", "aggregate", "icResponses"].map((sheet) => ({ id: config.sheets[sheet], label: SHEET_LABEL[sheet] })));
  const layout = liveLayout(config.sheets);
  const lines = [];
  const { list: listedBuckets, history, areaRows, catalogue, names: areas } = await readBucketTabs(config, t);
  status.replaceChildren(`Finding the IC form's responses…`);
  // Without linked responses the rest is still worth setting up: supply just waits for a later run.
  try {
    const tab = await responsesTab(config, t);
    lines.push(`IC responses sheet: counting from the “${tab}” tab`);
    const fullHistory = [...history, ...(await recoverHistory(config, t, tab, history, catalogue, lines))];
    layout.aggregate.supply = { formula: supplyFormula(config.sheets.icResponses, tab, areas, aliasesOf(fullHistory), await readDomains(config, t)) };
  } catch (err) {
    lines.push(`aggregate sheet, supply: skipped. ${err.message}`);
  }
  // Sources first, so every import points at a tab that exists.
  for (const sheet of ["discipline", "projects", "aggregate"]) {
    status.replaceChildren(`Setting up the ${SHEET_LABEL[sheet]}…`);
    const id = config.sheets[sheet];
    const notes = await withSheet(config, t, id, SHEET_LABEL[sheet], () => setUpTabs(t, id, layout[sheet]));
    lines.push(...notes.map((n) => `${SHEET_LABEL[sheet]}, ${n}`));
  }
  lines.push(...areaIssues(areaRows, listedBuckets).map((issue) => `discipline sheet, areas: ${issue}`));
  lines.push(...(await seedProjectTypes(config, t, catalogue.names)));
  const bare = bucketsWithoutExamples(areas, listedBuckets);
  if (bare.length) lines.push(`discipline sheet, buckets: buckets without all four examples, shown with generic ones in the survey: ${bare.join(", ")}. Fill them in there, or use Ask Gemini in the portal's Descriptions panel.`);
  // Google lets nobody approve an import through the API: it takes one click in each importing sheet.
  const link = (sheet) => Object.assign(document.createElement("a"), {
    href: `https://docs.google.com/spreadsheets/d/${config.sheets[sheet]}/edit`, target: "_blank", rel: "noopener", textContent: SHEET_LABEL[sheet],
  });
  const list = document.createElement("ul");
  list.append(...lines.map((l) => Object.assign(document.createElement("li"), { textContent: l })));
  status.replaceChildren("Done.", list, "Last step, once per source: open the ", link("aggregate"), " and the ", link("projects"),
    ", click a cell showing #REF! and choose Allow access.");
}

// Brings the IC form in line with formItems(), keeping existing questions' IDs so response columns stay put.
async function setUpIcForm(config, t) {
  const id = config.icFormId;
  status.replaceChildren("Reading the top areas…");
  const { names: areas } = await readBucketTabs(config, t);
  const domains = await readDomains(config, t);
  status.replaceChildren("Reading the IC form…");
  const form = await withSheet(config, t, id, "IC form", () => getForm(t, id), "FORMS");
  status.replaceChildren("Updating the questions…");
  const { form: updated } = await updateForm(t, id, [
    { updateFormInfo: { info: FORM_INFO, updateMask: "title,description" } },
    ...formRequests(form.items ?? [], formItems(areas, domains)),
  ]);
  await updateForm(t, id, [branchRequest(updated.items)]);
  // The IC page fills the form through a pre-filled link. Engineers can't read the form, so its link and entry
  // IDs go to the aggregate sheet, which they can.
  status.replaceChildren("Writing the form's link for the IC page…");
  const aggregate = config.sheets.aggregate;
  await withSheet(config, t, aggregate, SHEET_LABEL.aggregate,
    () => replaceTabs(t, aggregate, { form: formRows(updated.items, updated.responderUri ?? form.responderUri) }));
  let email = "Verified email collection: on.";
  try {
    await updateForm(t, id, [{ updateSettings: { settings: { emailCollectionType: "VERIFIED" } , updateMask: "emailCollectionType" } }]);
  } catch {
    email = "Verified email collection: couldn't be set through the API, turn it on in Settings → Responses.";
  }
  const open = Object.assign(document.createElement("a"), {
    href: `https://docs.google.com/forms/d/${id}/edit#settings`, target: "_blank", rel: "noopener", textContent: "the form's settings",
  });
  const list = document.createElement("ul");
  list.append(...[
    `Questions: ${updated.items.length} items, ${areas.length} areas in the grid, ${domains.length} domains in the domain grid.`,
    "IC page: the form's link and entry IDs are in the aggregate sheet's form tab, for pre-filled links.",
    email,
  ].map((l) => Object.assign(document.createElement("li"), { textContent: l })));
  status.replaceChildren("Done.", list, "Google allows these only by hand, in ", open,
    ": restrict responses to DigitalService, allow response editing, and link responses to the IC responses sheet. Then run Set up live sheets for the supply counts.");
}

// The offsite poll (docs/offsite-talk.md): brings the poll form in line with pollItems(), and sets up the
// presentation sheet's imports from the aggregate sheet and the formulas behind the talk's findings and comparisons.
async function setUpPoll(config, t) {
  const id = config.surveyFormId;
  const sheet = config.sheets.presentation;
  if (!id || !sheet) throw new Error("config.js needs surveyFormId and sheets.presentation.");
  await grantAll(config, t, ["presentation", "aggregate"].map((s) => ({ id: config.sheets[s], label: SHEET_LABEL[s] })));
  status.replaceChildren("Reading the poll form…");
  const form = await withSheet(config, t, id, "poll form", () => getForm(t, id), "FORMS");
  status.replaceChildren("Updating the questions…");
  const { form: updated } = await updateForm(t, id, [
    { updateFormInfo: { info: POLL_INFO, updateMask: "title,description" } },
    ...formRequests(form.items ?? [], pollItems()),
  ]);
  let email = "Email collection: off.";
  try {
    await updateForm(t, id, [{ updateSettings: { settings: { emailCollectionType: "DO_NOT_COLLECT" }, updateMask: "emailCollectionType" } }]);
  } catch {
    email = "Email collection: couldn't be turned off through the API, turn it off in Settings → Responses.";
  }
  const lines = [`Poll form: ${updated.items.length} items in three sections.`, email];
  // The quarter the findings are for: the latest the Tech Leads answered for. Written once; edit it in the tab.
  const { rows } = await withSheet(config, t, sheet, SHEET_LABEL.presentation, () => readTabs(t, sheet, ["settings"]));
  if (!rows.settings.length) {
    const { rows: agg } = await readTabs(t, config.sheets.aggregate, ["demand"]);
    const quarter = latestQuarter(agg.demand);
    await replaceTabs(t, sheet, { settings: settingsRows(quarter) });
    lines.push(`presentation sheet, settings: quarter ${quarter || "(none found, fill it in)"}, the top 5 buckets count as the projects' list. Change either there.`);
  } else lines.push(`presentation sheet, settings: kept as they are (${SETTINGS_HEADER.join(", ")}).`);
  // Level weights, in the settings tab beside the other settings: written once, then the discipline heads' to edit.
  // Weights edited in the level-weights tab earlier versions used are carried over.
  const settingsHeader = await readHeader(t, sheet, "settings");
  // Weights stored as text (an earlier version wrote them so, shown as '80) are reset to the starting values.
  const stored = await readRange(t, sheet, "settings", WEIGHTS_RANGE);
  if (weightsAsText(stored)) {
    await writeRange(t, sheet, "settings", WEIGHTS_RANGE, weightValues(DEFAULT_WEIGHTS));
    lines.push(`presentation sheet, settings: level weights were stored as text, so reset to the starting values as numbers in ${WEIGHTS_RANGE}.`);
  } else if (settingsHeader[3] !== WEIGHTS_HEADER[0]) {
    const { rows: old } = await readTabs(t, sheet, [WEIGHTS_TAB]);
    const weights = old[WEIGHTS_TAB].length ? old[WEIGHTS_TAB] : DEFAULT_WEIGHTS;
    await writeRange(t, sheet, "settings", WEIGHTS_RANGE, weightValues(weights));
    lines.push(`presentation sheet, settings: level weights added in ${WEIGHTS_RANGE} (${old[WEIGHTS_TAB].length ? `from the ${WEIGHTS_TAB} tab, which you can now delete` : "a guess at how each level spends its week"}). Adjust them there; each row should sum to 100.`);
  } else lines.push("presentation sheet, settings: level weights kept as they are.");
  // Leadership roles as demand per working method, from the staffing snapshot and the plan. Counts only; worked out
  // here with the discipline survey's own rules, as a formula couldn't. Refreshed on every run.
  status.replaceChildren("Working out leadership roles…");
  const { rows: settingRows } = await readTabs(t, sheet, ["settings"]);
  const quarter = settingRows.settings.find((r) => r.setting === "quarter")?.value ?? "";
  const disc = config.sheets.discipline;
  const { rows: discRows } = await withSheet(config, t, disc, SHEET_LABEL.discipline, () => readTabs(t, disc, ["staffing", "plan"]));
  const leadership = leadershipDemand(discRows.staffing, discRows.plan, quarter);
  await replaceTabs(t, sheet, { [LEADERSHIP_TAB]: leadership });
  lines.push(`presentation sheet, leadership: people leads ${leadership.map((r) => `${r.method} ${r.people_leads}`).join(", ")}; tech leads ${leadership.map((r) => `${r.method} ${r.tech_leads}`).join(", ")}; each counted as 10% of a person (for ${quarter}).`);
  let responses = null;
  try {
    responses = await responsesTab(config, t, "presentation", "poll form");
    lines.push(`presentation sheet: answers read from the “${responses}” tab.`);
  } catch (err) {
    lines.push(`presentation sheet, answers: dummy responses only for now. ${err.message} Then run this again.`);
  }
  status.replaceChildren("Setting up the presentation sheet…");
  const notes = await setUpTabs(t, sheet, presentationLayout(config.sheets.aggregate, responses, config.sheets.discipline));
  lines.push(...notes.map((n) => `presentation sheet, ${n}`));
  status.replaceChildren("Adding the charts…");
  const { rows: chartRows } = await readTabs(t, sheet, [CHARTS_TAB]);
  const charts = chartRequests(await sheetCharts(t, sheet), chartRows[CHARTS_TAB]);
  if (charts.requests.length) await updateSheet(t, sheet, charts.requests);
  // Written after the charts, so a failed update leaves the record as it was and the next run tries again.
  await replaceTabs(t, sheet, { [CHARTS_TAB]: charts.rows });
  lines.push(`presentation sheet: ${charts.requests.filter((r) => r.addChart).length} charts made, ${charts.kept} unchanged and left as they are (with any styling done by hand, such as a transparent background).`);
  const link = (href, textContent) => Object.assign(document.createElement("a"), { href, target: "_blank", rel: "noopener", textContent });
  status.replaceChildren("Done.", listOf(lines),
    "By hand, in ", link(`https://docs.google.com/forms/d/${id}/edit#settings`, "the form's settings"),
    ": link responses to the presentation sheet, keep “View results summary” off, and limit to 1 response if you like. Then open the ",
    link(`https://docs.google.com/spreadsheets/d/${sheet}/edit`, SHEET_LABEL.presentation),
    ", click a cell showing #REF! and choose Allow access. Poll link for the slide: ",
    link(config.surveyForm ?? updated.responderUri, config.surveyForm ?? updated.responderUri), ".");
}

// Top areas: shows the current buckets and prompts when areas are ungrouped or the grouping is a quarter old.
// Gemini proposes regroupings through copy and paste: this app never calls it.
const bucketBox = document.getElementById("buckets");
const bucketStatus = bucketBox.querySelector("output");
const [askButton, previewButton, applyButton] = ["ask", "preview", "apply"].map((k) => document.getElementById(`buckets-${k}`));
const answerBox = document.getElementById("buckets-answer");
const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text ?? "" });
const listOf = (lines) => { const ul = el("ul"); ul.append(...lines.map((l) => el("li", l))); return ul; };
const bucketList = (groups) => listOf(groups.map((g) => `${g.name}: ${g.areas.join(", ")}`));
let bucketState = null;

// Where the panel reads and writes buckets: the discipline sheet live, the prototype sheet in prototype mode, so
// trying out a grouping on dummy data never touches the real one. Set up IC form and live sheets always use live.
const bucketSheet = () => (mode === "live" ? "discipline" : "prototype");

// Demand as everyone sees it: the aggregate sheet live, the prototype sheet otherwise. Gives the areas teams added.
async function readDemand(config, t) {
  const [sheet, tab] = mode === "live" ? ["aggregate", "demand"] : ["prototype", "project-demand"];
  const id = config.sheets[sheet];
  const { rows } = await withSheet(config, t, id, SHEET_LABEL[sheet], () => readTabs(t, id, [tab]));
  return rows[tab];
}

async function showBuckets(config, t) {
  const [{ list, history, areaRows, catalogue, typeRows, projectTypes }, rawDemand] = await Promise.all([readBucketTabs(config, t, bucketSheet()), readDemand(config, t)]);
  // Answers naming another name for an area count for that area, so other names are never grouped on their own.
  const demand = canonicalDemand(rawDemand, catalogue.aliases);
  const current = catalogue.bucketRows;
  const areas = areasToGroup(demand, current, catalogue.names);
  bucketState = { current, history, demand, areas, areaRows, catalogue, list, typeRows, projectTypes };
  showDescriptions({ list, areaRows, typeRows });
  const { ungrouped, stale, empty } = pending(current, areas);
  const prompt = document.getElementById("buckets-prompt");
  prompt.hidden = !(empty || ungrouped.length || stale);
  prompt.textContent = empty
    ? `No area is in a bucket yet. Ask Gemini to group all ${areas.length} areas.`
    : ungrouped.length
      ? `${ungrouped.length} area${ungrouped.length > 1 ? "s aren't" : " isn't"} in a bucket yet: ${ungrouped.join(", ")}. Ask Gemini to regroup.`
      : "The grouping is more than a quarter old. Ask Gemini to regroup, to see whether it still fits.";
  const { groups, generatedAt } = readBuckets(current);
  bucketState.prompt = bucketPrompt(areas, groups, areaDemand(demand), areaCritical(demand), bucketGaps(demand, history),
    { familyOf: catalogue.familyOf, duplicates: likelyDuplicates(areas), projectTypes, typeDemand: typeDemand(demand) });
  askButton.disabled = false;
  document.getElementById("buckets-current").replaceChildren(...(groups.length
    ? [el("p", `Current buckets${generatedAt ? `, grouped ${generatedAt.slice(0, 10)}` : ""}:`), bucketList(groups)]
    : []));
}

// Copies the prompt and opens Gemini, both straight from the click: browsers allow clipboard writes and new tabs
// only then. The admin's own Gemini, signed in with their own account; nothing goes through this app.
// out: where to say so; proposed: where to show the prompt when it can't be copied.
function askGemini(text, out, proposed) {
  // Without clipboard access, the prompt is shown on the page to copy by hand.
  const showPrompt = () => {
    out.replaceChildren("Couldn't copy the prompt. Copy it from here into Gemini, then paste Gemini's answer below:");
    proposed.replaceChildren(el("pre", text));
  };
  if (!navigator.clipboard) showPrompt();
  else navigator.clipboard.writeText(text).then(
    () => out.replaceChildren("Prompt copied. Paste it into Gemini, then paste Gemini's answer below."),
    showPrompt,
  );
  window.open("https://gemini.google.com/app", "_blank", "noopener");
}
askButton.addEventListener("click", () => askGemini(bucketState.prompt, bucketStatus, document.getElementById("buckets-proposed")));

async function previewBuckets(config, t) {
  // Reading may have failed when the panel opened, say before a sheet was handed to the app: try again.
  if (!bucketState) await showBuckets(config, t);
  const { current, areas, projectTypes } = bucketState;
  const parsed = parseBuckets(answerBox.value, areas);
  const { groups, same, families } = parsed;
  const { areasOf, errors: typeErrors } = parseTypeAreas(answerBox.value, projectTypes, areas);
  const errors = [...parsed.errors, ...typeErrors];
  if (errors.length) {
    applyButton.hidden = true;
    const fix = fixPrompt(errors, groups, Math.min(BUCKET_COUNT, areas.length));
    document.getElementById("buckets-proposed").replaceChildren(listOf(errors), el("p", "Paste this into the same Gemini chat, then paste its new answer above:"), el("pre", fix));
    // Copied for the admin when the browser allows it; it is shown above either way.
    navigator.clipboard?.writeText(fix).catch(() => {});
    return bucketStatus.replaceChildren("This answer can't be used as it is. A follow-up for Gemini is copied, or edit the answer here:");
  }
  const result = compareBuckets(readBuckets(current).groups, groups);
  Object.assign(bucketState, { result, same, families, areasOf });
  const typeChanges = typeAreaChanges(projectTypes, areasOf);
  const { familyOf } = bucketState.catalogue;
  const familyChanges = [...families].filter(([a, f]) => familyOf.get(a) !== f);
  // Families the new grouping splits across buckets: allowed, but worth a look before applying.
  const split = splitFamilies(result.buckets, new Map([...familyOf, ...families]));
  const changes = [
    ...[...same].map(([alias, main]) => `Same as: ${alias} → ${main}`),
    ...familyChanges.map(([a, f]) => `Family: ${a} → ${f}${familyOf.has(a) ? ` (was ${familyOf.get(a)})` : ""}`),
    ...split.map((s) => `Family split across buckets: ${s.family} (${s.buckets.join(", ")})`),
    ...result.added.map((c) => `New area: ${c.area} → ${c.to}`),
    ...result.moves.map((c) => `Moves: ${c.area}, ${c.from} → ${c.to}`),
    ...result.renamed.map((c) => `Renamed: ${c.from} → ${c.to}`),
    ...result.created.map((c) => `New bucket: ${c.name}${c.splitFrom ? `, split from ${c.splitFrom}` : ""}`),
    ...result.removed.map((c) => `Bucket gone: ${c.name}${c.mergedInto ? `, merged into ${c.mergedInto}` : ""}`),
    ...typeChanges.map((c) => `Project type ${c.type}: ${[
      ...(c.added.length ? [`pre-fills ${c.added.join(", ")}`] : []),
      ...(c.dropped.length ? [`no longer ${c.dropped.join(", ")}`] : []),
    ].join("; ")}`),
  ];
  const unchanged = result.unchanged && !same.size && !familyChanges.length && !typeChanges.length;
  bucketStatus.replaceChildren(unchanged ? "Regrouping changes nothing." : `${changes.length} change${changes.length > 1 ? "s" : ""}.`);
  applyButton.hidden = unchanged;
  document.getElementById("buckets-proposed").replaceChildren(...(unchanged ? [] : [
    listOf(changes), el("p", "The buckets after regrouping:"), bucketList(result.buckets),
  ]));
}

async function applyBuckets(config, t) {
  const sheet = bucketSheet();
  const id = config.sheets[sheet];
  const at = new Date().toISOString();
  const { result, history, areaRows, same, families, list, typeRows, areasOf } = bucketState;
  // Areas teams added that the grouping placed join the area list, with their bucket.
  const known = new Set(areaRows.map((r) => r.area));
  const added = result.buckets.flatMap((b) => b.areas).filter((a) => !known.has(a));
  const tabs = {
    areas: areasAfterGrouping(areaRows, result.buckets, at, { same, families }),
    buckets: bucketRowsAfter(result, list),
    "bucket-history": nextHistory(history, result, at),
    // Only when Gemini gave any, so a sheet without the tab doesn't get an empty one.
    ...(areasOf.size ? { "project-types": typesAfterGrouping(typeRows, areasOf) } : {}),
  };
  await withSheet(config, t, id, SHEET_LABEL[sheet], () => replaceTabs(t, id, tabs));
  applyButton.hidden = true;
  answerBox.value = "";
  document.getElementById("buckets-proposed").replaceChildren();
  await showBuckets(config, t);
  bucketStatus.replaceChildren(sheet === "prototype"
    ? "Saved to the prototype sheet. The discipline view in prototype mode now counts demand, ratings and activity per bucket. The live buckets are unchanged."
    : "Saved. Run Set up IC form and then Set up live sheets, so the form and the supply counts use the new buckets. Renamed or new buckets get new response columns; answers under a former bucket count towards the bucket it went to (the bucket-history tab)."
      + (added.length ? ` Added to the area list: ${added.join(", ")}.` : ""));
}

action(previewButton, "Could not preview the regrouping.", previewBuckets, bucketStatus);
action(applyButton, "Could not save the buckets.", applyBuckets, bucketStatus);

// Descriptions: a second Gemini workflow, the same copy-and-paste way, writing the description column of the
// buckets, areas and project-types tabs. It reads what showBuckets read, so it follows the same sheet.
const descBox = document.getElementById("descriptions");
const descStatus = descBox.querySelector("output");
const [descAsk, descPreview, descApply] = ["ask", "preview", "apply"].map((k) => document.getElementById(`descriptions-${k}`));
const descAnswer = document.getElementById("descriptions-answer");
const descProposed = document.getElementById("descriptions-proposed");
let descState = null;

function showDescriptions(tabs) {
  const items = descriptionItems({ bucketList: tabs.list, areaRows: tabs.areaRows, typeRows: tabs.typeRows });
  const all = [...items.buckets, ...items.areas, ...items.types];
  // A bucket missing any level description counts as blank too: the survey would show generic ones.
  const blank = all.filter((i) => !i.description?.trim() || i.levels?.some((l) => !l.trim())).length;
  descState = { ...tabs, items, prompt: descriptionPrompt(items) };
  descAsk.disabled = !all.length;
  document.getElementById("descriptions-current").replaceChildren(el("p", blank
    ? `${blank} of ${all.length} buckets, areas and project types have no description or level descriptions yet.`
    : `All ${all.length} buckets, areas and project types have a description. Ask Gemini to check they still fit.`));
}

descAsk.addEventListener("click", () => askGemini(descState.prompt, descStatus, descProposed));

async function previewDescriptions(config, t) {
  if (!descState) await showBuckets(config, t);
  const parsed = parseDescriptions(descAnswer.value, descState.items);
  descApply.hidden = true;
  if (parsed.errors.length) {
    descProposed.replaceChildren(listOf(parsed.errors));
    return descStatus.replaceChildren("This answer can't be used as it is. Fix the names above in the answer, or ask Gemini again:");
  }
  const changes = descriptionChanges(descState.items, parsed);
  descState.parsed = parsed;
  descApply.hidden = !changes.length;
  const label = { bucket: "Bucket", levels: "Level descriptions of", area: "Area", type: "Project type" };
  descStatus.replaceChildren(changes.length ? `${changes.length} description${changes.length > 1 ? "s" : ""} would change.` : "Every description stays as it is.");
  descProposed.replaceChildren(
    ...(changes.length ? [listOf(changes.map((c) => `${label[c.kind]} ${c.name}: ${c.to}${c.from ? ` (was: ${c.from})` : ""}`))] : []),
    ...(parsed.missing.length ? [el("p", `No description from Gemini, so kept as they are: ${parsed.missing.join(", ")}.`)] : []),
  );
}

async function applyDescriptions(config, t) {
  const sheet = bucketSheet();
  const id = config.sheets[sheet];
  const { list, areaRows, typeRows, parsed } = descState;
  // Only tabs with rows to describe: rewriting an empty tab would clear its header row.
  const tabs = Object.fromEntries([
    ["buckets", list, "bucket", parsed.bucket],
    ["areas", areaRows, "area", parsed.area],
    ["project-types", typeRows, "project_type", parsed.type],
  ].filter(([, rows, , found]) => rows.length && found.size).map(([tab, rows, column, found]) => [tab, withDescriptions(rows, column, found)]));
  // A bucket line always has both its description and its levels, so the buckets tab is in tabs whenever levels are.
  if (tabs.buckets) tabs.buckets = withLevels(tabs.buckets, parsed.levels);
  await withSheet(config, t, id, SHEET_LABEL[sheet], () => replaceTabs(t, id, tabs));
  descApply.hidden = true;
  descAnswer.value = "";
  descProposed.replaceChildren();
  await showBuckets(config, t);
  descStatus.replaceChildren(`Saved to the ${SHEET_LABEL[sheet]}.`);
}

action(descPreview, "Could not preview the descriptions.", previewDescriptions, descStatus);
action(descApply, "Could not save the descriptions.", applyDescriptions, descStatus);

// Poll answers: a third Gemini workflow, the same copy-and-paste way. Gemini maps the poll's free-text answers that
// name no area exactly to an area and bucket; applying writes the presentation sheet's mapping tab, which its
// answers tab reads. Always the live areas: the poll is real. Answers keep arriving, so reading is a button of its own.
const pollBox = document.getElementById("poll");
const pollStatus = pollBox.querySelector("output");
const [pollRead, pollAsk, pollPreview, pollApply] = ["read", "ask", "preview", "apply"].map((k) => document.getElementById(`poll-${k}`));
const pollAnswer = document.getElementById("poll-answer");
const pollProposed = document.getElementById("poll-proposed");
let pollState = null;

// The form's responses tab, or null while the form isn't linked: dummy responses alone can then be tried out.
const pollResponsesTab = (config, t) => responsesTab(config, t, "presentation", "poll form").catch(() => null);

// Real and dummy responses together, as the presentation sheet's answers tab reads them.
async function readPoll(config, t) {
  const id = config.sheets.presentation;
  const tab = await pollResponsesTab(config, t);
  const [{ rows }, { catalogue, list, names }] = await Promise.all([
    withSheet(config, t, id, SHEET_LABEL.presentation, () => readTabs(t, id, [...(tab ? [tab] : []), DUMMY_TAB, "mapping"])),
    readBucketTabs(config, t),
  ]);
  // Only the buckets tab's buckets, as the presentation sheet counts: a bucket left only on some area row is stale.
  const listed = list.map((r) => r.bucket?.trim()).filter(Boolean);
  const buckets = listed.length ? listed : names;
  const responses = [...(tab ? rows[tab] : []), ...rows[DUMMY_TAB]];
  const answers = pollAnswers(responses);
  const asked = unmatched(answers, catalogue, buckets);
  pollState = { catalogue, buckets, mapping: rows.mapping, asked, prompt: mappingPrompt(asked, { catalogue, buckets, mapping: rows.mapping }) };
  pollAsk.disabled = !asked.length;
  const mapped = asked.filter((a) => rows.mapping.some((m) => m.answer?.trim().toLowerCase() === a.toLowerCase())).length;
  const dummies = rows[DUMMY_TAB].length ? ` (${rows[DUMMY_TAB].length} of them dummy)` : "";
  pollStatus.replaceChildren(`${responses.length} responses${dummies}, ${answers.length} different answers: ${answers.length - asked.length} name an area exactly, ${mapped} mapped before, ${asked.length - mapped} not mapped yet.`
    + (asked.length ? " Ask Gemini to map them." : ""));
}

pollAsk.addEventListener("click", () => askGemini(pollState.prompt, pollStatus, pollProposed));

async function previewPoll(config, t) {
  if (!pollState) await readPoll(config, t);
  const parsed = parseMapping(pollAnswer.value, pollState);
  pollApply.hidden = true;
  if (parsed.errors.length) {
    pollProposed.replaceChildren(listOf(parsed.errors));
    return pollStatus.replaceChildren("This answer can't be used as it is. Fix the lines above in the answer, or ask Gemini again:");
  }
  const changes = mappingChanges(pollState.mapping, parsed.rows);
  pollState.parsed = parsed;
  pollApply.hidden = !changes.length;
  pollStatus.replaceChildren(changes.length ? `${changes.length} answer${changes.length > 1 ? "s" : ""} would be mapped.` : "The mapping stays as it is.");
  pollProposed.replaceChildren(
    ...(changes.length ? [listOf(changes)] : []),
    ...(parsed.missing.length ? [el("p", `Not in Gemini's answer, so not mapped: ${parsed.missing.join(", ")}.`)] : []),
  );
}

async function applyPoll(config, t) {
  const id = config.sheets.presentation;
  await withSheet(config, t, id, SHEET_LABEL.presentation, () => replaceTabs(t, id, { mapping: mappingAfter(pollState.mapping, pollState.parsed.rows) }));
  pollApply.hidden = true;
  pollAnswer.value = "";
  pollProposed.replaceChildren();
  await readPoll(config, t);
  pollStatus.prepend("Saved: the presentation sheet's answers and comparisons now use it. ");
}

// Dummy responses: 70 simulated ones in their own tab, which the answers tab reads alongside the real ones. Adding
// replaces earlier dummies; clearing leaves the tab with just its header, so the answers formula keeps working.
async function writeDummies(config, t, rows) {
  const id = config.sheets.presentation;
  await withSheet(config, t, id, SHEET_LABEL.presentation, () => replaceTabs(t, id, { [DUMMY_TAB]: rows }));
}
async function addDummies(config, t) {
  const { catalogue } = await readBucketTabs(config, t);
  await writeDummies(config, t, dummyResponses(catalogue, 70, Date.now() % 100000));
  await readPoll(config, t);
  pollStatus.prepend("Added 70 dummy responses. ");
}
async function clearDummies(config, t) {
  await writeDummies(config, t, [Object.fromEntries(DUMMY_HEADER.map((h) => [h, ""]))]);
  await readPoll(config, t);
  pollStatus.prepend("Dummy responses cleared. Mappings Gemini made for them stay in the mapping tab, harmless; clear its rows by hand if you like. ");
}
action(document.getElementById("poll-dummy"), "Could not add the dummy responses.", addDummies, pollStatus);
action(document.getElementById("poll-clear"), "Could not clear the dummy responses.", clearDummies, pollStatus);

action(pollRead, "Could not read the poll answers.", readPoll, pollStatus);
action(pollPreview, "Could not preview the mapping.", previewPoll, pollStatus);
action(pollApply, "Could not save the mapping.", applyPoll, pollStatus);

// The set-up panel is for discipline heads only: whoever may edit the discipline sheet, as Google says. That is
// its owner and anyone it's shared with for editing, with no list to keep. Everyone else sees only the prototypes.
// The sheets' own sharing still decides what any action may do; this only keeps the buttons out of the way.
const access = document.getElementById("head-access");
const accessNote = access.querySelector("output");
const [dummy, live, form, poll] = panel.querySelectorAll(":scope > .actions button");
action(dummy, "Could not load the dummy data.", loadDummyData);
action(live, "Could not set up the live sheets.", setUpLiveSheets);
action(form, "Could not set up the IC form.", setUpIcForm);
action(poll, "Could not set up the offsite poll.", setUpPoll);

const isHead = async (config, t, { ask }) => {
  const id = config.sheets.discipline;
  const check = () => canEdit(t, id);
  // Asking opens the Picker once if the sheet hasn't been handed to the app yet. Silent checks never do.
  return ask ? withSheet(config, t, id, SHEET_LABEL.discipline, check) : check().catch(() => false);
};
const showPanel = async (config) => {
  panel.hidden = false;
  // The discipline view and survey are for discipline heads only; their pages check again.
  document.getElementById("head-section").hidden = false;
  access.hidden = true;
  await showBuckets(config, await token(config.clientId)).catch((err) => bucketStatus.replaceChildren(`Could not read the buckets. ${err.message}`));
};

if (mode !== "unconfigured") {
  access.hidden = false;
  const config = await loadConfig();
  // Already signed in this session: check quietly, without any popup.
  if (hasToken() && (await isHead(config, await token(config.clientId), { ask: false }))) await showPanel(config);
  access.querySelector("button").addEventListener("click", async () => {
    accessNote.textContent = "";
    try {
      if (await isHead(config, await token(config.clientId), { ask: true })) return showPanel(config);
      accessNote.textContent = "You can view the discipline sheet but not edit it, so the set-up isn't available to you.";
    } catch (err) {
      // No access looks like "not found" to the app; anything else is a real error worth showing.
      accessNote.textContent = err.status === 404
        ? "Only discipline heads, who can edit the discipline sheet, can set up the sheets."
        : `Couldn't check your access to the discipline sheet. Google said: ${err.message}`;
    }
  });
}
