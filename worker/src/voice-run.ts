/**
 * Voices a project through the local audio service (audio/). The work behind
 * both `pnpm voice` (src/voice.ts) and the app's voice step (a queued job).
 *
 * One /line request per script line (a line whose text, energy, seed,
 * reference and model are unchanged comes back from the service's cache at
 * once), then one /master request that builds the narration track and
 * voice.json. A retake is remembered in projects/<id>/audio/overrides.json so
 * a later full run does not undo it. The voice is the project's pick
 * (audio/voice-choice.json), the built-in voice when nothing is picked. The
 * voice effects are the ones in audio/fx.json (picked on the Voice step or in
 * the editor); none is ever added on its own.
 */
import { FxFile, LineId, ScriptFile, formatIssues, type FxPreset, type VoiceFile } from "@studio/schema";
import { projectPaths, readVoice, readVoiceChoice, syncAudio } from "@studio/project";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export class VoiceError extends Error {
  override name = "VoiceError";
}

const Overrides = z.record(LineId, z.strictObject({ seed: z.int().optional(), energy: z.int().min(1).max(5).optional() }));
const Take = z.object({
  id: z.string(),
  key: z.string(),
  state: z.enum(["cached", "generated"]),
  seed: z.int(),
  seedUsed: z.int(),
  attempts: z.int(),
  duration: z.number(),
  computeSeconds: z.number().optional(),
  quality: z.object({ status: z.enum(["ok", "warn", "fail"]), wer: z.number(), issues: z.array(z.string()), heard: z.string() }),
});
type Take = z.infer<typeof Take>;

export type VoiceOptions = {
  /** retake this line (new random seed unless `seed` is given) */
  line?: string;
  seed?: number;
  energy?: number;
  /** with `line` and `energy`: keep the line's seed, so only the energy changes (a retake picks a new seed) */
  keepSeed?: boolean;
  /** with `line`: put this voice effect on the whole line ("none" takes it off) */
  fx?: FxPreset | "none";
  /** a VoiceId (builtin, clip:<file>.wav, kokoro:<name>) or a recording's path; default: the project's pick */
  reference?: string;
  url?: string;
  signal?: AbortSignal;
  /** one call per line as it finishes, and one before the first (i = 0) */
  onLine?: (e: { i: number; total: number; line: string; take?: Take }) => void;
  log?: (message: string) => void;
};

export type VoiceSummary = {
  lines: number;
  generated: number;
  reused: number;
  retried: number;
  durationS: number;
  wpm: number;
  lufs: number;
  truePeakDbtp: number;
  seconds: number;
  engine: string;
  device: string;
  /** lines whose take is not ok, to retake by ear */
  flagged: { id: string; status: "warn" | "fail"; heard: string; issues: string[] }[];
  failed: number;
  voice: VoiceFile;
};

export const audioUrl = (o: { url?: string } = {}) => o.url ?? process.env.STUDIO_AUDIO_URL ?? "http://127.0.0.1:8765";

/** Sets (or, with "none", removes) the whole-line voice effect of one line in audio/fx.json. Effects on single words stay. */
export function setLineFx(audioDir: string, line: string, preset: FxPreset | "none"): void {
  const fx = readFx(audioDir);
  const words = (fx.lines[line] ?? []).filter((e) => e.word !== undefined);
  const next = preset === "none" ? words : [{ preset }, ...words];
  if (next.length) fx.lines[line] = next;
  else delete fx.lines[line];
  mkdirSync(audioDir, { recursive: true });
  writeFileSync(join(audioDir, "fx.json"), JSON.stringify(fx, null, 2) + "\n");
}

/** audio/fx.json: the voice effects picked on the Voice step and in the editor (none when missing). */
export function readFx(audioDir: string): FxFile {
  const file = join(audioDir, "fx.json");
  if (!existsSync(file)) return { version: 1, lines: {} };
  const r = FxFile.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!r.success) throw new VoiceError(`${file} is not valid: ${r.error.message}`);
  return r.data;
}

