# Google setup

The prototypes store everything in Google Sheets and a Google Form. There is no backend: pages sign people in with their own Google account in the browser and call the Sheets API as that person. What each person can see is decided only by how the files are shared.

| File | Written by | Shared with | Holds |
|---|---|---|---|
| Projects sheet | Project survey, in the browser | Project and tech leads, discipline head: edit | Raw demand rows |
| Discipline sheet | Discipline survey, in the browser | Discipline head(s): edit | The discipline plan |
| IC form | ICs, through Google Forms | Anyone at DigitalService can respond | Self-assessments and peer ratings |
| IC responses sheet | The IC form | Discipline head only | Raw ratings, with emails |
| Aggregate sheet | Formulas only | Everyone at DigitalService: view | Only what the visualisations need |
| Poll form and presentation sheet | Engineers at the offsite; formulas and the portal's poll mapping | Form: anyone at DigitalService can respond. Sheet: discipline head only | Free-text poll answers, and the talk's findings and comparisons ([offsite-talk.md](offsite-talk.md)) |
| Prototype sheet | The data generator, uploaded once per refresh | Same people as the Pages site: view | Dummy data, in the same tabs and columns as the live sources |

## Prototype and live mode

Every page reads through one loader, `src/source.js`, and shows a bar at the top saying which data it shows, with a switch and a Google sign-in button when needed.

