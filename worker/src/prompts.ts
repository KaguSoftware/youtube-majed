/**
 * The prompt box (Script, Storyboard and Editor steps): Majed steers in plain
 * words ("make it feel more tense", "the ending should hit harder", "make
 * scene 4 bigger") and Claude decides which lines or scenes that touches. A
 * selection narrows it. Nothing changes until he accepts (PRODUCT.md
 * principle 4): every answer is a proposal in projects/<id>/prompts.json,
 * accepted all at once or item by item.
 *
 *   script   step "revise" (write-story-revise): changed, added and removed lines.
 *            Accepting an unlocked script edits the narration. A locked one:
 *            - no voice yet: the narration and script.json are rewritten;
 *            - voiced, no scenes: the same, and the Voice step re-voices only
 *              the changed lines;
 *            - with scenes: through the edit engine (src/edit.ts), so only the
 *              changed lines are voiced again and only their segments drawn.
 *   scenes   step "revisescenes" (edit-scenes): new pictures for some scenes,
 *            same ids and lines, catalogue ids only, through the storyboard
 *            step's checks and the variety guard (src/edit-claude.ts).
 *            Accepting commits them with the edit engine; the preview, if
 *            there is one, redraws only those segments.
 */
import { projectPaths, readJson, storyboardPaths, writeJson, storyPaths } from "@studio/project";
import {
  PromptLog,
  NarrationFile,
  allLines,
  narrationToScript,
  type EditOpIn,
  type PromptEntry,
  type PromptItem,
  type ReviseChange,
  type Scene,
  type ScriptLine,
} from "@studio/schema";
import { existsSync, writeFileSync } from "node:fs";
import { callStep } from "./call";
import { applyEdit, EditError } from "./edit";
import { applyOps } from "./edit-ops";
import { base, body, common, ctxFor, guard, normalise } from "./edit-claude";
import { readPreviewRecord, renderPreview } from "./render";
import { checkWith, factsForRewrite, need, planForClaude } from "./review";
import { StoryError, briefForClaude, type RunOpts } from "./story";
import { typicalDurationMs } from "./usage";
import type { JobProgress } from "./queue";

const now = () => new Date().toISOString();

export class PromptError extends Error {
  override name = "PromptError";
  readonly status = 409;
}

// ---------------------------------------------------------------- the log

export const readPrompts = (id: string): PromptLog => readJson(storyPaths(id).prompts, PromptLog) ?? { version: 1, entries: [] };
const writePrompts = (id: string, log: PromptLog) => writeJson(storyPaths(id).prompts, log);

function entryOf(id: string, n: number): { log: PromptLog; entry: PromptEntry } {
  const log = readPrompts(id);
  const entry = log.entries.find((e) => e.n === n);
  if (!entry) throw new PromptError(`there is no instruction #${n}`);
  return { log, entry };
}

/** A new proposal; earlier open proposals of the same scope are replaced by it. */
function addEntry(id: string, e: Omit<PromptEntry, "n" | "at" | "decidedAt" | "result" | "status">): PromptEntry {
  const log = readPrompts(id);
  const n = Math.max(0, ...log.entries.map((x) => x.n)) + 1;
  const at = now();
  for (const old of log.entries) if (old.scope === e.scope && old.status === "proposed") Object.assign(old, { status: "stale", result: `Replaced by #${n} before it was decided.`, decidedAt: at });
  const entry: PromptEntry = { ...e, n, at, status: "proposed", result: "", decidedAt: null };
  writePrompts(id, { version: 1, entries: [...log.entries, entry] });
  return entry;
}

function settle(entry: PromptEntry): void {
  const open = entry.items.filter((i) => i.status === "open").length;
  if (open) return;
  const ok = entry.items.filter((i) => i.status === "accepted").length;
  entry.status = ok === entry.items.length ? "accepted" : ok === 0 ? "rejected" : "partly";
  entry.decidedAt = now();
}

// ---------------------------------------------------------------- what accepting does

