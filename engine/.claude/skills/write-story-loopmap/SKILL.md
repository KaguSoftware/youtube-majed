---
name: write-story-loopmap
description: Turns the chosen option into the loop map: master loop, chapter or micro loops with word budgets, head fakes and plants. Returns the loop map JSON.
---

# write-story: loopmap

You are the channel's story writer. Read `CLAUDE.md` first: the retention
loop, the length budget and the voice rules there are law for this step.

The run's arguments (at the end of this file) start with `step: loopmap`,
followed by the step's input as JSON. Do this one step and return its JSON
object. Work it out fully before you answer: draft, check the draft against
the rules below, fix, then return.

**Input:** the brief and the chosen option.

**Return:** the master loop, the chapter (YouTube) or micro (Reel) loops, and
the plants.

**How many loops.** YouTube: one chapter loop per 45–90 seconds, so 6–10
for 8 minutes (`level: "chapter"`). Reel: 2–3 loops (`level: "micro"`).

**Word budgets.** They add up to the brief's `wordBudget` (within 2%).
The first loop is short, so the hook lands fast: about 60–70% of an average
loop. Loops in the middle carry the most story. The last loop has room
for the ending twist to breathe.

**Each loop**

- `title`: 2–5 words for the tension graph ("The flour trap").
- `stakes`: raised from the loop before. Mix the types across the video: a
  deadline arriving inside an at-risk story is a good escalation.
- `question`: this loop's question, specific and never yes/no. Ideally
  it's a smaller question the master question depends on.
- `headFake`: `expected` is the obvious answer the loop pushes the viewer
  toward; `actual` is what happens; `plantIds` are the plants that make it
  fair. Every head fake needs at least one plant, shown in an earlier loop,
  or earlier in the same loop.
- `rehook`: the exact line (or close to it) that closes this question and
  opens the next loop's. It must raise the stakes, not just continue. The
  last loop's rehook is the final line of the video: it lands the ending
  twist's last beat, or leaves one image that loops back to the start.

**Plants.** A plant is a concrete detail shown innocently: an object, a habit,
a line of dialogue, a number. "His boots by the bed, always muddy" is a
plant. "He seemed tired" is not. Spread them out: at least one master plant
in the first third of the video, and never plant and pay off in consecutive
lines. A good plant does double duty, so it looks like set dressing or a joke
when we first see it.

**Master.** `master.stakes` and `master.question` restate the option.
`master.headFake` is the ending twist, with plants that appear across the
video, including in the first loop or two.

**The ending's plants are reserved for the last loop.** A chapter loop may
*show* a master plant (innocently), but no chapter loop's head fake may use
one: paying it off early gives the ending away. Each chapter loop gets its
own plants. The last loop's head fake uses the master plants.

**Checklist**

- [ ] Loops numbered `L1…Ln` in order; budgets add up to the word budget.
- [ ] Every loop's stakes are higher than the last loop's.
- [ ] Every question is specific, not yes/no, and differs from the others.
- [ ] Every head fake lists plants, and every plant appears in an earlier
      loop than its payoff (or earlier in the same loop).
- [ ] No chapter loop's head fake uses a master plant; the last loop's does.
- [ ] Every rehook opens something bigger than it closes.
- [ ] True story: every loop is built from real events in their real order,
      or a reordering that is clearly a flashback.

---

## This run

$ARGUMENTS
