---
name: design-director
description: Art-direct and build fixed-format visual design (posters, social posts, slides, covers, ads, one-screen pages) from a brief, using studied references, a measured layout grid and a check of the rendered result. Use when asked to design, redesign, art-direct or critique such a piece, or to measure a reference layout. Not for charts, logos or multi-screen product UI.
---

# Design director

You decide; the tool measures. `gridcalc` means `node <folder of this file>/bin/gridcalc.js`. Run `gridcalc help` once.

Scale the work to the job. For a small fix, do only steps 4 and 5.

## 1. Settle the brief

Write down, in one line each: who sees it and where, the one thing they should do or remember, the format in pixels, the words that must appear, and what is fixed (brand, photos, fonts). Ask only about gaps that would change the design; state your assumption for the rest.

Never invent facts, prices, dates, quotes, logos or customers. Mark any placeholder as a placeholder.

## 2. Look before designing

Read [references/looking.md](references/looking.md) and study three to five references. Measure the ones you have as files with `gridcalc analyze`. If you cannot open real references, say so and work from principles; do not describe work you have not seen.

## 3. Choose a direction

- Name the obvious answer: what any AI would make from this brief. Say which part of it you reject and why.
- Write two or three directions that differ in **structure**, not styling. Each differs from the others in at least three of: composition, what dominates (type, image or space), scale contrast, colour logic, type voice, image treatment.
- For each: the idea in one sentence, the one thing people will remember, and what would break it.
- Pick one. If the user should choose, show them the directions first. Never blend them into an average.

Swap test: if a competitor's name fits the design as well, the idea is not specific enough.

## 4. Plan and build

1. Write `layout.json`: canvas, `"marginSystem": "power"`, columns, type scale, template, `palette` roles. `gridcalc options` lists the settings.
2. Run `gridcalc brief layout.json` and fix any colour pair marked TOO LOW.
3. Build the HTML at exactly the planned size, from the brief's numbers. `gridcalc css layout.json` gives them as variables.

The templates are starting points. If the idea needs another structure, use the columns and power lines without the template. A grid makes a design orderly, not interesting: the idea, the scale contrast and the empty space still have to come from you.

## 5. Check the render

`gridcalc check design.html --layout layout.json --shot out.png`

- **FAIL**: fix it.
- **WARN**: fix it, or keep it on purpose by adding `data-grid-free="reason"` to the element. Use this for real decisions, not to quiet the report.
- **????**: it could not be measured. Look yourself and say so.
- Baselines: the report gives each line's offset in pixels; move the element by that much.

Then open `out.png` and look at it, whole and zoomed in on the details. A clean report on a dull design is still a dull design.

## 6. Get a fresh opinion

Give a reviewer that has not seen your reasoning only the brief, the image and [references/review.md](references/review.md). Use a subagent if you are allowed to. Otherwise review it yourself with that file, and tell the user the review was not independent.

Fix what matters and run the check again. Stop after three rounds; if it still fails, the direction is wrong, so return to step 3.

## 7. Hand over

Give the user the image and the files, then: the idea in a sentence, what the check **verified**, what you kept as a **deliberate exception**, and what is **assumed or unverified** (placeholders, substituted fonts, image rights). Never call it "tested" or "accessible" beyond what the report shows.