export type ApplyMode = "direct" | "relock" | "edit";

/** How accepting a script proposal lands: in the editable narration, by rewriting the locked script, or through the edit engine. */
export function scriptMode(id: string): ApplyMode {
  const { narration } = need(id);
  if (!narration.lockedAt) return "direct";
  return existsSync(storyboardPaths(id).scenes) && existsSync(projectPaths(id).voiceJson) ? "edit" : "relock";
}

/** One plain sentence on what accepting a proposal will redo, for the box. */
export function impactOf(id: string, entry: PromptEntry): string {
  const open = entry.items.filter((i) => i.status === "open");
  if (entry.scope === "scenes") {
    const preview = readPreviewRecord(id) ? " The preview redraws only those scenes; the rest of the video is kept." : "";
    return `Accepting commits ${open.length} new picture${open.length === 1 ? "" : "s"} as a version you can roll back.${preview}`;
  }
  const voiced = open.filter((i) => i.line && (i.line.kind === "add" || (i.line.kind === "change" && (i.line.before?.text !== i.line.after?.text || i.line.before?.energy !== i.line.after?.energy)))).length;
  let mode: ApplyMode;
  try {
    mode = scriptMode(id);
  } catch {
    return "";
  }
  if (mode === "direct") return "Accepting changes your script; nothing else is redone until you lock it.";
  if (mode === "relock") {
    const isVoiced = existsSync(projectPaths(id).voiceJson);
    return `The script stays locked: accepting rewrites it${isVoiced && voiced ? `, and the Voice step then re-voices only the ${voiced} changed line${voiced === 1 ? "" : "s"}` : ""}.`;
  }
  const preview = readPreviewRecord(id) ? " and the preview redraws only the scenes they sit in" : "";
  return `Accepting goes through the editor as a new version: ${voiced ? `${voiced} line${voiced === 1 ? " is" : "s are"} voiced again` : "no line is voiced again"}${preview}. Everything else is kept.`;
}

// ---------------------------------------------------------------- script: propose

type LineFields = Pick<ScriptLine, "text" | "energy" | "delivery" | "beats">;

/** The narration with some proposal items applied (in order). New lines get the next free number in their loop. */
export function applyLineItems(n: NarrationFile, items: readonly PromptItem[]): { narration: NarrationFile; newIds: Map<string, string> } {
  const loops = n.loops.map((l) => ({ ...l, lines: [...l.lines] }));
  const order = allLines(n).map((l) => l.id);
  const newIds = new Map<string, string>();
  const lastAfter = new Map<string, string>(); // anchor -> the id of the line last added after it
  const find = (lineId: string) => {
    for (const loop of loops) {
      const k = loop.lines.findIndex((l) => l.id === lineId);
      if (k >= 0) return { loop, k };
    }
    return undefined;
  };
  for (const item of items) {
    const c = item.line;
    if (!c) continue;
    if (c.kind === "change") {
      const at = find(c.id);
      if (!at) throw new PromptError(`${c.id} is no longer in the script`);
      at.loop.lines[at.k] = { ...at.loop.lines[at.k]!, text: c.after!.text, energy: c.after!.energy, delivery: c.after!.delivery, beats: c.beats };
    } else if (c.kind === "remove") {
      const at = find(c.id);
      if (!at) throw new PromptError(`${c.id} is no longer in the script`);
      at.loop.lines.splice(at.k, 1);
    } else {
      // after the last line added after the same anchor, else the anchor, else the nearest earlier line still there
      let anchor = lastAfter.get(c.id) ?? c.id;
      let at = anchor ? find(anchor) : undefined;
      for (let i = order.indexOf(c.id) - 1; !at && anchor && i >= 0; i--) at = find((anchor = order[i]!));
      const loop = at?.loop ?? loops[0]!;
      const k = at ? at.k + 1 : 0;
      const num = Math.max(0, ...loops.flatMap((l) => l.lines).filter((l) => l.id.startsWith(`${loop.id}.`)).map((l) => Number(l.id.split(".")[1]))) + 1;
      const id = `${loop.id}.${num}`;
      loop.lines.splice(k, 0, { id, text: c.after!.text, energy: c.after!.energy, delivery: c.after!.delivery, beats: c.beats, plants: [], payoffs: [], locked: false, sources: [] });
      newIds.set(item.key, id);
      lastAfter.set(c.id, id);
    }
  }
  return { narration: NarrationFile.parse({ ...n, loops: loops.filter((l) => l.lines.length) }), newIds };
}

