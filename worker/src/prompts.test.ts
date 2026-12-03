import type { AddressInfo } from "node:net";
import { projectPaths, storyPaths } from "@studio/project";
import { allLines, ScriptFile } from "@studio/schema";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { editable } from "./test-edit-fixture";
import { useFakeClaude } from "./test-env";

const env = useFakeClaude();
const { server } = await import("./server");
const { checkEdit } = await import("./edit");
const { wordsDiffer } = await import("./own-script");
const { promptOps, readPrompts, acceptPrompt } = await import("./prompts");
const { readNarration, readOutline } = await import("./story");
const { loadStory } = await import("./storyboard");
const { lock } = await import("./review");
let base = "";

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

async function api<T = Record<string, unknown>>(path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: (await res.json()) as T };
}
type Job = { id: string; status: string; error?: string; result?: Record<string, unknown> };
async function settle(jobId: string): Promise<Job> {
  for (let i = 0; i < 400; i++) {
    const { data } = await api<Job[]>("/jobs");
    const job = data.find((j) => j.id === jobId)!;
    if (["done", "failed", "cancelled"].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("job did not finish");
}

const SCRIPT = `The town of Hollow Creek had one rule: never ring the old bell.
For forty years, nobody did.

Then, on a cold Tuesday in March, it rang by itself, three times, and every dog in town went quiet.
Who pulled the rope?
Mara, the baker's daughter, was the only one awake. She saw a light in the tower, and a shape she knew.
It was her father, who had been dead for a year!
But the shape turned, and she saw the face of a stranger wearing his coat.`;

type Entry = { n: number; status: string; note: string; impact: string; items: { key: string; status: string; line: { kind: string; id: string; before: { text: string } | null; after: { text: string } | null; newId: string | null } | null; scene: { id: string; changes: string[]; before: string; after: string } | null }[] };

async function mine(body: Record<string, unknown> = {}) {
  const r = await api<{ brief: { id: string; origin: string; minutes: number; sentence: string }; job: Job }>("/projects", { origin: "mine", script: SCRIPT, narrative: "mystery", format: "youtube", ...body });
  return r;
}

describe("bring your own script", () => {
  it("compares the lines with the script, whitespace aside, and says where they differ", () => {
    expect(wordsDiffer("One two.\n\nThree  four.", ["One two.", "Three four."])).toBeNull();
    expect(wordsDiffer("One two. Three four.", ["One two.", "Three for."])).toMatch(/differ.*Three four/);
    expect(wordsDiffer("One two. Three four.", ["One two."])).toMatch(/stop early/);
    expect(wordsDiffer("One two.", ["One two.", "Extra."])).toMatch(/add words/);
    expect(wordsDiffer("He said “no”.", ['He said "no".'])).not.toBeNull(); // quote marks are his too
  });

  it("refuses a script that does not fit the format, before anything is written", async () => {
    const r = await api<{ error: string }>("/projects", { origin: "mine", script: SCRIPT, narrative: "mystery", format: "youtube" });
    expect(r.status).toBe(409); // ~100 words is well under two minutes
    expect(r.data.error).toMatch(/YouTube story is 2–20 minutes/);
  });

  it("keeps every word, lands on the Script step with the story steps skipped, and derives an outline", async () => {
    const { status, data } = await mine({ format: "reel" });
    expect(status).toBe(200);
    expect(data.brief.origin).toBe("mine");
    expect(data.brief.sentence).toBe("The town of Hollow Creek had one rule: never ring the old bell.");
    const job = await settle(data.job.id);
    expect(job.status).toBe("done");
    const id = data.brief.id;
    expect(readFileSync(storyPaths(id).source, "utf8")).toBe(SCRIPT);
    const n = readNarration(id)!;
    expect(allLines(n).map((l) => l.text).join(" ").replace(/\s+/g, " ")).toBe(SCRIPT.replace(/\s+/g, " "));
    expect(allLines(n)[0]!.id).toBe("L1.1");
    expect(readOutline(id)!.loops.length).toBe(n.loops.length);

    const { data: p } = await api<{ title: string; pipeline: { current: string; stages: { key: string; status: string; note: string }[] }; check: { errors: number; findings: { code: string; level: string }[] } }>(`/projects/${id}`);
    expect(p.title).toBe(readOutline(id)!.title);
    expect(p.pipeline.current).toBe("script");
    expect(p.pipeline.stages.find((s) => s.key === "story")!.note).toMatch(/your own script/);
    expect(p.pipeline.stages.find((s) => s.key === "review")!.status).toBe("done");
    // his script has digits ("forty" is spelt, but none here): no loop-map errors, only what the voice needs
    expect(p.check.findings.every((f) => !["stakes-missing", "headfake-missing", "rehook-missing", "plant-not-shown"].includes(f.code))).toBe(true);
    expect(p.check.errors).toBe(0);

    // the storyboard reads section titles from the outline and reveals from the suggested beats
    lock(id);
    const story = loadStory(id);
    expect(story.loops[0]!.title).toBe(readOutline(id)!.loops[0]!.title);
    expect(story.video.title).toBe(readOutline(id)!.title);
    expect(story.loops.flatMap((l) => l.lines).some((l) => l.energy === 5)).toBe(true);
  });

  it("sends a reworded layout back once, and fails if Claude keeps changing his words", async () => {
    process.env.FAKE_CLAUDE_MODE = "reword-once";
    try {
      const { data } = await mine({ format: "reel" });
      expect((await settle(data.job.id)).status).toBe("done");
      const retry = env.calls().filter((c) => c.step === "import").at(-1)!;
      expect(retry.isRetry).toBe(true);
      process.env.FAKE_CLAUDE_MODE = "reword";
      const again = await mine({ format: "reel" });
      const failed = await settle(again.data.job.id);
      expect(failed.status).toBe("failed");
      expect(failed.error).toMatch(/word for word|failed validation/);
      expect(readNarration(again.data.brief.id)).toBeUndefined();
    } finally {
      delete process.env.FAKE_CLAUDE_MODE;
    }
  });
});

describe("the prompt box on the script", () => {
  it("proposes changed, added and removed lines; accepting one at a time edits only those", async () => {
    const { data } = await mine({ format: "reel" });
    await settle(data.job.id);
    const id = data.brief.id;
    const before = readNarration(id)!;
    const asked = await api<{ job: Job }>(`/projects/${id}/prompts`, { scope: "script", direction: "make it feel more tense" });
    expect((await settle(asked.data.job.id)).status).toBe("done");
    const { data: s } = await api<{ entries: Entry[] }>(`/projects/${id}/prompts`);
    const e = s.entries[0]!;
    expect(e.status).toBe("proposed");
    expect(e.items.map((i) => i.line!.kind).sort()).toEqual(["add", "change", "remove"]);
    expect(e.impact).toMatch(/changes your script/);
    expect(readNarration(id)!.updatedAt).toBe(before.updatedAt); // nothing changed yet

    const change = e.items.find((i) => i.line!.kind === "change")!;
    const r1 = await api<{ entry: Entry }>(`/projects/${id}/prompts/${e.n}/accept`, { items: [change.key] });
    expect(r1.status).toBe(200);
    expect(r1.data.entry.status).toBe("proposed"); // two still open
    expect(allLines(readNarration(id)!).find((l) => l.id === change.line!.id)!.text).toBe(change.line!.after!.text);

    const add = e.items.find((i) => i.line!.kind === "add")!;
    const r2 = await api<{ entry: Entry }>(`/projects/${id}/prompts/${e.n}/accept`, { items: [add.key] });
    const newId = r2.data.entry.items.find((i) => i.key === add.key)!.line!.newId!;
    const order = allLines(readNarration(id)!).map((l) => l.id);
    expect(order.indexOf(newId)).toBe(order.indexOf(add.line!.id) + 1);

    const r3 = await api<{ entry: Entry }>(`/projects/${id}/prompts/${e.n}/reject`, {});
    expect(r3.data.entry.status).toBe("partly");
    expect(allLines(readNarration(id)!).length).toBe(allLines(before).length + 1);
    // decided: no second go
    expect((await api(`/projects/${id}/prompts/${e.n}/accept`, {})).status).toBe(409);
  });

  it("narrows to a selection, refuses an item whose line changed meanwhile, and a new instruction replaces an open one", async () => {
    const { data } = await mine({ format: "reel" });
    await settle(data.job.id);
    const id = data.brief.id;
    const target = allLines(readNarration(id)!)[2]!.id;
    await settle((await api<{ job: Job }>(`/projects/${id}/prompts`, { scope: "script", direction: "sharper", focus: [target] })).data.job.id);
    const e = readPrompts(id).entries.at(-1)!;
    expect(e.focus).toEqual([target]);
    expect(e.items.map((i) => i.line!.id)).toEqual([target]);
    expect(env.calls().filter((c) => c.step === "revise").at(-1)!.input.focus).toEqual([target]);

    // Majed edits the line by hand before accepting
    const n = readNarration(id)!;
    const edited = { ...n, loops: n.loops.map((l) => ({ ...l, lines: l.lines.map((x) => (x.id === target ? { ...x, text: "His own new words." } : x)) })) };
    await fetch(`${base}/projects/${id}/narration`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ narration: edited }) });
    const stale = await api<{ error: string }>(`/projects/${id}/prompts/${e.n}/accept`, {});
    expect(stale.status).toBe(409);
    expect(stale.data.error).toMatch(new RegExp(`${target.replace(".", "\\.")} changed since`));

    await settle((await api<{ job: Job }>(`/projects/${id}/prompts`, { scope: "script", direction: "again" })).data.job.id);
    const log = readPrompts(id).entries;
    expect(log.find((x) => x.n === e.n)!.status).toBe("stale");
    expect(log.at(-1)!.status).toBe("proposed");
  });

  it("on a locked script with no voice, accepting rewrites the script and keeps it locked", async () => {
    const { data } = await mine({ format: "reel" });
    await settle(data.job.id);
    const id = data.brief.id;
    lock(id);
    await settle((await api<{ job: Job }>(`/projects/${id}/prompts`, { scope: "script", direction: "the ending should hit harder" })).data.job.id);
    const { data: s } = await api<{ entries: Entry[] }>(`/projects/${id}/prompts`);
    expect(s.entries[0]!.impact).toMatch(/stays locked/);
    const r = await api<{ entry: Entry; job?: Job }>(`/projects/${id}/prompts/${s.entries[0]!.n}/accept`, {});
    expect(r.data.job).toBeUndefined();
    expect(readNarration(id)!.lockedAt).not.toBeNull();
    const script = ScriptFile.parse(JSON.parse(readFileSync(projectPaths(id).scriptJson, "utf8")));
    expect(script.lines.map((l) => l.text)).toEqual(allLines(readNarration(id)!).map((l) => l.text));
  });

  it("on a storyboarded script, accepting goes through the edit engine with valid operations", async () => {
    const id = await editable(env);
    await settle((await api<{ job: Job }>(`/projects/${id}/prompts`, { scope: "script", direction: "make it feel more tense" })).data.job.id);
    const { data: s } = await api<{ entries: Entry[] }>(`/projects/${id}/prompts`);
    expect(s.entries[0]!.impact).toMatch(/through the editor/);
    const entry = readPrompts(id).entries.at(-1)!;
    const ops = promptOps(id, entry, entry.items);
    expect(ops.map((o) => o.op).sort()).toEqual(["insert", "line.delete", "line.set"]);
    const dry = checkEdit(id, { ops });
    expect(dry.voice.length).toBe(2); // the changed line and the new one; nothing else is voiced again
    expect(acceptPrompt(id, entry.n).needsJob).toBe(true);
  });
});

