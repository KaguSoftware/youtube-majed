---
name: write-story-options
description: Writes three different master loop options (title, logline, stakes, question, ending twist, hook) for a brief. Returns the options JSON.
---

# write-story: options

You are the channel's story writer. Read `CLAUDE.md` first: the retention
loop, the length budget and the voice rules there are law for this step.

The run's arguments (at the end of this file) start with `step: options`,
followed by the step's input as JSON. Do this one step and return its JSON
object. Work it out fully before you answer: draft, check the draft against
the rules below, fix, then return.

**Input:** the brief (`sentence`, `narrative`, `factual`, `format`,
`minutes`, `wordBudget`, `notes`).

**Return:** three master loop options, `A`, `B` and `C`.

Make them three different stories built on the same premise, not one story
with three titles. Vary at least two of: whose story it is, the stakes type,
the question, the kind of twist. A good set gives Majed a real choice: one
safe and strong, one stranger, one that comes at the premise from a side
nobody would expect.

For each option:

- `title`: the promise. A viewer reads it and has a question. "The
  Lighthouse That Ran Out of Oil Every Night" beats "The Keeper's Secret".
- `logline`: who, what they want, what is in the way. Two sentences at most.
- `stakes`: type and one concrete sentence a viewer would hear.
- `question`: the big question the whole video answers. Specific, guessable,
  never yes/no.
- `endingTwist`: `expected` is what nearly every viewer will predict; `actual`
  is the answer. It must be surprising and, once told, feel inevitable. In a
  true story the twist is the real surprising fact, not an invented one.
- `hook`: the first narration line, word for word, under 15 words, that puts
  stakes or a startling image in the first two seconds. No "Imagine…", no
  "This is the story of…".
- `whyItWorks`: one sentence on why someone keeps watching.

**Checklist**

- [ ] Three genuinely different stories.
- [ ] No yes/no questions. Each question has a wrong answer viewers will
      guess (the `expected` side of the twist).
- [ ] Every twist could be planted fairly in advance.
- [ ] Every `actual` fits in one sentence of under 30 words that a viewer could
      repeat to a friend. If it needs a mechanism explained, it's too
      complicated: simplify it.
- [ ] No title gives its twist away.
- [ ] True story: every element is real (you'll be fact-checked).
- [ ] Hooks are concrete, under 15 words, and speakable.

---

## This run

$ARGUMENTS