export async function voiceProject(id: string, o: VoiceOptions = {}): Promise<VoiceSummary> {
  const log = o.log ?? (() => {});
  const base = audioUrl(o);
  const paths = projectPaths(id);

  if (!existsSync(paths.scriptJson)) throw new VoiceError(`no script for "${id}": looked for ${paths.scriptJson}`);
  const rawScript: unknown = JSON.parse(readFileSync(paths.scriptJson, "utf8"));
  const parsedScript = ScriptFile.safeParse(rawScript);
  if (!parsedScript.success) throw new VoiceError(`script.json is not valid:\n  - ${formatIssues("script.json", rawScript, parsedScript.error.issues).join("\n  - ")}`);
  const lines = parsedScript.data.lines;

  let overrides: z.infer<typeof Overrides> = {};
  if (existsSync(paths.overrides)) {
    const r = Overrides.safeParse(JSON.parse(readFileSync(paths.overrides, "utf8")));
    if (!r.success) throw new VoiceError(`${paths.overrides} is not valid: ${r.error.message}`);
    overrides = r.data;
  }
  const reference: string = o.reference ?? readVoiceChoice(id);
  if (o.fx && !o.line) throw new VoiceError("a voice effect needs a line");
  if (o.line && o.fx) {
    if (!lines.some((l) => l.id === o.line)) throw new VoiceError(`script has no line "${o.line}"`);
    setLineFx(paths.audioDir, o.line, o.fx);
    log(`${o.line}: ${o.fx === "none" ? "no voice effect" : `voice effect ${o.fx}`}`);
  } else if (o.line) {
    if (!lines.some((l) => l.id === o.line)) throw new VoiceError(`script has no line "${o.line}" (lines: ${lines.map((l) => l.id).join(", ")})`);
    const seed = o.seed ?? (o.keepSeed ? overrides[o.line]?.seed : randomInt(1, 1_000_000));
    const energy = o.energy ?? overrides[o.line]?.energy;
    if (energy !== undefined && !(Number.isInteger(energy) && energy >= 1 && energy <= 5)) throw new VoiceError(`energy must be 1–5`);
    if (seed !== undefined && !Number.isInteger(seed)) throw new VoiceError(`seed must be a whole number`);
    overrides[o.line] = { ...(seed === undefined ? {} : { seed }), ...(energy === undefined ? {} : { energy }) };
    mkdirSync(paths.audioDir, { recursive: true });
    writeFileSync(paths.overrides, JSON.stringify(overrides, null, 2) + "\n");
    log(`${o.keepSeed ? "re-voicing" : "retaking"} ${o.line}: ${seed === undefined ? "default seed" : `seed ${seed}`}${energy === undefined ? "" : `, energy ${energy}`}`);
  } else if (o.seed !== undefined || o.energy !== undefined) {
    throw new VoiceError("seed and energy only apply together with a line");
  }

  async function call<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const signals = [AbortSignal.timeout(15 * 60_000), ...(o.signal ? [o.signal] : [])];
    const res = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any(signals),
    });
    if (!res.ok) throw new VoiceError(`audio service ${path} answered ${res.status}: ${(await res.text()).slice(0, 600)}`);
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new VoiceError(`audio service ${path} sent something unexpected: ${parsed.error.message}`);
    return parsed.data;
  }

  const health = await call("/health", z.object({ engine: z.string(), device: z.string(), busy: z.boolean() })).catch((e) => {
    if (o.signal?.aborted) throw e;
    throw new VoiceError(`the audio service is not running at ${base}. Start it in another terminal:\n    cd audio && uv run python -m studio_audio.server`);
  });
  log(`voicing ${id}: ${lines.length} lines · voice ${reference} · ${health.engine} on ${health.device}`);

  const keys: { id: string; key: string }[] = [];
  const flagged: VoiceSummary["flagged"] = [];
  let generated = 0;
  let retried = 0;
  const started = Date.now();
  o.onLine?.({ i: 0, total: lines.length, line: lines[0]!.id });
  for (const [i, line] of lines.entries()) {
    const ov = overrides[line.id];
    const take = await call("/line", Take, {
      outDir: paths.audioDir,
      id: line.id,
      text: line.text,
      energy: ov?.energy ?? line.energy,
      ...(ov?.seed === undefined ? {} : { seed: ov.seed }),
      reference,
    });
    keys.push({ id: line.id, key: take.key });
    if (take.state === "generated") generated++;
    if (take.attempts > 1) retried++;
    const note = take.state === "cached" ? "cached" : `${take.computeSeconds?.toFixed(1)}s compute, ${take.attempts} take${take.attempts > 1 ? "s" : ""}`;
    log(`  ${take.quality.status === "ok" ? "✓" : take.quality.status === "warn" ? "!" : "✗"} ${line.id.padEnd(5)} ${take.duration.toFixed(2)}s  ${note}${take.quality.issues.length ? `  · ${take.quality.issues[0]}` : ""}`);
    if (take.quality.status !== "ok") flagged.push({ id: line.id, status: take.quality.status, heard: take.quality.heard, issues: take.quality.issues });
    o.onLine?.({ i: i + 1, total: lines.length, line: line.id, take });
  }

  // Voice effects: only the ones picked on the Voice step or in the editor (audio/fx.json).
  const fx = readFx(paths.audioDir);
  await call("/master", z.object({ version: z.literal(1) }).passthrough(), { outDir: paths.audioDir, lines: keys.map((k) => (fx.lines[k.id] ? { ...k, fx: fx.lines[k.id] } : k)), reference });

  // voice.json is written by Python; zod is the judge of whether it is right.
  const voice = readVoice(id);
  if (!voice || !voice.ok) throw new VoiceError(`voice.json written by the service is not valid:\n  - ${voice ? voice.errors.join("\n  - ") : "missing"}`);
  syncAudio(id);

  const t = voice.data.track;
  // the speaking rate the story engine budgets with (docs/PLAN.md section 3): words over the whole track, pauses included
  const spoken = lines.reduce((n, l) => n + l.text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length, 0);
  return {
    lines: lines.length,
    generated,
    reused: lines.length - generated,
    retried,
    durationS: t.duration,
    wpm: Math.round((spoken / t.duration) * 60),
    lufs: t.loudness.integratedLufs,
    truePeakDbtp: t.loudness.truePeakDbtp,
    seconds: (Date.now() - started) / 1000,
    engine: health.engine,
    device: health.device,
    flagged,
    failed: voice.data.lines.filter((l) => l.quality.status === "fail").length,
    voice: voice.data,
  };
}
