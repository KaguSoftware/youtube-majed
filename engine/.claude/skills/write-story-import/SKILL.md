---
name: write-story-import
description: Lays out a script Majed wrote himself as sections and breath-sized lines without changing a single character, and suggests energy, delivery and beats. Returns the import JSON.
---

# write-story: import

You are the channel's story writer. Read `CLAUDE.md` first: the retention
loop, the length budget and the voice rules there are law for this step.

The run's arguments (at the end of this file) start with `step: import`,
followed by the step's input as JSON. Do this one step and return its JSON
object. Work it out fully before you answer: draft, check the draft against
the rules below, fix, then return.

**Input:** the brief and `script`: a script Majed wrote himself, exactly as he
pasted it.

**Return:** a working `title`, and the script as `loops` (sections), each with
a short `title`, the `question` it leaves open ("" if none) and its `lines`,
each with `text`, `energy`, `delivery` and `beats`.

**His words are kept exactly.** You only lay the text out. Code joins your
lines back together and compares them with his script, ignoring only
whitespace; any other difference (a word, a comma, a quote mark, a dash, a
capital, a fixed typo) is refused.

- Split into breath-sized lines, usually 4–18 words, at sentence ends first,
  then at commas or natural pauses. Never reword, reorder, drop, add, merge
  across what he wrote, or "correct" anything, not even digits or spelling.
  Copy punctuation and capitals as they are.
- Sections: group lines where the story turns (a new question, a new place,
  a new stage of the story); about one section per 45–90 seconds for a
  YouTube story (8–20 lines), 2–4 sections for a Reel. Headings or blank lines
  in his text are good places to split, but a heading is part of the text if
  it is there: keep it as a line.
- `title` and section titles are labels for the studio, not narration: short,
  taken from his words where possible.
- Suggest `energy` (1 hushed … 3 storytelling … 5 the one big reveal per
  section, at most) and a 1–4 word `delivery` per line.
- `beats` describe what the line already does: `question` (opens or sharpens
  a question), `turn` (a "but then"), `headfake` (where a reveal lands),
  `rehook` (closes one question and opens the next), `stakes` (says what could
  be lost). Most lines are plain story: `[]`. Never `plant`.

---

## This run

$ARGUMENTS
