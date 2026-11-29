"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { JobProgress } from "@/components/job-progress";
import { button, field } from "@/components/ui";
import { call, JobResponse, PromptsState, type Job, type PromptsEntry } from "@/lib/api";

type Item = PromptsEntry["items"][number];
const Decided = z.object({ entry: z.unknown() }).loose();

const STATUS: Record<PromptsEntry["status"], { word: string; tone: string }> = {
  proposed: { word: "Waiting for you", tone: "text-accent" },
  accepted: { word: "Accepted", tone: "text-ok" },
  partly: { word: "Partly accepted", tone: "text-ok" },
  rejected: { word: "Rejected", tone: "text-muted" },
  stale: { word: "Replaced", tone: "text-faint" },
};

/** Words of `a` and `b` marked kept, cut or added (longest common subsequence; lines are short). */
export function wordDiff(a: string, b: string): { text: string; kind: "same" | "cut" | "add" }[] {
  const x = a.split(/(\s+)/).filter(Boolean);
  const y = b.split(/(\s+)/).filter(Boolean);
  const dp = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: { text: string; kind: "same" | "cut" | "add" }[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) out.push({ text: x[i++]!, kind: "same" }), j++;
    else if (j < y.length && (i >= x.length || dp[i]![j + 1]! >= dp[i + 1]![j]!)) out.push({ text: y[j++]!, kind: "add" });
    else out.push({ text: x[i++]!, kind: "cut" });
  }
  return out;
}

function Diff({ before, after }: { before: string; after: string }) {
  return (
    <p className="text-[0.9375rem] leading-relaxed">
      {wordDiff(before, after).map((w, k) =>
        w.kind === "same" ? (
          <span key={k} className="text-text">{w.text}</span>
        ) : w.kind === "cut" ? (
          <del key={k} className="text-faint decoration-danger/70">{w.text}</del>
        ) : (
          <ins key={k} className="rounded-sm bg-ok/15 text-text underline decoration-ok/70 underline-offset-[3px]">{w.text}</ins>
        ),
      )}
    </p>
  );
}

/**
 * The prompt box: one plain-words instruction to Claude, on the Script step
 * (lines) or on the scenes (Storyboard and Editor steps). Claude decides what
 * the instruction touches; a selection narrows it. The answer comes back as a
 * proposal with a visible diff, accepted all at once or item by item, and the
 * box says what accepting will redo (PRODUCT.md principles 3 and 4).
 */