/** Claude's changes as proposal items, dropping any that change nothing. */
function lineItems(n: NarrationFile, changes: readonly ReviseChange[]): PromptItem[] {
  const by = new Map(allLines(n).map((l) => [l.id, l]));
  const state = (l: LineFields) => ({ text: l.text.trim(), energy: l.energy, delivery: l.delivery });
  const items: PromptItem[] = [];
  for (const c of changes) {
    const before = by.get(c.line);
    const after = c.kind === "remove" ? null : state(c);
    if (c.kind === "change" && before && after && after.text === before.text && after.energy === before.energy && after.delivery === before.delivery && c.beats.join() === before.beats.join()) continue;
    items.push({ key: `c${items.length + 1}`, status: "open", scene: null, line: { kind: c.kind, id: c.line, before: c.kind === "add" || !before ? null : state(before), after, beats: c.kind === "remove" ? [] : c.beats, newId: null } });
  }
  return items;
}

export async function reviseScript(id: string, direction: string, focus: string[], o: RunOpts = {}): Promise<PromptEntry> {
  const plan = need(id);
  const { brief, narration } = plan;
  const lines = allLines(narration);
  const by = new Map(lines.map((l) => [l.id, l]));
  const unknown = focus.filter((f) => !by.has(f));
  if (unknown.length) throw new PromptError(`there is no line ${unknown.join(", ")}`);
  // the script as Claude sees it: a line it may not touch is locked; a locked script as a whole can still change (through the edit engine)
  const view = { loops: narration.loops.map((l) => ({ id: l.id, lines: l.lines.map(({ sources: _s, ...rest }) => rest) })) };
  const input = { brief: briefForClaude(brief), ...planForClaude(plan), narration: view, factcheck: factsForRewrite(id), focus, direction };
  const order = lines.map((l) => l.id);
  const allowedAdd = new Set(focus.length ? [...focus, order[order.indexOf(focus[0]!) - 1] ?? ""] : ["", ...order]);
  const key = (f: { code: string; loopId?: string; lineIds: string[] }) => `${f.code}|${f.loopId ?? ""}|${f.lineIds.join(",")}`;
  const before = new Set(checkWith(plan, narration).findings.filter((f) => f.level === "error").map(key));
  const breaks = (changes: readonly ReviseChange[]) => {
    try {
      const after = applyLineItems(narration, lineItems(narration, changes)).narration;
      return checkWith(plan, after).findings.filter((f) => f.level === "error" && !before.has(key(f))).map((f) => `loop checker: ${f.message}`);
    } catch (e) {
      return [(e as Error).message];
    }
  };

  o.progress?.({ step: "revise", phase: "start", estimateMs: typicalDurationMs("revise") ?? typicalDurationMs("rewrite") });
  const out = await callStep({
    project: id,
    step: "revise",
    input,
    signal: o.signal,
    onAttempt: (attempt) => o.progress?.({ step: "revise", phase: "attempt", attempt }),
    check: (r) => {
      const errors: string[] = [];
      const seen = new Set<string>();
      r.changes.forEach((c, i) => {
        const at = `changes[${i}]`;
        if (c.kind === "add") {
          if (c.line && !by.has(c.line)) errors.push(`${at}: there is no line "${c.line}" to add after`);
          else if (!allowedAdd.has(c.line)) errors.push(`${at}: the instruction is about ${focus.join(", ")}; add lines only next to those`);
        } else {
          const l = by.get(c.line);
          if (!l) errors.push(`${at}: there is no line "${c.line}"`);
          else if (l.locked) errors.push(`${at}: ${c.line} is locked; never change or remove a locked line`);
          else if (focus.length && !focus.includes(c.line)) errors.push(`${at}: the instruction is about ${focus.join(", ")} only; ${c.line} is outside it`);
          if (seen.has(c.line)) errors.push(`${at}: ${c.line} is changed or removed twice`);
          seen.add(c.line);
        }
        if (c.kind !== "remove" && !c.text.trim()) errors.push(`${at}: a ${c.kind} needs the line's text`);
      });
      if (!lineItems(narration, r.changes).length) errors.push("changes: nothing would change; return the lines you change, add or remove");
      return errors;
    },
    softCheck: (r) => breaks(r.changes),
  });
  o.progress?.({ step: "revise", phase: "done" });
  const items = lineItems(narration, out.changes);
  const warnings = breaks(out.changes).map((w) => w.replace(/^loop checker: /, ""));
  return addEntry(id, { scope: "script", direction, focus, note: warnings.length ? `${out.note} Breaks a check if accepted: ${warnings.join(" ")}` : out.note, items, base: narration.updatedAt });
}

