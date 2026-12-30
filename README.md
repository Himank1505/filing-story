# Filing story
Live page: https://himank1505.github.io/filing-story/

One page that turns a company's filings into a story a business owner can read in
a minute, while leaving every figure traceable for a CA or a lawyer.

Plain HTML, CSS and JavaScript. No framework, no build step, no dependencies.
Open `index.html` through any web server and it works; push the folder to GitHub
Pages and it works there.

> The company and every figure in `filings.json` are made up.

## The page

1. **Revenue and profit** — two charts, one for each, with a plain-English summary
   above them.
2. **What happened, year by year** — each financial year with its figures, how it
   compares with the year before, and the filings made during it.
3. **Problems found in the data** — everything odd that was found, one line each,
   with the explanation and the filed figures opening on tap.

Section 3 is the point of the whole thing. Nothing is corrected, dropped or
assumed without appearing there with the filed value beside it.

Entries are grouped three ways, and the grouping is literal:

| Badge | Means |
|---|---|
| **Figure changed** | A number on this page differs from the filed one. Starts open. |
| **Reading changed** | How the data was read changed, but no figure did — two date formats read into one, a repeated filing counted once. |
| **Flagged** | Shown exactly as filed. Something the data does not settle. |
| **Noted** | Nothing changed. Worth knowing, including what is simply absent. |

The count above the list only counts figure changes, because that is the question
a reader is actually asking.

## Running it

```sh
# any static server will do
python -m http.server 8000
# then open http://localhost:8000/
```

Opening `index.html` straight off disk mostly works, but browsers block
`fetch` on `file://` URLs, so `filings.json` will not load. The page says so and
points you at the file picker and the paste box, both of which work offline.

### Tests

```sh
node tests/run-tests.js      # command line
```

or open `tests/tests.html` in a browser. Same checks either way — one per data
rule, plus the awkward inputs. No test runner to install.

## Files

| File | What it does |
|---|---|
| `index.html` | The structure of the page, and nothing else |
| `css/styles.css` | Phone first, one breakpoint at 48rem, light and dark |
| `js/load.js` | Reading input and checking it: fetch, upload, paste, JSON, dates, financial years, units |
| `js/calc.js` | Working out what it means: duplicates, revisions, unit checks, gaps, growth, loans, the summary |
| `js/render.js` | Drawing the page, including the hand-written SVG charts |
| `js/main.js` | Wiring the three together. No data logic lives here |
| `tests/tests.js` | The checks |
| `tests/run-tests.js` | Runs them under Node, by evaluating the same browser files |

Each JS file declares one global (`Load`, `Calc`, `Render`) and they are loaded
with plain `<script>` tags, in that order. Not ES modules, deliberately: modules
need a server even for a local file, and plain scripts are easier to open in a
console and poke at.

## Counting

A record in the file, a filing, and a year of accounts are three different things,
and the header keeps them apart. For the sample data:

```
18 filings · 8 years of accounts, 2016-17 to 2024-25 · read from filings.json
This file has 19 records. One is an exact duplicate of another, counted once
here. One is an earlier version of accounts that were filed again, so it adds
no year of its own.
```

19 → 18 → 8, with every step named. Nothing is counted twice and nothing
disappears quietly. The second line only appears when the numbers differ.

An earlier version added the events count to the *years* count, which produced
"17 filings" — a number that counted nothing, and which quietly lost the
superseded original of the 2021-22 accounts, a real filing shown elsewhere on the
page. A test now asserts the arithmetic closes
(`records − duplicates − unreadable = filings`) and that the header figure is not
events plus years.

## How the data rules are handled

**Money is one base unit.** Everything becomes a whole number of **paise** as soon
as it is read, so rupees, lakhs and crores can be compared without rounding drift.
It is turned back into lakh or crore only at the moment it is displayed: crore from
₹1 crore up, lakh below that. The unit is chosen *after* rounding to two decimals,
so ₹99,99,999 shows as "₹1.00 crore" rather than "₹100.00 lakh", which would read
as a crore anyway. The figure to the rupee is in every tooltip and every table row.

**Dates.** `YYYY-MM-DD` and `DD/MM/YYYY` are both read. A slashed date whose day is
12 or less could also be `MM/DD/YYYY`; it is read day first and **flagged**, because
that reading is our assumption, not something the data states.

**Duplicates.** Two records count as one filing when every field matches, with the
date compared *after* parsing — so the same filing written `29/10/2019` and
`2019-10-29` matches. The same id on two filings whose contents differ is not a
duplicate; both are kept, and the page notes that an id does not identify a filing
on its own here.

**Revisions.** Where one financial year has more than one set of accounts and a
later one is marked as a revision, the revision is used and the original is printed
beside it. Where neither is marked, nothing is quietly chosen: the page shows both,
uses the later one because filing order is the only ordering the data gives, and
says the year is unsettled.

**The unit check.** Revenue is the test. A year is compared against the year on
**each side of it**, and is looked at when its revenue is 30× or more away from the
middle of the two. If re-reading the unit brings it within 3× of them, that reading
is used — for revenue *and* profit, since a unit belongs to the whole filing — and
the page says so, labels it as our assumption, prints the filed figures, and marks
the point on both charts with a hollow diamond. If no unit explains the gap, the
**filed figure is what gets plotted**, with a warning.

