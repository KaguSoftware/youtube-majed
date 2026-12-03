/**
 * Calls one story step: builds the skill prompt, runs `claude -p`, validates
 * the structured output with zod (and any step-specific check), logs usage,
 * keeps the prompt and raw result under projects/<id>/runs/.
 *
 * An output that fails validation is retried (up to `maxAttempts(step)` attempts in
 * all), each retry carrying the validator's errors and the rejected answer so
 * Claude repairs it instead of starting over. A usage limit or sign-in problem
 * is not retried.
 */
import { ENGINE_DIR, storyPaths, writeJson } from "@studio/project";
import { STEP_OUTPUTS, ValidationError, formatIssues, type StepName } from "@studio/schema";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { ClaudeError, ClaudeGate, OutputError, runClaude, type CliResult } from "./claude";
import { logUsage, usageFrom } from "./usage";

const SKILL: Record<StepName, string> = {
  options: "write-story-options",
  loopmap: "write-story-loopmap",
  narration: "write-story-narration",
  rewrite: "write-story-rewrite",
  factcheck: "fact-check",
  critic: "critic",
  cast: "plan-scenes",
  storyboard: "plan-scenes",
  regenerate: "edit-scenes",
  beat: "edit-scenes",
  fixscenes: "edit-scenes",
  reelcut: "reel-cut",
  customshot: "custom-shot",
  import: "write-story-import",
  revise: "write-story-revise",
  revisescenes: "edit-scenes",
};

export type StepOutput<S extends StepName> = z.output<(typeof STEP_OUTPUTS)[S]>;

export type CallOptions<S extends StepName> = {
  project: string;
  step: S;
  input: unknown;
  tools?: string[];
  /** Extra checks zod cannot express (e.g. "returned exactly the requested ids"). Errors trigger the retry. */
  check?: (output: StepOutput<S>) => string[];
  /** Like `check`, but if the problems survive the retry the output is returned anyway (the caller reports them). */
  softCheck?: (output: StepOutput<S>) => string[];
  signal?: AbortSignal;
  /** Called when an attempt starts, for progress. */
  onAttempt?: (attempt: number) => void;
};

/** Skills that hold several steps and read `step: <name>` from their arguments. */
const MULTI_STEP = new Set(["plan-scenes", "edit-scenes"]);

/** Steps that get fewer attempts by default: a custom shot runs on opus at about 3x the cost. */
const STEP_ATTEMPTS: Partial<Record<StepName, number>> = { customshot: 2 };

/** Attempts per step, retries included (1-5): STUDIO_CLAUDE_ATTEMPTS_<STEP>, else the step's default, else STUDIO_CLAUDE_ATTEMPTS, else 3. */
export function maxAttempts(step: StepName, env: NodeJS.ProcessEnv = process.env): number {
  const pick = (v: string | undefined) => {
    const n = Number(v);
    return v && Number.isInteger(n) && n >= 1 ? Math.min(n, 5) : undefined;
  };
  return pick(env[`STUDIO_CLAUDE_ATTEMPTS_${step.toUpperCase()}`]) ?? STEP_ATTEMPTS[step] ?? pick(env.STUDIO_CLAUDE_ATTEMPTS) ?? 3;
}

export type Retry = { errors: string[]; previous: unknown };

/**
 * `/write-story-narration step: narration` + the input, pretty-printed so long
 * scripts stay readable. Skills read it as $ARGUMENTS. A retry adds the
 * validator's errors and the rejected answer, to be fixed in place.
 */
export function promptFor(step: StepName, input: unknown, retry?: Retry): string {
  const skill = SKILL[step];
  const head = MULTI_STEP.has(skill) || skill.startsWith("write-story-") ? `/${skill} step: ${step}` : `/${skill}`;
  let prompt = `${head}\n\nInput:\n${JSON.stringify(input, null, 2)}`;
  if (retry?.errors.length) {
    prompt += `\n\nYour previous answer to this step was rejected by the validator:\n- ${retry.errors.join("\n- ")}`;
    if (retry.previous !== undefined) prompt += `\n\nThe rejected answer:\n${JSON.stringify(retry.previous, null, 2)}`;
    prompt += `\n\nFix exactly these problems, keep everything else in the rejected answer as it is, and return the whole corrected JSON.`;
  }
  return prompt;
}

function reportedModel(cli: CliResult | undefined, requested: string): string {
  const keys = Object.keys(cli?.modelUsage ?? {});
  return keys.length === 1 ? keys[0]! : keys.length > 1 ? keys.join("+") : requested;
}

export async function callStep<S extends StepName>(o: CallOptions<S>): Promise<StepOutput<S>> {
  const schemaText = readFileSync(join(ENGINE_DIR, "schemas", `${o.step}.json`), "utf8");
  const paths = storyPaths(o.project);
  const attempts = maxAttempts(o.step);
  let retry: Retry | undefined;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    o.onAttempt?.(attempt);
    const prompt = promptFor(o.step, o.input, retry);
    const started = Date.now();
    let cli: CliResult | undefined;
    let output: unknown;
    let model = process.env.STUDIO_CLAUDE_MODEL ?? "sonnet";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    try {
      const run = await runClaude({ step: o.step, prompt, schema: schemaText, tools: o.tools, signal: o.signal });
      cli = run.cli;
      output = run.output;
      model = reportedModel(cli, run.model);
      writeJson(join(paths.runsDir, `${stamp}-${o.step}-${attempt}.json`), { step: o.step, attempt, prompt, argv: run.argv.map((a) => (a === schemaText ? `<schemas/${o.step}.json>` : a)), result: cli });

      const parsed = STEP_OUTPUTS[o.step].safeParse(run.output);
      const errors = parsed.success
        ? [...(o.check?.(parsed.data as StepOutput<S>) ?? []), ...(attempt === 1 ? (o.softCheck?.(parsed.data as StepOutput<S>) ?? []) : [])]
        : formatIssues(`${o.step} output`, run.output, parsed.error.issues);
      if (errors.length) throw new OutputError(`the ${o.step} step returned JSON that fails validation`, errors);

      logUsage(usageFrom(cli, { project: o.project, step: o.step, model, attempt, durationMs: Date.now() - started, ok: true }));
      return parsed.data as StepOutput<S>;
    } catch (e) {
      const err = e as Error;
      const detail = e instanceof OutputError ? `: ${e.errors.slice(0, 5).join("; ")}` : "";
      logUsage(usageFrom(cli, { project: o.project, step: o.step, model, attempt, durationMs: Date.now() - started, ok: false, error: `${err.name}: ${err.message}${detail}`.slice(0, 500) }));
      if (e instanceof OutputError && attempt < attempts) {
        retry = { errors: e.errors.slice(0, 30), previous: output };
        continue;
      }
      if (e instanceof OutputError) throw new ValidationError(`the ${o.step} step failed validation ${attempts === 1 ? "once" : `${attempts} times`}`, e.errors);
      if (e instanceof ClaudeGate || e instanceof ClaudeError) throw e;
      throw err;
    }
  }
  throw new Error("unreachable");
}