export function PromptBox({
  projectId,
  scope,
  focus,
  focusLabel,
  onClearFocus,
  jobs,
  finishedId,
  onChanged,
  onJump,
  examples,
  blocked,
  prepare,
  seed,
}: {
  projectId: string;
  scope: "script" | "scenes";
  /** selected line or scene ids: the instruction is about these only */
  focus: string[];
  focusLabel?: string;
  onClearFocus?: () => void;
  /** the project's active jobs (the box shows its own) */
  jobs: Job[];
  /** changes when a job finishes, so the box reloads */
  finishedId: string | undefined;
  /** something landed: reload the page's data */
  onChanged: () => void | Promise<void>;
  /** go to these lines or scenes on the page */
  onJump?: (ids: string[]) => void;
  examples: string;
  /** why the box can't be used right now, if it can't */
  blocked?: string;
  /** runs before anything is sent (the script editor saves unsaved edits); false stops */
  prepare?: () => Promise<boolean>;
  /** text to put in the box (and focus), e.g. from a reviewer's finding */
  seed?: { text: string; nonce: number };
}) {
  const ids = { input: useId(), hint: useId() };
  const [entries, setEntries] = useState<PromptsEntry[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    try {
      setEntries((await call(`/projects/${projectId}/prompts`, PromptsState)).entries.filter((e) => e.scope === scope));
    } catch {
      /* the next job event retries */
    }
  }, [projectId, scope]);
  useEffect(() => void load(), [load, finishedId]);
  useEffect(() => {
    if (!seed) return;
    setText(seed.text);
    input.current?.focus();
  }, [seed]);

  const mine = jobs.filter((j) => (scope === "script" ? j.kind === "revise" : j.kind === "revisescenes") || j.kind === "promptapply");
  const working = mine.length > 0;
  const open = entries.find((e) => e.status === "proposed");
  const past = entries.filter((e) => e !== open);
  const decide = async (n: number, what: "accept" | "reject", items?: string[]) => {
    setBusy(true);
    setError(null);
    try {
      if (prepare && !(await prepare())) throw new Error("Your last edit couldn't be saved; fix that first.");
      await call(`/projects/${projectId}/prompts/${n}/${what}`, Decided, { body: items ? { items } : {} });
      await load();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  async function ask(e?: React.FormEvent) {
    e?.preventDefault();
    const direction = text.trim();
    if (direction.length < 3 || working || blocked) return;
    setBusy(true);
    setError(null);
    try {
      if (prepare && !(await prepare())) throw new Error("Your last edit couldn't be saved; fix that first.");
      await call(`/projects/${projectId}/prompts`, JobResponse, { body: { scope, direction, focus } });
      setText("");
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const what = scope === "script" ? "lines" : "scenes";
  return (
    <section aria-labelledby={`${ids.input}-h`} className="space-y-4">
      <form onSubmit={ask}>
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={`${ids.input}-h`} className="eyebrow text-faint">
            <label htmlFor={ids.input}>Direct Claude</label>
          </h2>
          {focus.length > 0 ? (
            <span className="tabular flex items-baseline gap-2 text-xs text-muted">
              Only {focusLabel ?? focus.join(", ")}
              {onClearFocus && (
                <button type="button" onClick={onClearFocus} className="text-faint underline-offset-2 hover:text-text hover:underline">
                  all {what}
                </button>
              )}
            </span>
          ) : (
            <span className="text-xs text-faint">Claude picks the {what}</span>
          )}
        </div>
        <textarea
          ref={input}
          id={ids.input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void ask();
          }}
          rows={2}
          disabled={Boolean(blocked)}
          placeholder={blocked ?? examples}
          aria-describedby={ids.hint}
          className={`${field} mt-2 min-h-[4.5rem] resize-y py-2 text-[0.9375rem] leading-snug`}
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p id={ids.hint} className="text-xs text-faint">
            {working ? "One instruction at a time; this one is still going." : "Nothing changes until you accept. ⌘↵ sends."}
          </p>
          <button type="submit" disabled={busy || working || Boolean(blocked) || text.trim().length < 3} className={`${button.primary} !h-9 shrink-0`}>
            Ask Claude
          </button>
        </div>
      </form>

      {working && <JobProgress jobs={mine} onCancel={(j) => void call(`/jobs/${j.id}/cancel`, JobResponse, { body: {} }).catch(() => {})} />}
      {error && <p role="alert" className="whitespace-pre-wrap text-sm text-danger">{error}</p>}

      {open && <Proposal entry={open} scope={scope} busy={busy || working} decide={decide} onJump={onJump} />}

      {past.length > 0 && (
        <div>
          <h3 className="eyebrow text-faint">Earlier</h3>
          <ol className="mt-2 space-y-2">
            {(showAll ? past : past.slice(0, 4)).map((e) => (
              <li key={e.n} className="text-sm">
                <p className="text-text">
                  <span className="tabular mr-1.5 text-faint">#{e.n}</span>“{e.direction}”
                </p>
                <p className="mt-0.5 text-xs">
                  <span className={STATUS[e.status].tone}>{STATUS[e.status].word}</span>
                  {e.result && <span className="text-muted"> · {e.result}</span>}
                </p>
              </li>
            ))}
          </ol>
          {past.length > 4 && (
            <button type="button" onClick={() => setShowAll((s) => !s)} className="mt-2 text-xs text-faint underline-offset-2 hover:text-text hover:underline">
              {showAll ? "Show fewer" : `Show all ${past.length}`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Proposal({ entry, scope, busy, decide, onJump }: { entry: PromptsEntry; scope: "script" | "scenes"; busy: boolean; decide: (n: number, what: "accept" | "reject", items?: string[]) => Promise<void>; onJump?: (ids: string[]) => void }) {
  const open = entry.items.filter((i) => i.status === "open");
  const counts = useMemo(() => {
    const c = { change: 0, add: 0, remove: 0 };
    for (const i of open) if (i.line) c[i.line.kind]++;
    return c;
  }, [open]);
  const summary =
    scope === "script"
      ? [counts.change && `${counts.change} changed`, counts.add && `${counts.add} new`, counts.remove && `${counts.remove} cut`].filter(Boolean).join(", ")
      : `${open.length} scene${open.length === 1 ? "" : "s"}`;
  return (
    <div role="region" aria-label={`Claude's proposal for “${entry.direction}”`} className="rounded-md bg-lifted px-4 py-3.5 ring-1 ring-inset ring-edge">
      <p className="text-xs text-muted">
        <span className="tabular text-faint">#{entry.n}</span> “{entry.direction}”
      </p>
      <p className="mt-1.5 text-sm text-text">{entry.note}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void decide(entry.n, "accept")} className={`${button.primary} !h-8 !px-3.5`}>
          Accept all{open.length > 1 ? ` ${open.length}` : ""}
        </button>
        <button type="button" disabled={busy} onClick={() => void decide(entry.n, "reject")} className={`${button.quiet} !h-8`}>
          Reject all
        </button>
        <span className="tabular text-xs text-faint">{summary}</span>
      </div>
      {entry.impact && <p className="mt-2 text-xs leading-snug text-muted">{entry.impact}</p>}
      <ol className="mt-3 divide-y divide-hairline border-t border-hairline">
        {entry.items.map((i) => (
          <ItemRow key={i.key} item={i} entry={entry} busy={busy} decide={decide} onJump={onJump} />
        ))}
      </ol>
    </div>
  );
}

function ItemRow({ item, entry, busy, decide, onJump }: { item: Item; entry: PromptsEntry; busy: boolean; decide: (n: number, what: "accept" | "reject", items?: string[]) => Promise<void>; onJump?: (ids: string[]) => void }) {
  const decided = item.status !== "open";
  const target = item.line ? [item.line.newId ?? item.line.id].filter(Boolean) : item.scene ? [item.scene.id] : [];
  const head = item.line
    ? item.line.kind === "change"
      ? `${item.line.id} changed`
      : item.line.kind === "remove"
        ? `${item.line.id} cut`
        : item.line.newId
          ? `${item.line.newId}, new`
          : `New line after ${item.line.id || "the start"}`
    : `${item.scene!.id} · ${item.scene!.lineIds.length > 1 ? `${item.scene!.lineIds[0]}–${item.scene!.lineIds.at(-1)}` : item.scene!.lineIds[0]}`;
  const l = item.line;
  return (
    <li className={`py-3 ${decided ? "opacity-60" : ""}`}>
      <div className="flex items-baseline justify-between gap-3">
        {onJump && target.length ? (
          <button type="button" onClick={() => onJump(target)} className="tabular text-xs font-semibold text-text underline-offset-2 hover:underline">
            {head}
          </button>
        ) : (
          <span className="tabular text-xs font-semibold text-text">{head}</span>
        )}
        {decided ? (
          <span className={`text-xs ${item.status === "accepted" ? "text-ok" : "text-muted"}`}>{item.status === "accepted" ? "✓ Accepted" : "Rejected"}</span>
        ) : (
          <span className="flex shrink-0 gap-1">
            <button type="button" disabled={busy} onClick={() => void decide(entry.n, "accept", [item.key])} className="rounded px-2 py-0.5 text-xs font-semibold text-text ring-1 ring-inset ring-edge hover:bg-raised disabled:opacity-50">
              Accept
            </button>
            <button type="button" disabled={busy} onClick={() => void decide(entry.n, "reject", [item.key])} className="rounded px-2 py-0.5 text-xs text-muted hover:bg-raised hover:text-text disabled:opacity-50">
              Reject
            </button>
          </span>
        )}
      </div>
      {l && (
        <div className="mt-1.5">
          {l.kind === "change" && l.before && l.after && <Diff before={l.before.text} after={l.after.text} />}
          {l.kind === "add" && l.after && <p className="text-[0.9375rem] leading-relaxed text-text"><span className="sr-only">New line: </span><ins className="rounded-sm bg-ok/15 underline decoration-ok/70 underline-offset-[3px]">{l.after.text}</ins></p>}
          {l.kind === "remove" && l.before && <p className="text-[0.9375rem] leading-relaxed"><span className="sr-only">Cut: </span><del className="text-faint decoration-danger/70">{l.before.text}</del></p>}
          {l.after && (!l.before || l.before.energy !== l.after.energy || l.before.delivery !== l.after.delivery) && (
            <p className="tabular mt-1 text-xs text-muted">
              {l.before && l.before.energy !== l.after.energy ? `energy ${l.before.energy} → ${l.after.energy}` : `energy ${l.after.energy}`}
              {l.after.delivery && (!l.before || l.before.delivery !== l.after.delivery) ? ` · ${l.after.delivery}` : ""}
            </p>
          )}
        </div>
      )}
      {item.scene && (
        <div className="mt-1.5 text-sm">
          <ul className="space-y-0.5">
            {item.scene.changes.map((c, k) => (
              <li key={k} className="text-text">{c}</li>
            ))}
          </ul>
          <details className="mt-1.5 text-xs">
            <summary className="cursor-pointer select-none text-faint hover:text-muted">Before and after</summary>
            <p className="mt-1 text-muted"><span className="eyebrow mr-1.5 text-faint">Was</span>{item.scene.before}</p>
            <p className="mt-0.5 text-text"><span className="eyebrow mr-1.5 text-faint">Now</span>{item.scene.after}</p>
          </details>
          {item.scene.flags.length > 0 && <p className="mt-1 text-xs text-caution">! {item.scene.flags.join("; ")}</p>}
        </div>
      )}
    </li>
  );
}