// ---------------------------------------------------------------- scenes: propose

const nice = (s: string | undefined) => (s ?? "").replaceAll("_", " ");

/** A scene in one line of plain words: where, the look, who does what, the camera. */
export function describeScene(s: Pick<Scene, "bg" | "grade" | "chars" | "props" | "camera" | "transitionIn" | "weather" | "framing">, names: Record<string, string> = {}): string {
  const who = (s.chars ?? []).map((c) => `${names[c.id] ?? c.id} ${nice(c.action)}${c.expr ? `, ${nice(c.expr)}` : ""}`).join("; ");
  return [nice(s.bg), `${nice(s.grade)} light`, s.weather ? nice(s.weather) : "", who, (s.props ?? []).length ? `with ${(s.props ?? []).map((p) => nice(p.id)).join(", ")}` : "", s.framing ? nice(s.framing) : "", `${nice(s.camera)} camera`, `${nice(s.transitionIn)} in`].filter(Boolean).join(" · ");
}

/** What differs between two pictures of a scene, one readable line per field. */
export function sceneChanges(a: Scene, b: Omit<Scene, "id">, names: Record<string, string> = {}): string[] {
  const out: string[] = [];
  const field = (label: string, x: unknown, y: unknown) => {
    if (JSON.stringify(x ?? null) !== JSON.stringify(y ?? null)) out.push(`${label}: ${nice(String(x ?? "none"))} → ${nice(String(y ?? "none"))}`);
  };
  field("place", a.bg, b.bg);
  field("light", a.grade, b.grade);
  field("camera", a.camera, b.camera);
  field("transition", a.transitionIn, b.transitionIn);
  field("weather", a.weather, b.weather);
  field("framing", a.framing, b.framing);
  field("captions", a.caption, b.caption);
  const ids = [...new Set([...a.chars.map((c) => c.id), ...b.chars.map((c) => c.id)])];
  for (const cid of ids) {
    const x = a.chars.find((c) => c.id === cid);
    const y = b.chars.find((c) => c.id === cid);
    const name = names[cid] ?? cid;
    if (!x) out.push(`${name} comes in: ${nice(y!.action)}, ${nice(y!.expr)}`);
    else if (!y) out.push(`${name} leaves the scene`);
    else {
      const parts = [x.action !== y.action ? `${nice(x.action)} → ${nice(y.action)}` : "", x.expr !== y.expr ? `${nice(x.expr)} → ${nice(y.expr)}` : "", x.pos !== y.pos ? `${nice(x.pos)} → ${nice(y.pos)}` : ""].filter(Boolean);
      if (parts.length) out.push(`${name}: ${parts.join(", ")}`);
    }
  }
  field("props", (a.props ?? []).map((p) => p.id).join(", ") || "none", (b.props ?? []).map((p) => p.id).join(", ") || "none");
  field("overlays", (a.overlays ?? []).map((p) => p.style).join(", ") || "none", (b.overlays ?? []).map((p) => p.style).join(", ") || "none");
  field("sounds", (a.sfx ?? []).map((x) => x.tag).join(", ") || "none", (b.sfx ?? []).map((x) => x.tag).join(", ") || "none");
  return out;
}

