/**
 * "I have a script" (brief origin "mine"): Majed pastes a script he wrote, and
 * his words are kept exactly.
 *
 * One `claude -p` step (write-story, step: import) only lays the text out:
 * sections and breath-sized lines, with a suggested energy, delivery and beats
 * per line, plus a working title and a label and open question per section.
 * Code joins the lines back together and compares them with the pasted text
 * (whitespace aside); any other difference is refused and sent back once with
 * the first place it differs, then the step fails. Code gives the ids.
 *
 * What a Claude-written story has and his script doesn't:
 *   options / pick   none: the steps show as skipped ("your own script")
 *   loop map         none: story/outline.json holds the section titles and
 *                    questions instead (derived, nothing added to the script),
 *                    and the checks are checkScript (@studio/story)
 *   beats            suggested by the import step, so the storyboard's reveals
 *                    (headfake lines), the tension graph and the gap check work
 *   plants/payoffs   none: no plant list to point at, so the fair-twist checks
 *                    do not apply
 */
import { storyPaths, writeJson } from "@studio/project";
import { NarrationFile, OutlineFile, type ImportOutput } from "@studio/schema";
import { callStep } from "./call";
import { StoryError, briefForClaude, readBrief, readComments, readNarration, readSource, readSteps, type RunOpts } from "./story";
import { typicalDurationMs } from "./usage";

const now = () => new Date().toISOString();
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * null when the lines say exactly what the script says (whitespace aside),
 * else where they first differ, quoted from both, so the retry can fix it.
 */
export function wordsDiffer(source: string, lines: readonly string[]): string | null {
  const a = flat(source);
  const b = flat(lines.join(" "));
  if (a === b) return null;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const from = Math.max(0, a.lastIndexOf(" ", Math.max(0, i - 30)) + 1);
  const quote = (s: string) => JSON.stringify(s.slice(from, i + 40) + (i + 40 < s.length ? "…" : ""));
  if (i >= b.length) return `the lines stop early: the script goes on with ${quote(a)}`;
  if (i >= a.length) return `the lines add words the script does not have: ${quote(b)}`;
  return `the lines differ from the script at character ${i}: the script says ${quote(a)}, the lines say ${quote(b)}. Copy the script character for character, punctuation included`;
}

/** The import step's sections as a narration (ids L1.1, L1.2, …) and an outline. */
export function fromImport(out: ImportOutput, at: string): { narration: NarrationFile; outline: OutlineFile } {
  const loops = out.loops.map((loop, i) => ({
    id: `L${i + 1}`,
    lines: loop.lines.map((l, j) => ({
      id: `L${i + 1}.${j + 1}`,
      text: l.text.trim(),
      energy: l.energy,
      delivery: l.delivery,
      beats: [...new Set(l.beats.filter((b) => b !== "plant"))],
      plants: [],
      payoffs: [],
      locked: false,
      sources: [],
    })),
  }));
  return {
    narration: NarrationFile.parse({ version: 1, loops, lockedAt: null, updatedAt: at }),
    outline: OutlineFile.parse({ version: 1, title: out.title.trim(), loops: out.loops.map((l, i) => ({ id: `L${i + 1}`, title: l.title.trim(), question: l.question.trim() })), createdAt: at }),
  };
}

/** Lays out Majed's pasted script as lines (the import step), checked word for word. Writes the narration and the outline. */
export async function importScript(id: string, o: RunOpts = {}): Promise<NarrationFile> {
  const brief = readBrief(id);
  if (brief.origin !== "mine") throw new StoryError(`project "${id}" is a story Claude writes; there is no script of yours to lay out`);
  const source = readSource(id);
  if (!source) throw new StoryError(`project "${id}" has no pasted script (${storyPaths(id).source})`);
  const existing = readNarration(id);
  if (existing && !o.force) {
    o.progress?.({ step: "import", phase: "skipped" });
    return existing;
  }
  if (existing?.lockedAt) throw new StoryError("the script is locked; unlock it before laying it out again");
  o.progress?.({ step: "import", phase: "start", estimateMs: typicalDurationMs("import") });
  const out = await callStep({
    project: id,
    step: "import",
    input: { brief: briefForClaude(brief), script: source },
    signal: o.signal,
    onAttempt: (attempt) => o.progress?.({ step: "import", phase: "attempt", attempt }),
    check: (r) => {
      const diff = wordsDiffer(source, r.loops.flatMap((l) => l.lines.map((x) => x.text)));
      return diff ? [`your lines must be the script, word for word: ${diff}`] : [];
    },
  });
  const at = now();
  const { narration, outline } = fromImport(out, at);
  const p = storyPaths(id);
  writeJson(p.outline, outline);
  writeJson(p.narration, narration);
  const steps = readSteps(id);
  steps.done.import = { inputHash: "source", finishedAt: at };
  writeJson(p.steps, steps);
  // a fresh layout makes old review comments point at lines that moved
  const comments = readComments(id);
  if (comments.comments.some((c) => c.status === "open")) writeJson(p.comments, { ...comments, comments: comments.comments.map((c) => (c.status === "open" ? { ...c, status: "superseded" as const, decidedAt: at } : c)) });
  o.progress?.({ step: "import", phase: "done" });
  return narration;
}