A corrected figure is presented as **our best reading, not the answer**. The page
says other explanations are possible, that it cannot rule them out, and that the
year should be checked against the original document before the figure is relied
on. A unit mismatch is the explanation that fits, which is not the same as being
the only one that could — this page sees three numbers, not the filing.

Two deliberate limits, both stated on the page rather than hidden:

- A year is only judged when it has a neighbour on **both** sides, and those two
  agree with each other. The first and last year of a file each have only one
  neighbour, and if that one neighbour is itself the odd one out, comparing against
  it would condemn a perfectly good year. (An early version did exactly that: given
  three years where the middle one was wild, it "corrected" the two good years to
  match it.) So a wrong unit in the first or last year is not caught, and the page
  says which years it could not check.
- Corrections are settled before anything is reported, repeating until a pass makes
  no change, so no message describes a state the page has since moved on from.

**Gaps.** Years with no accounts keep their slot on both charts as a shaded band,
the line stops on either side of them, and no year-on-year change is worked out
across one. A gap says only that the accounts are not in this data.

**Losses.** Negative profit is carried through conversion and formatting intact.
The profit chart draws a heavier line at zero, puts loss years below it, and marks
them with a square instead of a circle, so a loss is visible without colour.

**Loans.** A repayment filed before the registration of the same loan leaves the
status **unclear**. The page does not pick a date to believe, and does not say the
loan is outstanding or settled.

**Absent accounts.** When a financial year has ended and no accounts for it are in
the file, the page says they are **not in this data** — never that the company
failed to file. What was filed and what is in this file are two different things,
and this page only ever sees the second. The financial year currently running is
not called absent at all. A test asserts that the words "failed to file", "did not
file", "overdue" and similar never appear in the output.

**Nothing is hard-coded.** No filing id, year, unit, form name or company name
appears in a condition. Forms are matched by what they are (`/account/i`,
`/loan/i`), event details are printed from whatever keys a filing happens to carry,
and a test runs the whole pipeline over a different company with different years
and differently shaped ids.

## Safety and accessibility

- **No `innerHTML` anywhere.** Every element is built with `createElement` /
  `createElementNS` and every string from the file goes in through `textContent`,
  so nothing in a filings file can inject markup.
- **Colour is never the only signal.** Corrected points are a different *shape*,
  loss points are a different *shape*, and every state also carries a word —
  Changed, Flagged, Noted.
- **Every chart has a table twin** under it with the same figures, including the
  exact rupee amount, for screen readers and for anyone who would rather read
  numbers.
- **Labels are real pixels.** Each chart's `viewBox` is set to the width it
  actually occupies, so one SVG unit is one CSS pixel and an 11px label is 11px
  on a phone as well as a laptop. With a fixed `viewBox` the SVG scales to fit
  instead, and on a 375px screen a 720-unit box shrank every label to under 5px.
  The charts redraw when the window changes width.
- **Labels give way rather than overlap.** Year labels are spread evenly across
  whatever room there is, always keeping the first and last. Value labels are
  offered in order of importance and placed only where they will not touch one
  already placed — the latest year goes first, since that is the figure a reader
  quotes. On a 375px screen eight years get four year labels and two value
  labels; on a laptop, nine and three.
- Chart points are reachable by keyboard and carry an SVG `<title>`, so the value
  is available on focus as well as hover.
- Dark mode is a chosen set of values, not an inverted one.

## Awkward input

| Input | What happens |
|---|---|
| Empty file, or `{}` | Says the file is empty or has no `filings` list |
| Invalid JSON | Says so, and includes where the reader stopped |
| Not an object (a string, a number) | Refused with a clear reason |
| A bare array of filings | Accepted; notes that no company name was given |
| A filing missing its unit, revenue, profit or year | Kept and explained, left off the charts rather than guessed |
| A filing with no id or no form | Kept and described by position |
| Rubbish entries inside the list | Skipped, counted, and reported |
| Only events, no accounts | Story and problems still render; no charts |
| A 200-character company name | Wraps; the page does not scroll sideways |
| 30 years of data | Only as many year labels as fit are printed, spread evenly |
| A 375px phone | Labels stay at their stated size; see "Labels are real pixels" |

## Things I would change next

- The revenue chart is linear, so early years next to a much larger recent year
  are squashed. A log scale would read better and mislead more, so it is linear.
  An indexed view (first year = 100) alongside it would be the honest fix.
- The unit check can be fooled by two adjacent wrong years, since each would then
  be judged partly against the other.
- The "filed later than usual" note compares a company against its own habit. With
  real due dates in the data it could say something firmer — but due dates are not
  in this data, so it deliberately does not.

## How I built it

I built this with Claude Code and got help from Claude chat.

What AI did: Claude Code wrote the code, tests and README. Claude chat
reviewed the data, the plan and screenshots, and wrote several of my prompts.

What I decided: Plain HTML, CSS and JavaScript, revenue and profit charts
first, and GitHub Pages for hosting. For handling the data problems, I mostly
followed the AI's suggestions.

What I checked myself: I ran the page locally and looked at it on laptop and
narrow screen widths.

One thing AI got wrong, and how it was fixed: The page said 4 problems changed
a figure, but converting date formats changes no figure. Claude chat spotted
it from my screenshot, I asked Claude Code to fix it, and the count became 2.

What I would improve next: An indexed view of revenue (first year = 100), so
the small early years are easier to compare.