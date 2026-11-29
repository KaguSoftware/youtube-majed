import { z } from "zod";
import { LineId } from "./scene";

/**
 * voice.json: what the audio service (audio/) writes into
 * projects/<id>/audio/ after voicing a script. It is the source of truth for
 * timing from Phase 1 on: scene starts, caption word times and the audio
 * track all come from here.
 *
 * All times are seconds on the narration track (`track.file`), so a word's
 * `start` is already offset by its line's `offset`. Audio file paths are
 * relative to the folder voice.json sits in.
 */

const Seconds = z.number().finite().min(0);

/**
 * The narrator a project is voiced with (docs/PLAN.md section 5), as the audio service names it:
 *   builtin           Chatterbox's own studio voice (the default)
 *   clip:<file>.wav   a recording in assets/voices/ on this computer, cloned by Chatterbox
 *   kokoro:<name>     a Kokoro-82M stock voice (STOCK_VOICES)
 */
export const VoiceId = z.string().regex(/^(builtin|clip:[A-Za-z0-9_][\w .-]*\.wav|kokoro:[ab][fm]_[a-z]+)$/, "a voice is builtin, clip:<file>.wav or kokoro:<name>");
export type VoiceId = z.infer<typeof VoiceId>;
export const BUILTIN_VOICE = "builtin" satisfies VoiceId;

/** projects/<id>/audio/voice-choice.json: the narrator picked for the project. Missing file: the built-in voice. */
export const VoiceChoiceFile = z.strictObject({ version: z.literal(1), voice: VoiceId });
export type VoiceChoiceFile = z.infer<typeof VoiceChoiceFile>;

/**
 * The Kokoro stock voices on offer: every English voice its authors grade C or better
 * (VOICES.md at the pinned revision, audio/studio_audio/pins.py), best first. The weaker ones
 * are left out; any `kokoro:<name>` the pinned snapshot has still works from the CLI.
 */
export const STOCK_VOICES = [
  { name: "af_heart", label: "Heart", accent: "American", gender: "woman", grade: "A" },
  { name: "af_bella", label: "Bella", accent: "American", gender: "woman", grade: "A-" },
  { name: "af_nicole", label: "Nicole", accent: "American", gender: "woman", grade: "B-", note: "soft, close to the mic" },
  { name: "bf_emma", label: "Emma", accent: "British", gender: "woman", grade: "B-" },
  { name: "am_michael", label: "Michael", accent: "American", gender: "man", grade: "C+" },
  { name: "am_fenrir", label: "Fenrir", accent: "American", gender: "man", grade: "C+" },
  { name: "am_puck", label: "Puck", accent: "American", gender: "man", grade: "C+" },
  { name: "af_aoede", label: "Aoede", accent: "American", gender: "woman", grade: "C+" },
  { name: "af_kore", label: "Kore", accent: "American", gender: "woman", grade: "C+" },
  { name: "af_sarah", label: "Sarah", accent: "American", gender: "woman", grade: "C+" },
  { name: "bm_george", label: "George", accent: "British", gender: "man", grade: "C" },
  { name: "bm_fable", label: "Fable", accent: "British", gender: "man", grade: "C" },
  { name: "bf_isabella", label: "Isabella", accent: "British", gender: "woman", grade: "C" },
  { name: "af_alloy", label: "Alloy", accent: "American", gender: "woman", grade: "C" },
  { name: "af_nova", label: "Nova", accent: "American", gender: "woman", grade: "C" },
] as const satisfies readonly { name: string; label: string; accent: string; gender: string; grade: string; note?: string }[];

export const VoiceWord = z
  .strictObject({
    text: z.string().min(1), // as written in the script, punctuation attached
    start: Seconds,
    end: Seconds,
    score: z.number().min(0).max(1), // forced-alignment confidence
  })
  .refine((w) => w.end >= w.start, { message: "word ends before it starts" });

export const VoiceQuality = z.strictObject({
  status: z.enum(["ok", "warn", "fail"]),
  wer: z.number().min(0), // share of script words the voice did not say clearly
  heard: z.string(), // what the alignment model heard, for diagnosing a bad take
  issues: z.array(z.string()),
  attempts: z.int().min(1), // takes the service tried before keeping this one
});

export const VoiceSettings = z.strictObject({
  exaggeration: z.number().optional(), // original Chatterbox only
  cfgWeight: z.number().optional(), // original Chatterbox only
  temperature: z.number().optional(), // Turbo only
  speed: z.number().optional(), // Kokoro stock voices only
});

