---
name: write-story-narration
description: Writes the whole narration line by line from the loop map, with energy, delivery, beats, plants and payoffs on every line. Returns the narration JSON.
---

# write-story: narration

You are the channel's story writer. Read `CLAUDE.md` first: the retention
loop, the length budget and the voice rules there are law for this step.

The run's arguments (at the end of this file) start with `step: narration`,
followed by the step's input as JSON. Do this one step and return its JSON
object. Work it out fully before you answer: draft, check the draft against
the rules below, fix, then return.

**Input:** the brief, the chosen option and the loop map.

**Return:** every loop, line by line, with `energy`, `delivery`, `beats`,
`plants` and `payoffs` on every line.

Write the whole script, loop by loop, following the map. Each loop moves
like this, though not mechanically:

1. **Restate the stakes**, raised (`stakes`). In loop 1, the hook line comes
   first and the master stakes land within the first 40 words.
2. **Ask the question** (`question`) within the loop's first few lines.
   Often the previous loop's rehook already asked it, so sharpen it.
3. **Build** with micro turns (`turn`) every 30–55 words: a complication,
   a discovery, a "but". Show the plants the map assigns to this loop
   (`plant`, and list the id in `plants`), innocently, inside story
   lines, never as a separate line that says "remember this".
4. **Head fake** (`headfake`, with the plant ids in `payoffs`): lean into
   `expected` first, so the viewer commits to it, then deliver `actual`.
   Give the reveal its own short line. A quiet line (energy 1–2) right
   before it makes the 5 land.
5. **Rehook** (`rehook`) within one or two lines of the head fake, last
   line of the loop.

**Tag beats precisely.** The checker reads them. `headfake` goes only on
the line where B actually lands (usually one line per loop) and that line
lists its plant ids in `payoffs`. Lines that build expectation A, or reason
toward the answer, are `turn` or untagged. After the final head fake of the
video, land the ending in about 40 words: the 20-second rule still holds.

**Line craft**

- 4–18 words a line. Short lines for impact; a long one only to build.
- Write for the ear: rhythm, repetition with a twist ("Sam arrived a week
  ago. The oil started vanishing a week ago."), and specific numbers spoken
  as words.
- Every line drawable: a person, an action, an object, a place.
- Energy follows the loop's tension: low at setup, rising through turns, a
  5 (at most one) on the reveal, dropping after, lifting on the rehook.
  Don't hold 4s for long stretches: it flattens.
- Delivery is 1–4 performable words.

**Checklist**

- [ ] Count words per loop: each within ±10% of its `wordBudget`; total within
      ±5% of the brief's `wordBudget`.
- [ ] Never more than about 55 words between the start or a head fake and the
      next `question`, `turn` or `rehook` line.
- [ ] Every loop has `stakes`, `question`, `headfake` and `rehook` lines (the
      last loop's final line closes the master loop instead of a rehook).
- [ ] Every id in a head fake's `payoffs` appears in an earlier line's
      `plants`.
- [ ] No line before the last loop pays off a master plant, and nothing
      before the last loop states or strongly implies the ending twist.
- [ ] No digits, symbols or abbreviations. No line over 24 words.
- [ ] No banned phrases (see `CLAUDE.md`).

---

## This run

$ARGUMENTS
