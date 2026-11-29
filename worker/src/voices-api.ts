/**
 * Picking the narrator (docs/PLAN.md section 5): the voices on offer, each project's pick, and a
 * short preview of a voice reading the project's own opening line.
 *
 *   GET  /voices                         {voices}                  the built-in voice and the Kokoro stock voices
 *   GET  /projects/:id/voice/choice      {picked, voiced}          the voice picked, and the one the current track was
 *                                                                    read with (null: not voiced yet)
 *   POST /projects/:id/voice/choice      {voice}                   the next voice run reads with it
 *   POST /projects/:id/voice/preview     {voice} -> {file, text}   one line in that voice (cached), served from audio/previews/
 *
 * The pick changes nothing on disk until the voice runs again; takes are cached by voice, so going
 * back to an earlier voice is free. Cloning a recording stays a terminal job (pnpm voice --reference).
 */
import { REPO_DIR, projectPaths, readVoice, readVoiceChoice, writeVoiceChoice } from "@studio/project";
import { BUILTIN_VOICE, STOCK_VOICES, ScriptFile, VoiceId, voiceIdOf } from "@studio/schema";
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { audioUrl } from "./voice-run";

type Route = [method: string, pattern: RegExp, handler: (req: IncomingMessage, res: ServerResponse, m: string[]) => Promise<unknown> | unknown];

class VoicesError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const VOICES_DIR = join(REPO_DIR, "assets", "voices");
const FALLBACK_LINE = "Every night, the keeper climbed one hundred and twelve steps, and every night, the light came on.";

export type VoiceOption = { id: VoiceId; kind: "builtin" | "stock"; label: string; detail: string; note?: string };

export function voiceOptions(): VoiceOption[] {
  return [
    { id: BUILTIN_VOICE, kind: "builtin", label: "Studio voice", detail: "Chatterbox's own narrator, the channel voice" },
    ...STOCK_VOICES.map((v): VoiceOption => ({ id: `kokoro:${v.name}`, kind: "stock", label: v.label, detail: `${v.accent} ${v.gender}`, ...("note" in v ? { note: v.note } : {}) })),
  ];
}

/** Throws unless the voice can be used on this computer (a clip must exist in assets/voices). */
export function checkVoice(voice: VoiceId): void {
  if (voice.startsWith("clip:") && !existsSync(join(VOICES_DIR, voice.slice(5)))) throw new VoicesError(404, `no clip ${voice.slice(5)} in assets/voices on this computer`);
  if (voice.startsWith("kokoro:") && !STOCK_VOICES.some((v) => `kokoro:${v.name}` === voice)) throw new VoicesError(400, `${voice} is not one of the stock voices on offer`);
}

/** The line a preview reads: the script's first line of 8 to 30 words, else its first line, else a stock sentence. */
export function previewLine(id: string): string {
  const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
  const { scriptJson } = projectPaths(id);
  let lines: { text: string }[] = [];
  if (existsSync(scriptJson)) {
    const r = ScriptFile.safeParse(JSON.parse(readFileSync(scriptJson, "utf8")));
    if (r.success) lines = r.data.lines;
  }
  if (!lines.length) return FALLBACK_LINE;
  return (lines.find((l) => words(l.text) >= 8 && words(l.text) <= 30) ?? lines[0]!).text;
}

async function readJsonBody<T extends z.ZodType>(req: IncomingMessage, schema: T): Promise<z.output<T>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new VoicesError(400, "the request body is not JSON");
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new VoicesError(400, r.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return r.data;
}

const Take = z.object({ file: z.string(), duration: z.number(), state: z.enum(["cached", "generated"]) });

async function preview(id: string, voice: VoiceId): Promise<{ file: string; text: string; duration: number }> {
  checkVoice(voice);
  const base = audioUrl();
  const health = await fetch(`${base}/health`, { signal: AbortSignal.timeout(3000) })
    .then((r) => r.json() as Promise<{ busy?: boolean }>)
    .catch(() => undefined);
  if (!health) throw new VoicesError(503, "the voice service is not running on this computer (scripts/helper.sh status)");
  if (health.busy) throw new VoicesError(409, "the narrator is busy reading a script. Preview again when it is done.");
  const text = previewLine(id);
  const outDir = join(projectPaths(id).audioDir, "previews");
  const res = await fetch(`${base}/line`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ outDir, id: "preview", text, energy: 3, reference: voice, maxAttempts: 1 }),
    signal: AbortSignal.timeout(5 * 60_000),
  });
  if (!res.ok) throw new VoicesError(502, `the voice service could not read the preview: ${(await res.text()).slice(0, 300)}`);
  const take = Take.parse(await res.json());
  return { file: `audio/previews/${take.file}`, text, duration: take.duration };
}

export function voiceRoutes(): Route[] {
  return [
    ["GET", /^\/voices$/, () => ({ voices: voiceOptions() })],
    [
      "GET",
      /^\/projects\/([\w-]+)\/voice\/choice$/,
      (_q, _s, [id]) => {
        const v = readVoice(id!);
        return { picked: readVoiceChoice(id!), voiced: v?.ok ? voiceIdOf(v.data) : null };
      },
    ],
    [
      "POST",
      /^\/projects\/([\w-]+)\/voice\/choice$/,
      async (req, _s, [id]) => {
        const { voice } = await readJsonBody(req, z.strictObject({ voice: VoiceId }));
        checkVoice(voice);
        writeVoiceChoice(id!, voice);
        return { voice };
      },
    ],
    [
      "POST",
      /^\/projects\/([\w-]+)\/voice\/preview$/,
      async (req, _s, [id]) => {
        const { voice } = await readJsonBody(req, z.strictObject({ voice: VoiceId }));
        return preview(id!, voice);
      },
    ],
  ];
}