- **Prototype** (the default) reads the prototype sheet. It has one tab per generated CSV, named like the file without `.csv`: `staffing`, `discipline-plan`, `project-demand`, `historical-activity`, `expertise-assessments`. Fill or refresh it with **Load dummy data** on the portal, which generates the dummy data in the browser from the discipline sheet's `staffing` snapshot and writes it with your own access. Survey pages write nothing. Share it with everyone in the organisation (viewer); each person hands it to the app once in the Picker on their first prototype page. The self-assessment goes straight to the charts in prototype mode without opening the form.
- **Live** reads `demand`, `plan` and `supply` from the aggregate sheet. The survey adds the projects sheet's `teams` list. The discipline view adds the discipline sheet's `staffing` snapshot, which only discipline heads can open (`src/live.js` turns both into the dummy data's shapes):
  - **Staffing:** active engineers only, each once, in the team with their largest assignment, with names and emails dropped. One quarter only, with no people leads.
  - **Supply:** the anonymous counts become ratings that belong to no team. They count for the whole discipline, but a project or team filter leaves them out, so filtered views rest on what the leads reported.
  - **Not available:** booked time, so there are no suggestions from it. The individual view, because nobody's own ratings are known.
- **Not set up**: without a `config.js`, as in a fresh clone, pages say so and show nothing.

`?mode=live` or `?mode=prototype` switches, and the choice holds for the browser tab's session. The access token is also kept for the tab's session only, so moving between pages doesn't ask again. It expires within the hour.

The dummy data is generated from the ds-staffing snapshot in the discipline sheet. Names and emails stay there, but project and team names are real. The prototype sheet is shared within the organisation, so anyone in it can read those names.

The IDs live in `public/config.js`, which is git-ignored. On deploy it is written from the `SHEETS_CONFIG` repository secret by `scripts/write-config.js`. The secret holds the JSON shape in `public/config.example.js`. Its master copy, and the OAuth credentials JSON with its client secret, are in 1Password. The client secret is never used and never goes into the config.

```sh
gh secret set SHEETS_CONFIG < sheets-config.json   # the JSON from 1Password
```

## OAuth client

In Google Cloud: an OAuth client of type **Web application**, consent screen **Internal**. Authorised JavaScript origins: the GitHub Pages origin and `http://localhost:8000`. No redirect URIs. Enable the **Google Sheets API**, **Google Drive API** and **Google Picker API** in the same project.

Two scopes: `userinfo.email`, so the survey knows who is answering, and `drive.file`, so the app can reach only files a person has handed to it. The first time a page needs a sheet, Google answers 404, and the page opens Google Picker showing just that sheet. One **Select** hands it over for good, on every device, until the person removes the app's access in their Google account. Nobody grants access to all their spreadsheets.

The Picker needs an API key (`pickerKey` in the config). It identifies the project and grants no access. Restrict it to **Websites** `http://localhost:8000/*` and `https://digitalservicebund.github.io/delivery-expertise/*`, and to the **Google Picker API** only. The Picker's app ID is the project number, taken from the start of the client ID.

## Setting up the sheets

The portal's set-up panel (**Load dummy data**, **Set up live sheets**, **Set up IC form**) is shown only to discipline heads: whoever Google says may edit the discipline sheet, which is its owner and anyone it's shared with for editing. There is no list to maintain. A discipline head clicks **Sign in to set up the sheets** once. The first time, the Picker asks for the discipline sheet, and after that the check runs quietly on every visit. Hiding the panel is a convenience: what each action may do is still decided by the sheets' own sharing.

The portal's **Set up live sheets** button does the next three sections' tab work for you: it creates the `demand` and `plan` tabs with their header rows, and the aggregate sheet's `demand` and `plan` tabs with their imports. It is safe to run again. It only adds a header to an empty row 1, or the missing columns to a header that holds the start of it (as when a column was added later), and leaves a different existing header alone, saying so. Google allows no one to approve an `IMPORTRANGE` through the API, so afterwards open the aggregate sheet and click **Allow access** once per source sheet. It also writes the aggregate `supply` tab, once the IC form is linked to the IC responses sheet. Until then it skips `supply` and says so.

## Projects sheet

One tab, `demand`, with this header row. When a team submits again for a quarter, the survey writes the new rows, then deletes its earlier rows for that quarter. Pages also read only each team's latest submission per quarter, by `submitted_at`, as a safety net for older duplicates.

```
quarter | team | expertise | domain | method | people | coverage | support | specifics | comment | submitted_by | submitted_at | notes | areas | project_types | critical
```

Everyone with access can read and change every team's rows. That is accepted. Version history shows who changed what.

A second tab, `teams`, says who answers for which team: `project | team | email | role`. Nobody edits it. It is one import formula, written by **Set up live sheets**, that pulls from the discipline sheet's `staffing` tab (below) every active person who has a role in a team. Only these four columns leave the discipline sheet. Names, levels and FTE stay behind. A person with several roles in a team has them in one field, separated by `;`. Its emails go nowhere else: not to the aggregate sheet, and not to the prototype sheet.

In live mode the survey finds out who is signed in and shows only the teams they have a role in. If that is one team, it is filled in for them. If it is none, they can't submit and are told to ask the discipline head. This is a convenience, not a lock: anyone with edit access to the sheet can still write any row by hand. Prototype mode has no teams list and offers every team in the dummy data.

On submit, the survey replaces the team's rows for the quarter in `demand`, with the person's email in `submitted_by` and the time in `submitted_at`. Pages read only each team's latest submission per quarter. The `teams` tab never reaches the aggregate sheet, because it holds emails.

## Discipline sheet

### `staffing`: the ds-staffing snapshot

**Set up live sheets** creates a `staffing` tab with the header row of the ds-staffing snapshot export (`Email;First Name;…;Roles in Team;% Assignment in Team;Status`). To refresh it:

1. In ds-staffing, export the staffing snapshot as CSV. Active status is enough.
2. In the discipline sheet, select the `staffing` tab, then **File → Import → Upload** the CSV.
3. Choose **Replace current sheet** and separator **Semicolon**, and untick converting text to numbers, dates and formulas.

The export's own header replaces the tab's header, and the projects sheet's teams list updates on its own within minutes. The tab holds names, emails and levels, so the discipline sheet stays shared with discipline heads only.

### `plan`

One tab, `plan`, in the shape of `data/discipline-plan.csv` plus who submitted it:

```
quarter | kind | subject | method | value | reason | submitted_by | submitted_at
```

An `areas` tab holds the area list: `area | bucket | support | grouped_at | same_as | family | description`, one row per area. It is the one place that says which bucket an area is in, and the source for the survey's word cloud and the support it offers (`cop`, `platform` or `legal`). It is filled in and edited here; there is no list in the code. Move an area by editing its `bucket`. **`same_as`** says a row is only another name for an area on the list (`front-end` → `Frontend development`, `BundID` → `BundID integration`): it drops out of the word cloud and the grouping, searching for it finds the area it stands for, and answers naming it, past and future, count for that area. **`family`** names a few closely related areas, finer than a bucket (React, TypeScript → `Web frontend`): an area without a bucket goes where most of its family is, a write-in whose words match a family is offered that family's bucket first, and regrouping keeps families together. **Apply** in the portal's **Top areas** panel rewrites the `bucket` and `grouped_at` columns and adds areas teams added that the grouping placed; any other column is kept. **Set up live sheets** adds its header and warns when it is empty, its buckets aren't exactly ten, an area is in none, or a bucket is missing from the `buckets` tab. **Load dummy data** copies it into the prototype sheet.

A `buckets` tab lists the top areas, one row per bucket, with one example of the work per working method: `bucket | operative | conceptual | strategic | comprehensive | description`. The IC form asks about these buckets in this order, the supply counts per bucket, and the project survey shows the examples above each bucket's grid; a bucket without all four gets generic ones. The portal's **Descriptions** panel keeps these level descriptions up to date, with the bucket's description. Rename a bucket here and in the `areas` tab's `bucket` column together; a renamed bucket gets a new response column in the IC form. **Set up live sheets** lists buckets that lack examples.

A `project-types` tab maps project types to the areas they usually need: `project_type | areas | english_translation | description`, one row per type, the areas separated by semicolons or commas and named as on the `areas` tab (case doesn't matter). An area can be under several types. Types are named in German, as the portfolio names them. The optional English translation is shown under the type in small grey text; the optional description, saying what the type means, is its tooltip. The project survey offers the types in this order, lets a lead choose up to five, and preselects their areas in the word cloud. **Set up live sheets** adds its header, fills an empty tab with the twelve project types (areas blank), and warns about types without areas and areas the `areas` tab lacks. **Load dummy data** copies it into the prototype sheet.

The portal's **Top areas** panel prompts discipline heads when areas are in no bucket or the grouping is over a quarter old, copies a prompt for Gemini (which they run in their own Gemini tab) that lists each area teams answered for (the areas they picked, not just the buckets they were saved under) with its share of last quarter's demand and how many teams flagged it critical, asks for buckets of comparable demand, so busy fields split and quiet ones merge, keeps critical areas in clearly named buckets of related areas, and marks current buckets teams answered critical coverage for (critically understaffed), so Gemini is a little more cautious about renaming, splitting or merging them without ruling it out, reads the pasted answer back (an unusable one, such as the wrong number of buckets, gets a follow-up to paste into the same Gemini chat), previews it against the current buckets and writes the `areas`, `buckets` and `bucket-history` tabs on **Apply**. The prompt also lists the families, asking to keep each in one bucket, and likely duplicate names (same words once case, hyphens and words like "development" or "integration" are ignored). Gemini answers with `same | other name | area` lines for names that are the same area and `family | area | family` lines for every area. The preview lists each other name, each family change, and any family the new grouping splits across buckets, so you can paste a corrected answer before applying. The app never calls Gemini itself.

The same prompt lists the project types with their share of last quarter's demand and current areas, and asks Gemini for a `type | project type | area; area` line per type: the areas the survey should pre-fill for it. The preview lists the areas each type gains and drops, and **Apply** writes them to the `project-types` tab, keeping its other columns. A type Gemini leaves out keeps its areas. Regrouping writes no descriptions: each bucket keeps the row (level descriptions and description) of the current bucket it came from, even when renamed, and a new bucket starts blank, so run the **Descriptions** panel after regrouping.

The **Descriptions** panel keeps the `description` column of the `buckets`, `areas` and `project-types` tabs up to date, along with each bucket's four level descriptions (the `operative`, `conceptual`, `strategic` and `comprehensive` columns), the same copy-and-paste way. Its prompt lists every bucket (with its areas and level descriptions), area (with its bucket and family) and project type (with its translation and areas), each with its current text, and asks for one plain English sentence each plus four short level descriptions per bucket, starting with a verb: kept word for word where they still fit, rewritten where they don't, written where there are none. Gemini answers with `bucket | name | description | operative | conceptual | strategic | comprehensive`, `area | name | description` and `type | name | description` lines; a bucket line without all five texts is an error. The preview lists each text that would change; an item Gemini leaves out stays as it is.

A `bucket-history` tab records where every former bucket went: `bucket | now | changed_at`. **Apply** adds a row for each renamed bucket (to its new name) and each merged one (to the bucket that took most of its areas), and moves earlier rows along. A name that becomes a bucket again is dropped. Answers given under a former bucket, in the IC form or saved in an engineer's browser, count towards the bucket it went to. Project survey answers mostly need none of this: they name their areas, and whenever they are read each row goes to the bucket now holding most of its areas (a tie stays with the bucket it was saved under). Only rows naming no area that is in a bucket fall back to their stored bucket, through this history.

It also works backwards. **Set up live sheets** reads the IC responses' column headers (`Expertise [X]`), which name every bucket the form has ever asked about. A former bucket the history doesn't know yet is placed by its areas: an area name goes to the bucket that area is in now. The rows it adds are listed in the set-up output and can be corrected in the tab. Names it can't place are listed too, to add by hand.

## IC form

The portal's **Set up IC form** button sets the questions through the Google Forms API (`src/icform.js`), and can be run again whenever the top areas change. It needs the form's edit ID in the config (`icFormId`, from the editor URL `docs.google.com/forms/d/<id>/edit`) and the **Google Forms API** enabled. It deletes questions it doesn't know, such as the placeholder `Expertise 1`, and keeps the IDs of questions it does, so their answers stay in the same response columns. A new area becomes a new column. A removed one keeps its old column, which is simply no longer counted.

Questions:

1. **Whose expertise are you rating?** `Myself` or `A colleague`. Required. `Myself` skips straight to the ratings.
2. **Your colleague's email**, in a section only `A colleague` goes through. The API can't add email validation, so add it by hand if you want it.
3. **Expertise**: a grid, one row per area, required. The rows are the buckets from the discipline sheet's `buckets` tab, then any other bucket the `areas` tab names. Columns: `Not my area`, `Learning`, `Operative`, `Conceptual`, `Strategic`, `Comprehensive`.
4. **Domain expertise**: a second grid, one optional row per policy domain from the discipline sheet's `plan` tab (its `domain` rows), when there are any. Same columns.
5. **Anything to add?** Optional.

The button also turns on verified email collection where the API allows it. These settings only work by hand, in the form's settings:

- **Responses → Restrict to users in DigitalService.**
- **Allow response editing: on.** This is the only way an IC can see their own answers again.
- **Limit to 1 response: off.** One response per self-assessment, and one per peer rating.
- **Link responses to the IC responses sheet**, and share that sheet with nobody but the discipline head.

## Aggregate sheet

Every tab is a single formula. Raw IC rows never land in a cell: they stay inside the formula, and only counts come out. Anyone who can view the sheet can read the formulas, which name the source sheet IDs. That is harmless, because an ID gives no access.

The first time each `IMPORTRANGE` source is used, the sheet's owner must click **Allow access** once. The owner needs access to every source, so the discipline head should own it.

**`demand` and `plan`** copy the projects and discipline sheets row by row, without `submitted_by`, `comment` and `notes`. The aggregate sheet is readable by everyone at DigitalService, a wider audience than the survey sheets, so emails and free text that may name people stay out.

```
=QUERY(IMPORTRANGE("<projects sheet id>", "demand!A:M"), "select Col1, Col2, Col3, Col4, Col5, Col6, Col7, Col8, Col9, Col12 where Col1 is not null", 1)
=QUERY(IMPORTRANGE("<discipline sheet id>", "plan!A:H"), "select Col1, Col2, Col3, Col4, Col5, Col6, Col8 where Col1 is not null", 1)
```

**`supply`** counts self-assessments per area and working method: one row per area, one column per level from `Learning` to `Comprehensive`. Counts below 3 are left blank, so nobody can be singled out. The formula is generated by `supplyFormula` in `src/icform.js` and written by **Set up live sheets**, which finds the responses tab by name (`Form responses…` or `Formularantworten…`). It finds columns by their header (`Expertise [Frontend]`, …), not their position, so the form can change. Each person's latest self-assessment counts, once. It assumes the email column is headed `Email address`, as for a form owned by an English-language account.

Rows for policy domains come after the buckets, labelled `Domain expertise: <domain>`, counted from the domain grid. Every column whose header matches is counted, duplicates included: Google adds a second column of the same name when a question is recreated, so a person's highest level across them counts.

IC answers are stored per bucket name, so after a regrouping older answers sit in former buckets' columns. `supply` counts them with the bucket each went to, from the `bucket-history` tab: per person, the highest level across the bucket's own column and its former buckets' columns.

**`areas`** copies the discipline sheet's `areas` tab, so the project survey, the IC pages and the discipline view know which bucket each area is in. In live mode the discipline view maps demand and planned adjustments to these buckets, so they meet supply, which is counted per bucket. Domain expertise stays as it is. Demand for write-ins in no bucket yet is counted together under one "Other (not yet grouped)" bucket, which has no supply and goes away once a regrouping places them.

**`project-types`** copies the discipline sheet's `project-types` tab, for the project survey.

**`buckets`** copies the discipline sheet's `buckets` tab: the buckets and their examples, for the IC pages and the project survey.

**`bucket-history`** copies the discipline sheet's `bucket-history` tab, so pages read by engineers can follow former buckets too.

**`form`** is written by **Set up IC form**, not imported: the form's public link and the entry ID of "Whose expertise" and each grid row (`role | name | entry`). The self-assessment page (`self-assessment.html`) reads it to open the form with the person's answers filled in, since engineers can't read the form itself. An entry ID is taken to be the Forms API's hexadecimal `questionId` in decimal (`src/prefill.js`). To check, compare one with the form editor's **Get pre-filled link**. Re-run **Set up IC form** whenever the buckets change.

Peer validation is not aggregated yet. The plan is to count, per area and working method, the people whose self-assessment is matched or exceeded by at least one peer rating, with the same suppression below 3.

## Not secured

- The survey sheets: any participant can edit any row. Accepted.
- Aggregates over small groups: suppression below 3 applies per area and method, not to combinations of filters. Don't add tabs that break counts down further, by team for example, without the same rule.
- The IC entry gate is a flag in the browser. It shows intent, not proof.
