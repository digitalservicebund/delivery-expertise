# Discipline survey

A quarterly survey for the head of the discipline, completed after the [project survey](project-survey.md) closes and with its results to hand. It adds the strategic view only the discipline head has: demand no project has reported yet, demand that is going away, and the two roles the discipline staffs itself.

It has four parts. All are optional. The form ([`discipline-survey.html`](../public/discipline-survey.html), discipline heads only) starts from the previous quarter's plan, so a quarter without changes is submitted as it is. Each submission saves the whole plan for its quarter; submitting again replaces it. Tech lead targets equal to the default are not saved.

## 1. Strategic adjustments

The same grid as the project survey, for any expertise, including one no project uses yet.

| | Headcount to add or remove | Reason |
|---|---|---|
| **Operative** | −2 to +4 | |
| **Conceptual** | | |
| **Strategic** | | |
| **Comprehensive** | | |

Reasons are one of the following:
- **Business development:** opening up a new type of project.
- **Expected project:** won or likely work not yet staffed.
- **Building a capability:** growing expertise the discipline lacks.
- **Winding down:** demand the discipline expects to fall away.

How adjustments show in the tool:
- **Scope:** they belong to no team, so they only appear in the "All projects" view.
- **Demand:** they add to or subtract from what projects report.
- **Expertise no project reports:** it appears on the chart with a grey background, because no project answered for it. Its segments show whether ratings across the discipline can cover it.
- **Drill-down:** it lists each adjustment with its reason.

## 2. Tech lead targets

Every project team needs one tech lead. By default the tool expects a conceptual tech lead for teams of up to three people and a strategic one for teams of four and more. An engagement with several teams also needs a comprehensive engagement lead, booked to `<project> / Engagement` and covered by a tech lead who is also in its project leadership team. Here the discipline head changes any team where the need differs: co-tech leads, a different working method, or no tech lead at all. Each team gets the project survey's people-needed grid, without the coverage columns:

| | None | 1 | 2 | 3 |
|---|---|---|---|---|
| **Operative** | | | | |
| **Conceptual** | | | | |
| **Strategic** | | | | |
| **Comprehensive** | | | | |

Tech leadership is then charted on its own line, with the same logic as an expertise:
- **Demand:** the tech leads set here per team and working method, or the default.
- **Project half:** whether the staffing export shows enough tech leads on the team, at the level each working method needs (conceptual 4, strategic 5, comprehensive 6). Leads fill the most senior need first. Leads at the level make it well covered, a lead below it only covered but fragile, and too few leads undersupplied. A lead whose level the export leaves blank is trusted.
- **People half:** individual ratings in tech leadership, from self, peers and leads.

## 3. People leadership

The organisation is a matrix, so people leadership is discipline-wide, not per team. Each row is a group of engineers being led, by their level. For each, set how many of them one people lead looks after, and the working method that people lead needs.

| Engineers being led | One people lead looks after up to | That people lead works at least at |
|---|---|---|
| Level 3 | 7 | Conceptual |
| Level 4 | 6 | Conceptual |
| Level 5 | 5 | Strategic |
| Level 6 | 4 | Comprehensive |

How the tool uses these ratios:
- **Demand:** engineers at each level, from the staffing export plus the new engineers expected at that level, divided by the ratio and rounded up to a quarter person. New engineers start at the total of part 1 per working method (operative is level 3, and so on), but are set separately: part 1 counts per area, and one person can cover several areas, so summing it would count them twice.
- **Supply:** the engineers named as someone's people lead in the staffing export, by their level. Live, this needs a `People Lead` column (the lead's email) in the ds-staffing snapshot; without it, supply is empty and the line shows nothing covered.
- **Visibility:** it only appears in the "All projects" view.

## 4. Domains

The list of policy domains, and the domain of each project. Projects are mapped once and carried forward; only changes need entering.

| Project | Domain |
|---|---|
| Rechtsinformationsportal (NeuRIS) | Legislation |
| Digitale Rechtsantragsstelle (RAST) | Justice and courts |

The project survey uses this to prefill its domain expertise section, so leads never type a domain. Domain expertise is matched per domain: a welfare expert never covers a legal gap, and Borrow only suggests teams in the same domain.

## How answers become data

Each answer becomes one row in the **Discipline Plan** tab (`data/discipline-plan.csv`):

| Column | Strategic adjustment | Tech lead target | People leadership ratio | New engineers | Domain |
|---|---|---|---|---|---|
| quarter | Survey round | Survey round | Survey round | Survey round | Survey round |
| kind | adjust | tech-lead | people-lead | new-people | domain |
| subject | Expertise | Team | Report level | Level | Project |
| method | Working method | Working method needed | Lead's working method | | |
| value | Headcount, signed | Tech leads (0 with no method: none) | Reports per lead | Net new engineers, signed | Domain |
| reason | Reason | | | | |

Tech leadership and people leadership also need two columns in the staffing export: `role` (tech-lead or engineer) and `people_lead`, the person ID of each engineer's people lead.
