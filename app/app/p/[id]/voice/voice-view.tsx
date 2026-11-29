"use client";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, SlidersHorizontal } from "lucide-react";
import { JobError, JobProgress } from "@/components/job-progress";
import { JobBar, StepHead } from "@/components/step-head";
import { button } from "@/components/ui";
import { call, fileUrl, VoiceState, type ProjectDetail } from "@/lib/api";
import { clock } from "@/lib/format";
import { useAct } from "@/lib/use-act";
import { useProject } from "@/lib/use-project";
import { Pips } from "../editor/bits";
import { FxChoice } from "../editor/line-panel";
import { VoicePicker } from "./voice-picker";

const QUALITY = { ok: { word: "Clear", tone: "text-ok" }, warn: { word: "Check", tone: "text-caution" }, fail: { word: "Failed", tone: "text-danger" } } as const;

/**
 * Step 5. The channel voice (Chatterbox's built-in studio voice) reads the
 * locked script line by line. Each take is force-aligned against the script
 * and graded; a line that is not clear can be retaken alone. The narrator is
 * picked here (voice-picker.tsx), and each line's energy and voice effect can
 * be changed without leaving the page.
 */
export function VoiceView({ initial }: { initial: ProjectDetail }) {
  const { project: p, active, lastFinished, reload } = useProject(initial);
  const [voice, setVoice] = useState<VoiceState["voice"]>(null);
  const [onlyCheck, setOnlyCheck] = useState(true);
  const [playing, setPlaying] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  const load = useCallback(async () => {
    try {
      setVoice((await call(`/projects/${p.id}/voice`, VoiceState)).voice);
    } catch {
      /* the next job event retries */
    }
  }, [p.id]);
  const refresh = useCallback(async () => {
    await reload();
    await load();
  }, [reload, load]);
  useEffect(() => void load(), [load, lastFinished?.id]);
  const { act, cancel, error } = useAct(refresh);

  const stage = p.pipeline.stages[4]!;
  const locked = Boolean(p.narration?.lockedAt);
  const busy = active.length > 0;
  const lines = voice?.lines ?? [];
  const bad = lines.filter((l) => l.quality.status !== "ok");
  const shown = onlyCheck && bad.length ? bad : lines;
  const audioMinutes = Math.max(1, Math.round((p.budget / p.wpm) * 1.0));
  const newVoice = Boolean(voice?.voicesChanged);

  function play(file: string, id: string) {
    const el = audio.current;
    if (!el) return;
    if (playing === id) {
      el.pause();
      return setPlaying(null);
    }
    el.src = fileUrl(p.id, `audio/${file}`);
    void el.play();
    setPlaying(id);
  }

  return (
    <div className="mx-auto max-w-6xl px-6 pb-24 pt-12">
      <StepHead stepKey="voice" stage={stage} title="Voice">
        {locked && (
          <button type="button" onClick={() => act(`/projects/${p.id}/voice`, {})} disabled={busy} className={voice && !stage.stale ? button.secondary : button.primary}>
            {!voice ? "Voice the script" : newVoice ? "Voice every line in the new voice" : stage.stale ? "Voice the changed lines" : "Check for changes"}
          </button>
        )}
      </StepHead>

      <JobBar live={busy || Boolean(error) || lastFinished?.status === "failed"}>
        <JobProgress jobs={active} onCancel={cancel} />
        {!busy && <JobError job={lastFinished} />}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </JobBar>

      <VoicePicker projectId={p.id} trackKey={voice ? `${voice.track.duration}-${voice.voiceId}-${lastFinished?.id ?? ""}` : "none"} busy={busy} onChange={() => void refresh()} />

      {!locked ? (
        <section className="mt-12 max-w-xl">
          <h2 className="text-lg font-semibold">The voice reads a locked script</h2>
          <p className="mt-2 text-muted">Lock the script first, so no line changes under the narrator.</p>
          <Link href={`/p/${p.id}/script`} className={`${button.secondary} mt-6`}>Open the script</Link>
        </section>
      ) : !voice ? (
        !busy && (
          <section className="mt-12 max-w-xl">
            <h2 className="text-lg font-semibold">Reads every line, then checks what it said</h2>
            <p className="mt-2 text-muted">
              About {audioMinutes} minutes of narration takes roughly twice that to record on this Mac, one line at a time. Lines already voiced are reused, so only changes cost time. Every take is aligned to your words and graded; you listen to the ones that did not come out clear.
            </p>
          </section>
        )
      ) : (
        <>
          <dl className="mt-10 grid max-w-3xl grid-cols-2 gap-x-10 gap-y-4 text-sm sm:grid-cols-4">
            <div><dt className="eyebrow text-faint">Narration</dt><dd className="tabular mt-1 text-lg font-semibold">{clock(voice.track.duration)}</dd></div>
            <div><dt className="eyebrow text-faint">Loudness</dt><dd className="tabular mt-1 text-lg font-semibold">{voice.track.loudness.integratedLufs} LUFS</dd></div>
            <div><dt className="eyebrow text-faint">Lines</dt><dd className="tabular mt-1 text-lg font-semibold">{lines.length}{bad.length ? <span className="text-sm font-normal text-caution"> · {bad.length} to check</span> : null}</dd></div>
            <div><dt className="eyebrow text-faint">Retakes</dt><dd className="tabular mt-1 text-lg font-semibold">{lines.filter((l) => l.retake).length}</dd></div>
          </dl>

          <section aria-labelledby="listen-h" className="mt-10 max-w-3xl">
            <h2 id="listen-h" className="eyebrow text-faint">The whole track</h2>
            <audio controls preload="none" src={fileUrl(p.id, "audio/narration.wav")} className="mt-3 w-full" />
          </section>

          <section aria-labelledby="lines-h" className="mt-12">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <h2 id="lines-h" className="text-lg font-semibold">Lines</h2>
                <p className="mt-1 max-w-2xl text-sm text-muted">The check hears each take with a speech model and compares it to your words. It often misspells names (Inés comes back as "Enez"), so listen before retaking. Adjust changes a line's energy or puts a voice effect on it.</p>
              </div>
              {bad.length > 0 && (
                <label className="flex items-center gap-2 text-sm text-muted">
                  <input type="checkbox" checked={onlyCheck} onChange={(e) => setOnlyCheck(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
                  Only the {bad.length} to check
                </label>
              )}
            </div>
            <audio ref={audio} onEnded={() => setPlaying(null)} onPause={() => setPlaying(null)} className="hidden" />
            <ol className="mt-6 divide-y divide-hairline border-y border-hairline">
              {shown.map((l) => {
                const q = QUALITY[l.quality.status];
                const isOpen = open === l.id;
                return (
                  <li key={l.id} className={`grid grid-cols-[auto_1fr_auto] items-start gap-x-4 gap-y-1 py-3 transition-colors duration-150 sm:grid-cols-[3.5rem_auto_1fr_5.5rem_auto] ${isOpen ? "bg-raised" : ""}`}>
                    <span className="tabular pt-1 text-sm font-semibold">{l.id}</span>
                    <button type="button" onClick={() => play(l.file, l.id)} aria-label={`${playing === l.id ? "Pause" : "Play"} ${l.id}`} className={`${button.quiet} !size-9 !p-0`}>
                      {playing === l.id ? <Pause aria-hidden size={16} /> : <Play aria-hidden size={16} />}
                    </button>
                    <div className="min-w-0">
                      <p className="text-[0.9375rem]">{l.text}</p>
                      {l.quality.status !== "ok" && <p className="mt-1 text-xs text-muted">{l.quality.issues[0]}{l.quality.heard ? <span className="text-faint"> · heard "{l.quality.heard.toLowerCase()}"</span> : null}</p>}
                      {l.fx && <p className="eyebrow mt-1 text-[0.625rem] text-faint">{l.fx.replaceAll("_", " ")} voice</p>}
                    </div>
                    <span className="col-start-3 row-start-2 text-xs sm:col-start-4 sm:row-start-1 sm:pt-1">
                      <span className={`font-semibold ${q.tone}`}>{q.word}</span>
                      <span className="tabular block text-faint">{l.duration.toFixed(1)} s · energy {l.energy}</span>
                    </span>
                    <div className="col-start-3 row-start-2 flex justify-self-end sm:col-start-5 sm:row-start-1">
                      <button type="button" disabled={busy} onClick={() => act(`/projects/${p.id}/voice`, { line: l.id })} title={l.stock ? "Stock voices read a line almost the same way each take; change its energy to change the pace" : undefined} className={button.quiet}>
                        <RotateCcw aria-hidden size={14} />
                        Retake{l.retake?.seed !== undefined ? " again" : ""}
                      </button>
                      <button type="button" onClick={() => setOpen(isOpen ? null : l.id)} aria-expanded={isOpen} aria-controls={`adjust-${l.id}`} className={`${button.quiet} ${isOpen ? "!text-text" : ""}`}>
                        <SlidersHorizontal aria-hidden size={14} />
                        Adjust
                      </button>
                    </div>
                    {isOpen && <LineAdjust key={`${l.id}-${l.energy}`} id={`adjust-${l.id}`} line={l} busy={busy} onEnergy={(energy) => act(`/projects/${p.id}/voice`, { line: l.id, energy })} onFx={(fx) => act(`/projects/${p.id}/voice`, { line: l.id, fx })} />}
                  </li>
                );
              })}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}

type VoiceLine = NonNullable<VoiceState["voice"]>["lines"][number];

/** A line's controls, under the line: its energy (re-voices only this line, same seed) and its voice effect (rebuilds the track, nothing re-voiced). */
function LineAdjust({ id, line, busy, onEnergy, onFx }: { id: string; line: VoiceLine; busy: boolean; onEnergy: (n: number) => void; onFx: (fx: string) => void }) {
  const [energy, setEnergy] = useState(line.energy);
  const changed = energy !== line.energy;
  return (
    <div id={id} className="col-span-full mt-2 grid gap-x-10 gap-y-5 pb-2 sm:col-start-3 sm:col-end-6 md:grid-cols-[auto_1fr]">
      <div>
        <p className="mb-1.5 text-xs font-semibold text-muted">Energy</p>
        <div className="flex flex-wrap items-center gap-3">
          <Pips value={energy} onChange={setEnergy} label={`Energy of ${line.id}`} />
          {changed && (
            <Fragment>
              <button type="button" disabled={busy} onClick={() => onEnergy(energy)} className={`${button.secondary} !h-8`}>
                Re-voice at {energy}
              </button>
              <button type="button" onClick={() => setEnergy(line.energy)} className={`${button.quiet} !h-8`}>
                Undo
              </button>
            </Fragment>
          )}
        </div>
        <p className="mt-2 max-w-xs text-xs text-faint">{line.stock ? "With a stock voice, energy sets the pace: 1 reads slower, 5 faster." : "Higher reads with more drama; above 4 the voice can start to garble."} Only this line is voiced again.</p>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-semibold text-muted">Voice effect</p>
        <FxChoice label={`Voice effect on ${line.id}`} current={line.fx ?? undefined} busy={busy} onPick={(fx) => onFx(fx)} />
        {line.wordFx > 0 && <p className="mt-1 text-xs text-faint">{line.wordFx} word{line.wordFx > 1 ? "s" : ""} in this line carry their own effect; change those in the editor.</p>}
      </div>
    </div>
  );
}