/** Voice effect presets (docs/PLAN.md section 7), applied by audio/studio_audio/fx.py to a whole line or one word. */
export const FX_PRESETS = {
  chipmunk: "pitch up 5 semitones: jokes, tiny voices",
  giant: "pitch down 5, low-pass, reverb: villains, monsters",
  phone_call: "band-limited with light distortion: calls, radio, flashbacks",
  echo_thought: "delay and reverb: an inner voice",
  robot: "bitcrush and chorus: AI and robot characters",
  underwater: "low-pass and chorus: dreams, muffled scenes",
} as const;
export type FxPreset = keyof typeof FX_PRESETS;
export const FxPreset = z.enum(Object.keys(FX_PRESETS) as [FxPreset, ...FxPreset[]], {
  error: (i) => `unknown voice effect ${JSON.stringify(i.input)}. Known: ${Object.keys(FX_PRESETS).join(", ")}`,
});
/** One effect on a line: the whole line, or only word `word` (0 = first word). */
export const FxEffect = z.strictObject({ preset: FxPreset, word: z.int().min(0).optional() });
export type FxEffect = z.infer<typeof FxEffect>;

export const VoiceLine = z.strictObject({
  id: LineId,
  text: z.string().min(1),
  energy: z.int().min(1).max(5), // the energy the take was made at (a retake can override the script's)
  file: z.string().min(1), // the raw take, relative to voice.json
  offset: Seconds, // where the line's audio starts on the track
  duration: z.number().positive(),
  seed: z.int(), // the seed that was asked for (and the cache key)
  seedUsed: z.int(), // differs from `seed` when an automatic retake was kept
  settings: VoiceSettings,
  quality: VoiceQuality,
  words: z.array(VoiceWord).min(1),
  /** the take with its voice effects, which is what the track plays (relative to voice.json); `file` stays the dry take */
  fx: z.strictObject({ file: z.string().min(1), effects: z.array(FxEffect).min(1) }).optional(),
});

export const VoiceFile = z
  .strictObject({
    version: z.literal(1),
    engine: z.strictObject({ name: z.enum(["original", "turbo", "kokoro"]), revision: z.string(), device: z.enum(["mps", "cuda", "cpu"]) }),
    /** `voice` is the VoiceId the track was made with; older voice.json files have only `file` (voiceIdOf) */
    reference: z.strictObject({ file: z.string(), sha256: z.string(), voice: VoiceId.optional() }),
    aligner: z.strictObject({ model: z.string(), revision: z.string(), device: z.string(), dtype: z.string() }),
    pauses: z.strictObject({
      leadIn: Seconds,
      tail: Seconds,
      loopBoundary: Seconds,
      byEnding: z.record(z.string(), Seconds),
      continues: Seconds,
      beforeReveal: Seconds,
      /** every line starts on a frame of this rate (Phase 4), so an edit moves later scenes by whole frames */
      frameRate: z.int().positive().optional(),
    }),
    track: z.strictObject({
      file: z.string(),
      sampleRate: z.int().positive(),
      duration: z.number().positive(),
      loudness: z.strictObject({ integratedLufs: z.number(), truePeakDbtp: z.number(), targetLufs: z.number() }),
    }),
    lines: z.array(VoiceLine).min(1),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    let cursor = 0;
    v.lines.forEach((line, i) => {
      const at = (msg: string) => ctx.addIssue({ code: "custom", path: ["lines", i], message: msg });
      if (seen.has(line.id)) at(`line ${line.id} appears twice`);
      seen.add(line.id);
      if (line.offset < cursor - 1e-6) at(`line ${line.id} starts at ${line.offset}s, before the previous line ends (${cursor}s)`);
      cursor = line.offset + line.duration;
      if (cursor > v.track.duration + 1e-3) at(`line ${line.id} runs past the end of the track (${v.track.duration}s)`);
      let prev = line.offset - 1e-3;
      line.words.forEach((w, j) => {
        if (w.start < prev - 1e-6) ctx.addIssue({ code: "custom", path: ["lines", i, "words", j], message: `word "${w.text}" starts before the previous word` });
        if (w.start < line.offset - 1e-3 || w.end > line.offset + line.duration + 1e-3)
          ctx.addIssue({ code: "custom", path: ["lines", i, "words", j], message: `word "${w.text}" (${w.start}–${w.end}s) lies outside its line (${line.offset}–${line.offset + line.duration}s)` });
        prev = w.start;
      });
    });
  });

export type VoiceWord = z.infer<typeof VoiceWord>;
export type VoiceLine = z.infer<typeof VoiceLine>;
export type VoiceFile = z.infer<typeof VoiceFile>;

/** The voice a voice.json was made with. Files from before voice ids name only the reference file. */
export function voiceIdOf(v: Pick<VoiceFile, "reference">): VoiceId {
  if (v.reference.voice) return v.reference.voice;
  const f = v.reference.file;
  if (f.startsWith("builtin")) return BUILTIN_VOICE;
  const clip = /^assets\/voices\/([^/]+\.wav)$/.exec(f.replaceAll("\\", "/"));
  return clip && VoiceId.safeParse(`clip:${clip[1]}`).success ? (`clip:${clip[1]}` as VoiceId) : BUILTIN_VOICE;
}
