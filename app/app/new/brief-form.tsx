"use client";
import { countWords, DEFAULT_WPM, FORMAT_MINUTES, NARRATIVES, wordBudget, type NarrativeId } from "@studio/schema";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { z } from "zod";
import { button, field, hint, label } from "@/components/ui";
import { call, Job } from "@/lib/api";
import { minutesLabel } from "@/lib/format";

const LENGTHS = { youtube: [5, 8, 10, 12], reel: [1, 1.25, 1.5] } as const;
const Created = z.object({ brief: z.object({ id: z.string() }).loose(), job: Job });

export function BriefForm() {
  const router = useRouter();
  const ids = { sentence: useId(), script: useId(), scriptHint: useId(), notes: useId(), err: useId() };
  const [origin, setOrigin] = useState<"claude" | "mine">("claude");
  const [sentence, setSentence] = useState("");
  const [script, setScript] = useState("");
  const [narrative, setNarrative] = useState<NarrativeId>("mystery");
  const [format, setFormat] = useState<"youtube" | "reel">("youtube");
  const [minutes, setMinutes] = useState(8);
  const [factual, setFactual] = useState<boolean>(NARRATIVES.mystery.factual);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = origin === "mine";
  const tooShort = sentence.trim().length < 8;
  // his script's own length, at the speaking rate the voice is budgeted with
  const words = countWords(script);
  const scriptMinutes = Math.round((words / DEFAULT_WPM) * 100) / 100;
  const range = FORMAT_MINUTES[format];
  const fits = scriptMinutes >= range.min && scriptMinutes <= range.max;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!mine && tooShort) return setError("Write at least a few words: who, and what happens.");
    if (mine && words < 8) return setError("Paste your script: at least a few lines of it.");
    if (mine && !fits) return setError(`Your script runs about ${minutesLabel(scriptMinutes)}; a ${format === "reel" ? "Reel" : "YouTube story"} is ${minutesLabel(range.min)} to ${minutesLabel(range.max)}.`);
    setBusy(true);
    setError(null);
    try {
      const body = mine
        ? { origin, script, narrative, format, factual, ...(notes.trim() ? { notes: notes.trim() } : {}) }
        : { sentence: sentence.trim(), narrative, format, minutes, factual, ...(notes.trim() ? { notes: notes.trim() } : {}) };
      const r = await call("/projects", Created, { body });
      router.push(`/p/${r.brief.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-10 space-y-10" noValidate>
      <fieldset>
        <legend className="sr-only">Who writes the script</legend>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
          {([
            { v: "claude", t: "Claude writes it", d: "From one sentence: three stories to pick from, then the loop map and the narration." },
            { v: "mine", t: "I have a script", d: "Paste what you wrote. Your words stay exactly as they are; Claude only splits them into lines." },
          ] as const).map((o) => (
            <label key={o.v} className={`cursor-pointer rounded-md px-4 py-3.5 ring-1 ring-inset transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${origin === o.v ? "bg-lifted ring-accent" : "ring-hairline hover:bg-raised"}`}>
              <input type="radio" name="origin" value={o.v} checked={origin === o.v} onChange={() => { setOrigin(o.v); setError(null); }} className="sr-only" />
              <span className="flex items-center gap-2.5 text-[0.9375rem] font-semibold text-text">
                <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded-full ring-1 ring-inset ${origin === o.v ? "ring-accent" : "ring-edge"}`}>{origin === o.v && <span className="size-2 rounded-full bg-accent" />}</span>
                {o.t}
              </span>
              <span className="mt-1 block pl-[1.625rem] text-sm leading-snug text-muted">{o.d}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {mine ? (
        <div>
          <label htmlFor={ids.script} className={label}>Your script</label>
          <textarea
            id={ids.script}
            value={script}
            onChange={(e) => setScript(e.target.value)}
            rows={16}
            autoFocus
            spellCheck
            placeholder={"Paste only what the narrator says, start to finish.\n\nBlank lines are fine: they help Claude find where one part ends and the next begins."}
            aria-invalid={Boolean(error) && (words < 8 || !fits)}
            aria-describedby={`${ids.scriptHint}${error ? ` ${ids.err}` : ""}`}
            className={`${field} mt-2 min-h-[22rem] resize-y text-[1.0625rem] leading-relaxed`}
          />
          <p id={ids.scriptHint} className="tabular mt-2 flex flex-wrap gap-x-3 text-sm" aria-live="polite">
            {words ? (
              <>
                <span className="text-text">{words.toLocaleString("en-GB")} words</span>
                <span className="text-muted">about {minutesLabel(scriptMinutes)} at {DEFAULT_WPM} words a minute</span>
                {!fits && <span className="text-caution">a {format === "reel" ? "Reel" : "YouTube story"} is {minutesLabel(range.min)} to {minutesLabel(range.max)}</span>}
              </>
            ) : (
              <span className="text-muted">Numbers are best written as words, the way the narrator says them; the check after the split points at any it finds.</span>
            )}
          </p>
        </div>
      ) : (
      <div>
        <label htmlFor={ids.sentence} className="sr-only">
          The premise, in one sentence
        </label>
        <textarea
          id={ids.sentence}
          value={sentence}
          onChange={(e) => setSentence(e.target.value)}
          rows={3}
          autoFocus
          placeholder="A night-shift elevator repairman keeps getting calls from the thirteenth floor of a building that doesn't have one."
          aria-invalid={Boolean(error) && tooShort}
          aria-describedby={error ? ids.err : undefined}
          className={`${field} resize-none text-lg leading-relaxed`}
        />
        <p className={`${hint} mt-2`}>One sentence. A premise, a true event or a "what if". Claude turns it into three different stories.</p>
      </div>
      )}

      <fieldset>
        <legend className={label}>How it's told</legend>
        <div className="mt-3 grid gap-2 sm:grid-cols-3" role="radiogroup">
          {(Object.entries(NARRATIVES) as [NarrativeId, (typeof NARRATIVES)[NarrativeId]][]).map(([id, n]) => (
            <label key={id} className={`cursor-pointer rounded-md px-3.5 py-3 ring-1 ring-inset transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${narrative === id ? "bg-lifted ring-accent" : "ring-hairline hover:bg-raised"}`}>
              <input type="radio" name="narrative" value={id} checked={narrative === id} onChange={() => { setNarrative(id); setFactual(n.factual); }} className="sr-only" />
              <span className="flex items-center justify-between text-sm font-semibold text-text">
                {n.label}
                {n.factual && <span className="eyebrow text-faint">fact-checked</span>}
              </span>
              <span className="mt-1 block text-xs leading-snug text-muted">{n.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-8 sm:grid-cols-2">
        <fieldset>
          <legend className={label}>Format</legend>
          <div className="mt-3 inline-flex rounded-md bg-raised p-1 ring-1 ring-inset ring-hairline">
            {(["youtube", "reel"] as const).map((f) => (
              <label key={f} className={`cursor-pointer rounded px-4 py-1.5 text-sm font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${format === f ? "bg-lifted text-text" : "text-muted hover:text-text"}`}>
                <input type="radio" name="format" value={f} checked={format === f} onChange={() => { setFormat(f); setMinutes(f === "reel" ? 1.25 : 8); }} className="sr-only" />
                {f === "youtube" ? "YouTube 16:9" : "Reel 9:16"}
              </label>
            ))}
          </div>
        </fieldset>
        {mine ? (
          <div>
            <p className={label}>Length</p>
            <p className="tabular mt-3 text-sm text-text">{words ? minutesLabel(scriptMinutes) : "Set by your script"}</p>
            <p className="mt-2 text-xs text-faint">Your script decides it. The voice step measures the real length.</p>
          </div>
        ) : (
        <fieldset>
          <legend className={label}>Length</legend>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {LENGTHS[format].map((m) => (
              <label key={m} className={`tabular cursor-pointer rounded-md px-3 py-1.5 text-sm font-semibold ring-1 ring-inset has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${minutes === m ? "bg-lifted text-text ring-accent" : "text-muted ring-hairline hover:text-text"}`}>
                <input type="radio" name="minutes" value={m} checked={minutes === m} onChange={() => setMinutes(m)} className="sr-only" />
                {minutesLabel(m)}
              </label>
            ))}
            <span className="tabular ml-1 text-sm text-faint">≈ {wordBudget(minutes, DEFAULT_WPM).toLocaleString("en-GB")} words at {DEFAULT_WPM} wpm</span>
          </div>
          <p className="mt-2 text-xs text-faint">
            {format === "reel" ? `Reels run ${FORMAT_MINUTES.reel.min * 60}–${FORMAT_MINUTES.reel.max * 60} s: one master loop, two or three micro loops.` : "One chapter loop every 45–90 seconds."}
          </p>
        </fieldset>
        )}
      </div>

      <fieldset>
        <legend className={label}>Is it true?</legend>
        <div className="mt-3 flex flex-wrap gap-6 text-sm">
          {[
            { v: true, t: "A true story", d: "Every claim is checked on the web, with sources." },
            { v: false, t: "Fiction", d: "Checked for consistency: names, timeline, world rules." },
          ].map((o) => (
            <label key={String(o.v)} className="flex max-w-xs cursor-pointer gap-3">
              <input type="radio" name="factual" checked={factual === o.v} onChange={() => setFactual(o.v)} className="mt-1 accent-[var(--color-accent)]" />
              <span>
                <span className="font-semibold text-text">{o.t}</span>
                <span className="block text-muted">{o.d}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor={ids.notes} className={label}>
          {mine ? "Notes for Claude" : "Direction for the writer"} <span className="font-normal text-faint">(optional)</span>
        </label>
        <textarea id={ids.notes} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder={mine ? "Tone and audience. Claude reads this when you ask it for changes later." : "Tone, audience, a detail it must include."} className={`${field} mt-2 resize-y`} />
      </div>

      <div className="flex flex-wrap items-center gap-4 border-t border-hairline pt-8">
        <button type="submit" disabled={busy} className={button.primary}>
          {busy ? "Starting…" : mine ? "Lay out my script" : "Write three options"}
        </button>
        <span className="text-sm text-faint">{mine ? "Claude splits it into lines and suggests energy and delivery. Usually a minute or two." : "Usually under a minute."}</span>
        {error && (
          <p id={ids.err} role="alert" className="w-full text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
