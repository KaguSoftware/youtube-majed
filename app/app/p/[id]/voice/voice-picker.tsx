"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, Pause, Play } from "lucide-react";
import { call, fileUrl, VoiceChoice, VoicePreview, VoicesList, type VoiceOption } from "@/lib/api";

const GROUPS: { kind: VoiceOption["kind"]; title: string; hint?: string }[] = [
  { kind: "builtin", title: "Chatterbox" },
  { kind: "stock", title: "Stock voices", hint: "Kokoro, best rated first. Energy reads them a little slower or faster." },
];

/** A recording cloned from the terminal (pnpm voice --reference) is not on offer here, but can still be the pick or the track. */
const labelOf = (id: string | null | undefined, options: VoiceOption[] | null) => options?.find((o) => o.id === id) ?? (id?.startsWith("clip:") ? { label: "Cloned recording", detail: "from the terminal" } : undefined);

/**
 * The narrator for this project: the studio voice or a stock voice. Picking saves at once and changes
 * nothing else; the next voice run reads with it. Each voice can be heard first, reading the
 * project's own opening line.
 */
export function VoicePicker({ projectId, trackKey, busy, onChange }: { projectId: string; trackKey: string; busy: boolean; onChange: () => void }) {
  const [options, setOptions] = useState<VoiceOption[] | null>(null);
  const [state, setState] = useState<VoiceChoice | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  const load = useCallback(async () => {
    try {
      const [list, c] = await Promise.all([call("/voices", VoicesList), call(`/projects/${projectId}/voice/choice`, VoiceChoice)]);
      setOptions(list.voices);
      setState(c);
      setOpen((o) => o || !c.voiced); // a project not voiced yet opens on the choice
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);
  useEffect(() => void load(), [load, trackKey]);

  const picked = labelOf(state?.picked, options);
  const pending = Boolean(state?.voiced && state.picked !== state.voiced);

  async function pick(id: string) {
    if (!state || id === state.picked) return;
    setError(null);
    const before = state;
    setState({ ...state, picked: id });
    try {
      await call(`/projects/${projectId}/voice/choice`, VoiceChoice.pick({}).loose(), { body: { voice: id } });
      onChange();
    } catch (e) {
      setState(before);
      setError((e as Error).message);
    }
  }

  function play(id: string, file: string) {
    const el = audio.current;
    if (!el) return;
    el.src = fileUrl(projectId, file);
    void el.play();
    setPlaying(id);
  }

  async function preview(id: string) {
    const el = audio.current;
    if (playing === id) {
      el?.pause();
      return setPlaying(null);
    }
    el?.pause();
    if (previews[id]) return play(id, previews[id]);
    setError(null);
    setReading(id);
    try {
      const p = await call(`/projects/${projectId}/voice/preview`, VoicePreview, { body: { voice: id } });
      setPreviews((m) => ({ ...m, [id]: p.file }));
      setPreviewText(p.text);
      play(id, p.file);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(null);
    }
  }

  return (
    <section aria-labelledby="voices-h" className="mt-10 max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 id="voices-h" className="eyebrow text-faint">Narrator</h2>
          <p className="mt-1 text-lg font-semibold text-text">
            {picked ? picked.label : options ? "Studio voice" : "…"}
            {picked && <span className="ml-3 text-sm font-normal text-muted">{picked.detail}</span>}
          </p>
        </div>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="voices-list" className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-semibold text-muted transition-colors duration-150 hover:bg-raised hover:text-text">
          {open ? "Done" : "Change the voice"}
          <ChevronDown aria-hidden size={15} className={`transition-transform duration-200 ease-out-quart ${open ? "rotate-180" : ""}`} />
        </button>
      </div>

      {pending && (
        <p className="mt-3 max-w-2xl text-sm text-caution">
          The track is still in {labelOf(state!.voiced, options)?.label ?? "another voice"}. Voice the script to hear every line in {picked?.label ?? "the new voice"}; takes are kept per voice, so switching back is instant.
        </p>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      <audio ref={audio} onEnded={() => setPlaying(null)} onPause={() => setPlaying(null)} className="hidden" />

      {open && options && state && (
        <div id="voices-list" className="mt-6">
          <fieldset disabled={busy} className="space-y-7 disabled:opacity-60">
            <legend className="sr-only">Pick the narrator</legend>
            {GROUPS.map((g) => {
              const list = options.filter((o) => o.kind === g.kind);
              if (!list.length) return null;
              return (
                <div key={g.kind}>
                  <h3 className="mb-2.5 flex flex-wrap items-baseline gap-x-3 text-xs font-semibold text-muted">
                    {g.title}
                    {g.hint && <span className="font-normal text-faint">{g.hint}</span>}
                  </h3>
                  <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                    {list.map((o) => (
                      <VoiceRow key={o.id} o={o} checked={o.id === state.picked} inTrack={o.id === state.voiced} reading={reading === o.id} playing={playing === o.id} onPick={() => void pick(o.id)} onPreview={() => void preview(o.id)} />
                    ))}
                  </ul>
                </div>
              );
            })}
          </fieldset>
          <p className="mt-6 max-w-3xl text-xs text-faint">
            {previewText ? (
              <>
                Previews read your line: <span className="text-muted">“{previewText}”</span>
              </>
            ) : (
              "Press play on a voice to hear it read your opening line. The first listen takes a few seconds."
            )}
          </p>
        </div>
      )}
    </section>
  );
}

function VoiceRow({ o, checked, inTrack, reading, playing, onPick, onPreview }: { o: VoiceOption; checked: boolean; inTrack: boolean; reading: boolean; playing: boolean; onPick: () => void; onPreview: () => void }) {
  return (
    <li className={`flex h-14 items-center gap-1 rounded-md pr-1.5 ring-1 ring-inset transition-colors duration-150 ${checked ? "bg-lifted ring-text" : "ring-hairline hover:bg-raised"}`}>
      <label className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 pl-3.5 has-[:focus-visible]:rounded-md has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent">
        <input type="radio" name="narrator" value={o.id} checked={checked} onChange={onPick} className="sr-only" />
        <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded-full ring-1 ring-inset ${checked ? "ring-text" : "ring-edge"}`}>
          {checked && <span className="size-2 rounded-full bg-text" />}
        </span>
        <span className="min-w-0">
          <span className="flex items-baseline gap-2">
            <span className="truncate text-sm font-semibold text-text">{o.label}</span>
            {inTrack && <span className="eyebrow shrink-0 text-[0.625rem] text-faint">in the track</span>}
          </span>
          <span className="block truncate text-xs text-muted">{o.note ? `${o.detail}, ${o.note}` : o.detail}</span>
        </span>
      </label>
      <button type="button" onClick={onPreview} aria-label={`${playing ? "Stop" : "Hear"} ${o.label}`} className="grid size-9 shrink-0 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-raised hover:text-text">
        {reading ? <Loader2 aria-hidden size={15} className="animate-spin motion-reduce:animate-none" /> : playing ? <Pause aria-hidden size={15} /> : <Play aria-hidden size={15} />}
      </button>
    </li>
  );
}