export async function reviseScenes(id: string, direction: string, focus: string[], o: RunOpts = {}): Promise<PromptEntry> {
  if (!existsSync(storyboardPaths(id).scenes)) throw new PromptError("plan the storyboard first");
  const b = base(id);
  const scenes = b.draft.scenes.scenes;
  const known = new Map(scenes.map((s) => [s.id, s]));
  const unknown = focus.filter((f) => !known.has(f));
  if (unknown.length) throw new PromptError(`there is no scene ${unknown.join(", ")}`);
  const names = Object.fromEntries(Object.entries(b.draft.scenes.cast).map(([k, v]) => [k, v.name]));
  const beats = new Map((b.draft.narration?.loops.flatMap((l) => l.lines) ?? []).map((l) => [l.id, l.beats]));
  const input = {
    ...common(b),
    scenes,
    lines: b.draft.script.lines.map((l) => {
      const t = b.times.get(l.id);
      return { id: l.id, text: l.text, energy: l.energy, seconds: t ? Math.round((t.end - t.start) * 10) / 10 : null, beats: beats.get(l.id) ?? [] };
    }),
    focus,
    direction,
  };
  o.progress?.({ step: "revisescenes", phase: "start", estimateMs: typicalDurationMs("revisescenes") ?? typicalDurationMs("fixscenes") });
  const out = await callStep({
    project: id,
    step: "revisescenes",
    input,
    signal: o.signal,
    onAttempt: (attempt) => o.progress?.({ step: "revisescenes", phase: "attempt", attempt }),
    check: (r) => {
      const errors: string[] = [];
      const seen = new Set<string>();
      for (const x of r.scenes) {
        const s = known.get(x.sceneId);
        if (!s) errors.push(`there is no scene ${x.sceneId}`);
        else if (x.scene.lineIds.join() !== s.lineIds.join()) errors.push(`${x.sceneId} must keep its lines ${s.lineIds.join(", ")}`);
        if (focus.length && !focus.includes(x.sceneId)) errors.push(`the instruction is about ${focus.join(", ")} only; ${x.sceneId} is outside it`);
        if (seen.has(x.sceneId)) errors.push(`${x.sceneId} is returned twice`);
        seen.add(x.sceneId);
      }
      return errors;
    },
  });
  o.progress?.({ step: "revisescenes", phase: "done" });

  const ctx = ctxFor(b.draft);
  const ops: { op: EditOpIn & { scene: string; with: Omit<Scene, "id" | "lineIds"> }; flags: string[] }[] = [];
  const dropped: string[] = [];
  const guarded: string[] = [];
  for (const x of out.scenes) {
    const n = normalise(x.scene, x.scene.lineIds, ctx, b.headfakes);
    if (!n.shot || n.problems.length) {
      dropped.push(`${x.sceneId} (${n.problems.join("; ")})`);
      continue;
    }
    ops.push({ op: { op: "scene.replace", scene: x.sceneId, with: body(n.shot) }, flags: n.flags });
  }
  if (ops.length) {
    const { draft: after } = applyOps(b.draft, ops.map((x) => x.op) as never, { sfxTags: Object.keys(ctx.sfx) });
    const g = guard(id, after, ops.map((x) => x.op.scene), (l) => b.times.get(l)?.start ?? 0, b.headfakes);
    for (const x of ops) {
      const r = g.get(x.op.scene);
      if (r) {
        // say it plainly when code overrode Claude's camera, since Claude's note still names its own choice
        if (r.camera !== x.op.with.camera) guarded.push(`${x.op.scene} keeps the ${nice(r.camera)} camera, not Claude's ${nice(x.op.with.camera)}: the variety guard found that picture in a recent video`);
        x.op.with.camera = r.camera as Scene["camera"];
        x.flags.push(...r.flags);
      }
    }
  }
  const items: PromptItem[] = [];
  for (const x of ops) {
    const old = known.get(x.op.scene)!;
    const next = { ...x.op.with, lineIds: old.lineIds };
    const changes = sceneChanges(old, next, names);
    if (!changes.length) continue;
    items.push({ key: `c${items.length + 1}`, status: "open", line: null, scene: { id: old.id, lineIds: old.lineIds, before: describeScene(old, names), after: describeScene(next, names), changes, flags: x.flags, op: x.op } });
  }
  if (!items.length) throw new PromptError(dropped.length ? `none of Claude's scenes could be made valid: ${dropped.join(", ")}. Try other words.` : "Claude's answer changes no scene. Try saying what should look different.");
  const note = [out.note, guarded.length ? `Changed by code: ${guarded.join("; ")}.` : "", dropped.length ? `Left out, because code could not make them valid: ${dropped.join(", ")}.` : ""].filter(Boolean).join(" ");
  return addEntry(id, { scope: "scenes", direction, focus, note, items, base: String(b.head.n) });
}

