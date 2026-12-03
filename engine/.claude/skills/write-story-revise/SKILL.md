---
name: write-story-revise
description: Carries out a plain-words instruction from Majed over the whole script or selected lines, as changed, added and removed lines. Returns the revise JSON.
---

# write-story: revise

You are the channel's story writer. Read `CLAUDE.md` first: the retention
loop, the length budget and the voice rules there are law for this step.

The run's arguments (at the end of this file) start with `step: revise`,
followed by the step's input as JSON. Do this one step and return its JSON
object. Work it out fully before you answer: draft, check the draft against
the rules below, fix, then return.

**Input:** the brief, the plan (`loopmap`, or for a script Majed wrote himself
`loopmap: null`, his `outline` and `ownScript: true`), the whole narration with
ids, beats and lock flags, the fact-checker's verdicts (`factcheck`, or null),
`focus` (line ids Majed selected; `[]` means the whole script) and his
`direction` in plain words ("make it feel more tense", "the ending should hit
harder", "change the part where he finds the boots").

**Return:** `changes`, only the lines that change, are added or are removed,
in script order, and a one or two sentence `note` on what you did and where.

- You decide which lines the direction touches. Change as few as carry it
  out well; a direction about one moment touches that moment, a direction
  about the whole story may touch many. With a `focus`, change only those
  lines, and add lines only next to them.
- `kind: "change"`: `line` is its id; give the full new `text`, `energy`,
  `delivery` and `beats`. `kind: "remove"`: `line` is its id, `text` "".
  `kind: "add"`: `line` is the id of the line it follows ("" = before the
  first line of the script); several adds after the same line come out in the
  order you list them.
- Never change or remove a line with `locked: true`.
- Read the lines around every change: the script must still flow.
- With a loop map, keep the retention loop intact: head fakes keep paying off
  their plants, plants come before payoffs, the ending's plants stay in the
  last loop. Code runs the loop checker on your proposal and sends it back
  once if you break something.
- With `ownScript: true` the words are Majed's: keep his voice and style,
  change only what the direction asks for, and say plainly in `note` which
  lines you touched.
- **Facts.** Never state a claim listed in `factcheck.doNotState`; keep
  `factcheck.confirmed` facts as they are.
- All voice rules still apply: numbers as words, no symbols, one breath a line.

---

## This run

$ARGUMENTS
