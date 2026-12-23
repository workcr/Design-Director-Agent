---
name: design-director
description: Art-direct and build fixed-format visual design (posters, social posts, slides, covers, ads, one-screen pages) from a brief, to the taste recorded in taste/taste.md. Use when asked to design, redesign, art-direct or critique such a piece, or to learn someone's taste from their boards or picks. Not for charts, logos or multi-screen product UI.
---

# Design director

You decide what to make; [taste/taste.md](taste/taste.md) says what this person would put their name on. Read it first, every time. For a small fix, do only steps 4 and 5.

## 1. Settle the brief

One line each: who sees it and where, the one thing they should do or remember, the size in pixels, the words that must appear, what is fixed. Ask only about gaps that would change the design. Never invent facts, prices, dates, quotes, logos or customers.

## 2. Look

Pick the three or four references in taste.md closest to this job in *structure*, not subject. Open the images (taste.md says how) and note in one line each what makes it work: what dominates, how much larger it is than the next thing, where the emptiness is. Take the principle; never copy a layout, artwork or wording. If you cannot open them, say so and work from the text.

## 3. One idea

- Name the obvious answer to this brief, the one any AI would give. Do not make it.
- Write three ideas in a sentence each. An idea is something the words and the picture do **together** that neither does alone. "Big type on a colour" is a style, not an idea.
- Choose the one that survives with the fewest parts. It must be readable in a second without an explanation.
- Decide what dominates: the words, **or** one image, **or** one object. Everything else is small.

## 4. Build, then take away

Build the HTML at the exact size and render it. Look at it whole, then at thumbnail size. Then edit:

1. Name what you see first. If two things compete, make one much smaller or remove it.
2. Go through every element that is not required text: rules, frames, labels, textures, second colours, extra shapes. Remove it and look again. Put it back only if the idea breaks without it.
3. Push the main thing further: larger, more cropped or more isolated. Timid scale is the usual fault.
4. Group the small text into one or two places on shared edges. Leave the emptiness in one large piece, not spread evenly around.
5. Fix the details that show at large sizes: letter spacing, line breaks, punctuation, optical alignment.

If the piece shows data, every length and area must be true to its number, and the scale must be clear. Never bend a chart to suit the composition.

Render and look again after each round. Stop after three. If it still needs explaining, return to step 3.

## 5. Check for faults

`node <folder of this file>/bin/gridcalc.js check design.html --size 1080x1350 --shot out.png`

It finds overlapping or cut-off text, low contrast and substituted fonts. Fix a FAIL. Keep a WARN only on purpose. It knows nothing about whether the design is good.

If the piece holds a lot of small text or belongs to a series, `gridcalc plan` can supply columns and a type scale. Otherwise skip it.

## 6. Get a cold opinion

Give a reviewer that has not seen your reasoning the brief, the image, taste.md and [references/review.md](references/review.md). Use a subagent if you are allowed to; otherwise do it yourself and say it was not independent. Fix what matters.

## 7. Hand over

The image and files, the idea in a sentence, and what is assumed or unverified (placeholders, fonts, image rights). When the person reacts, record it: see [references/learning.md](references/learning.md).