// ---------------------------------------------------------------- decide

function pickItems(entry: PromptEntry, keys: string[] | undefined): PromptItem[] {
  if (entry.status !== "proposed") throw new PromptError(`instruction #${entry.n} is already ${entry.status}`);
  const open = entry.items.filter((i) => i.status === "open");
  const chosen = keys ? open.filter((i) => keys.includes(i.key)) : open;
  if (!chosen.length) throw new PromptError("nothing open to decide");
  return chosen;
}

/** Items whose line changed since the proposal was made: refused, so nothing lands on a line Majed has rewritten meanwhile. */
function staleLines(n: NarrationFile, items: readonly PromptItem[]): string[] {
  const by = new Map(allLines(n).map((l) => [l.id, l]));
  return items.flatMap((i) => {
    const c = i.line!;
    if (c.kind === "add") return []; // a missing anchor falls back to the line before it
    const l = by.get(c.id);
    return !l || l.text !== c.before?.text || l.energy !== c.before?.energy || l.delivery !== c.before?.delivery ? [c.id] : [];
  });
}

export function rejectPrompt(id: string, n: number, keys?: string[]): PromptEntry {
  const { log, entry } = entryOf(id, n);
  for (const i of pickItems(entry, keys)) i.status = "rejected";
  settle(entry);
  writePrompts(id, log);
  return entry;
}

/**
 * Accepts items of a proposal. A script proposal on an unlocked script, or a
 * locked one with no scenes yet, lands at once; anything else needs the edit
 * engine and returns `{ job: true }` so the caller queues `applyPromptJob`.
 */
export function acceptPrompt(id: string, n: number, keys?: string[]): { entry: PromptEntry; needsJob: boolean } {
  const { log, entry } = entryOf(id, n);
  const items = pickItems(entry, keys);
  if (entry.scope === "scenes") {
    if (String(base(id).head.n) !== entry.base) {
      Object.assign(entry, { status: "stale", result: "The video changed since this was proposed. Ask again.", decidedAt: now() });
      writePrompts(id, log);
      throw new PromptError(`the video changed since #${n} was proposed (version ${entry.base}); ask again`);
    }
    return { entry, needsJob: true };
  }
  const { narration } = need(id);
  const stale = staleLines(narration, items);
  if (stale.length) throw new PromptError(`${stale.join(", ")} changed since Claude proposed this; reject ${stale.length === 1 ? "it" : "them"} or ask again`);
  const mode = scriptMode(id);
  if (mode === "edit") return { entry, needsJob: true };
  const { narration: next, newIds } = applyLineItems(narration, items);
  const at = now();
  const saved = NarrationFile.parse({ ...next, updatedAt: at, lockedAt: narration.lockedAt ? at : null });
  writeJson(storyPaths(id).narration, saved);
  if (mode === "relock") writeFileSync(storyPaths(id).scriptJson, JSON.stringify(narrationToScript(saved), null, 2) + "\n");
  for (const i of items) {
    i.status = "accepted";
    if (i.line && newIds.has(i.key)) i.line.newId = newIds.get(i.key)!;
  }
  entry.result = [entry.result, mode === "relock" ? `Rewrote the locked script (${items.length} change${items.length === 1 ? "" : "s"}).` : `Applied ${items.length} change${items.length === 1 ? "" : "s"} to the script.`].filter(Boolean).join(" ");
  settle(entry);
  writePrompts(id, log);
  return { entry, needsJob: false };
}

