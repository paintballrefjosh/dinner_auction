# TODO

## Dashboard on the triple-wide screen (5190×1080)

Decide how the live dashboard should look on the event's triple-wide display (5190×1080 pixels, about 4.8:1), then build and check it.

What we know:
- The dashboard puts one panel per recipient side by side. Sizes scale with each panel's own width and height, using container units and `--orn` in `app/public/dashboard.html`.
- At 1080px tall, a 3-panel layout gives each panel about 1730×1080. That is wide and short, so the ornament, name and total will be sized by height and leave a lot of empty space on each side.
- The bottom Grand Total banner and the string of lights span the full width.

Questions to settle:
- Is it three separate 1920-ish screens with bezels, or one seamless surface? If bezels, panel edges should line up with them (5190 / 3 = 1730 px each) so nothing important sits on a seam.
- How many recipients will there be on the night? Three lines up with three screens. Four or more would cross the bezels.
- Should the panel content run sideways (ornament beside the name and total) to use the width, instead of stacking vertically?
- Where should the Grand Total sit? Possibly centered on the middle screen, or repeated.
- Do the big-gift speech bubbles and the `+$amount` pop-ups need bigger sizes at this resolution?
- Is the test bar hidden for the real event (test mode off in Admin)?

Done when the dashboard has been screenshotted at 5190×1080 (Playwright viewport) with real recipient names, and the user has approved how it looks.