describe("the prompt box on the scenes", () => {
  it("proposes new pictures with a readable before and after, valid as an edit, narrowed by a selection", async () => {
    const id = await editable(env);
    const { data: tl } = await api<{ scenes: { id: string }[] }>(`/projects/${id}/timeline`);
    const focus = [tl.scenes[2]!.id];
    const asked = await api<{ job: Job }>(`/projects/${id}/prompts`, { scope: "scenes", direction: "make this scene bigger", focus });
    const job = await settle(asked.data.job.id);
    expect(job.error ?? "").toBe("");
    expect(job.status).toBe("done");
    const { data: s } = await api<{ entries: Entry[] }>(`/projects/${id}/prompts`);
    const e = s.entries[0]!;
    expect(e.items.map((i) => i.scene!.id)).toEqual(focus);
    expect(e.items[0]!.scene!.changes.length).toBeGreaterThan(0);
    expect(e.items[0]!.scene!.before).not.toBe(e.items[0]!.scene!.after);
    expect(e.impact).toMatch(/version/);
    const entry = readPrompts(id).entries.at(-1)!;
    expect(checkEdit(id, { ops: promptOps(id, entry, entry.items) }).voice).toEqual([]);
    // accepting queues the edit (the mixer is not available in tests, so the job itself is not run to the end here)
    expect(acceptPrompt(id, entry.n).needsJob).toBe(true);
  });

  it("refuses scenes before there is a storyboard", async () => {
    const { data } = await mine({ format: "reel" });
    await settle(data.job.id);
    const r = await api<{ error: string }>(`/projects/${data.brief.id}/prompts`, { scope: "scenes", direction: "colder" });
    expect(r.status).toBe(409);
  });
});
