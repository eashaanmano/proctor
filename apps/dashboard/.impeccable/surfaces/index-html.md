---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["src/App.tsx"]
---

# Proctor dashboard

Scope: the whole dashboard app (apps/dashboard): Live, Approvals, Call detail, Sessions and replay, Policy, Ledger, Reports, Sign-in.
Mode: Operate.
Audience and job: a developer with the dashboard docked beside their editor, who watches agent tool calls and decides held calls in seconds; occasionally a security or compliance reviewer who verifies the ledger and exports evidence.
Constraints: WCAG 2.2 AA; approvals fully keyboard-operable; status never shown by colour alone; demo data is synthetic and labelled as such in docs.
Decision status: the decision page went unanswered while the build proceeded, so this is the assigned direction, built unattended. Re-roll or swap if the user picks another card.

## Direction contract

THESIS: Every decision is posted like a safety sign: one signal word, one colour, one plain instruction. It refuses the category default of a neutral dark console with KPI tiles and approvals hidden in a modal.

OWN-WORLD: Sign-white ground, sign-black rail and rules, square-ish enamel plates with 2 px ink borders. ANSI safety colours are spent only on decisions and the controls that make them: caution yellow for held, red for denied, green for allowed, blue for redacted, orange for withheld. Barlow for the UI, Barlow Condensed for signal words and numerals, JetBrains Mono for arguments and hashes.

STORY: The developer sees what their agents are doing, decides each held call in seconds (A/R keys), and trusts the record. The reviewer verifies the chain and exports evidence.

FIRST VIEWPORT: Black rail on the left: Live, Approvals with a yellow count, Sessions, Policy, Ledger, Reports, with upstream health and chain status at its foot. Main column: the "Live" title over a 2 px rule; "Needs you" with up to three CAUTION signs (yellow band, countdown, plain request, rule, Approve/Reject); a 24-hour stat strip with an hourly through/stopped histogram; the live calls table below.

FORM: Safety Signage (ANSI Z535 / ISO 7010 sign system), candidate 5 of 7 on the ordered list, seed: seed:acab95e3fc94ac52. Raises: colour only where something can be decided (warm consumer app); one fixed four-step risk ramp everywhere (star atlas); focus earns detail, so rows open in place (streaming wall); guide words naming the ledger span in view (lexicon). Signature interaction: a held call posts as a sign with a single clip-path reveal and is decided by keyboard. Motion grammar: that one reveal, plus a brief wash on new rows.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