/** The chosen items of a proposal as edit operations (the edit engine's half of accepting). */
export function promptOps(id: string, entry: PromptEntry, items: readonly PromptItem[]): EditOpIn[] {
  if (entry.scope === "scenes") return items.map((i) => i.scene!.op as EditOpIn);
  const { narration } = need(id);
  const stale = staleLines(narration, items);
  if (stale.length) throw new PromptError(`${stale.join(", ")} changed since Claude proposed this; reject ${stale.length === 1 ? "it" : "them"} or ask again`);
  const lines = allLines(narration);
  const changes: EditOpIn[] = [];
  const adds: EditOpIn[] = [];
  for (const i of items) {
    const c = i.line!;
    if (c.kind === "remove") changes.push({ op: "line.delete", line: c.id });
    else if (c.kind === "change") {
      const a = c.after!;
      const b = c.before!;
      if (a.text !== b.text || a.energy !== b.energy || a.delivery !== b.delivery) changes.push({ op: "line.set", line: c.id, ...(a.text !== b.text ? { text: a.text } : {}), ...(a.energy !== b.energy ? { energy: a.energy } : {}), ...(a.delivery !== b.delivery ? { delivery: a.delivery } : {}) });
    } else {
      // several lines after one anchor go in reverse order, each right after the anchor, which keeps their order
      const after = c.id && lines.some((l) => l.id === c.id) ? c.id : undefined;
      adds.unshift({ op: "insert", ...(after ? { after } : { before: lines[0]!.id }), line: { text: c.after!.text, energy: c.after!.energy, delivery: c.after!.delivery } });
    }
  }
  return [...changes, ...adds];
}

/** The edit-engine half of accepting (a queued job): the chosen items as one edit, then the preview's changed segments. */
export async function applyPromptJob(id: string, n: number, keys: string[] | undefined, o: { signal?: AbortSignal; report: (p: JobProgress) => void }) {
  const { entry } = entryOf(id, n);
  const items = pickItems(entry, keys);
  const ops = promptOps(id, entry, items);
  const result = ops.length ? await applyEdit(id, { label: `prompt #${n}: ${entry.direction}`.slice(0, 80), ops: ops as never }, { signal: o.signal, report: o.report }) : undefined;
  const preview = result && readPreviewRecord(id) ? await renderPreview(id, { signal: o.signal ?? new AbortController().signal, report: o.report }) : undefined;
  // read again: the log may have moved while the edit ran
  const fresh = entryOf(id, n);
  for (const i of fresh.entry.items) if (items.some((x) => x.key === i.key)) i.status = "accepted";
  fresh.entry.result = [fresh.entry.result, result ? `Version ${result.version.n}: ${result.voiced.length ? `re-voiced ${result.voiced.join(", ")}` : "no line re-voiced"}${preview ? "; the preview redrew the changed scenes" : ""}.` : "Nothing for the editor to do."].filter(Boolean).join(" ");
  settle(fresh.entry);
  writePrompts(id, fresh.log);
  return { entry: fresh.entry, version: result?.version.n ?? null };
}

export { EditError, StoryError };
