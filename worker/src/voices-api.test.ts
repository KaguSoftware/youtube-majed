import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useFakeClaude } from "./test-env";

const env = useFakeClaude();
const { server } = await import("./server");
const { previewLine } = await import("./voices-api");
const { setLineFx } = await import("./voice-run");
const { voiceChanged } = await import("./pipeline");
const { projectPaths, readVoiceChoice } = await import("@studio/project");
let base = "";

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

async function api(path: string, body?: unknown) {
  const res = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

describe("the voice picker", () => {
  it("offers the studio voice first, then the stock voices, and no recordings", async () => {
    const { data } = await api("/voices");
    const voices = data.voices as { id: string; kind: string }[];
    expect(voices[0]).toMatchObject({ id: "builtin", kind: "builtin" });
    expect(voices.filter((v) => v.kind === "stock").length).toBe(15);
    expect(voices.some((v) => v.id === "kokoro:af_heart")).toBe(true);
    expect(voices.length).toBe(16);
  });

  it("keeps a project's pick, and refuses voices this computer cannot read", async () => {
    mkdirSync(projectPaths("pick").dir, { recursive: true });
    expect(readVoiceChoice("pick")).toBe("builtin");
    expect((await api("/projects/pick/voice/choice")).data).toEqual({ picked: "builtin", voiced: null });
    expect((await api("/projects/pick/voice/choice", { voice: "kokoro:bm_george" })).status).toBe(200);
    expect(readVoiceChoice("pick")).toBe("kokoro:bm_george");
    expect(JSON.parse(readFileSync(projectPaths("pick").voiceChoice, "utf8"))).toEqual({ version: 1, voice: "kokoro:bm_george" });
    expect((await api("/projects/pick/voice/choice", { voice: "clip:nobody-has-this.wav" })).status).toBe(404);
    expect((await api("/projects/pick/voice/choice", { voice: "kokoro:am_adam" })).status).toBe(400); // real, but not on offer
    expect((await api("/projects/pick/voice/choice", { voice: "../../etc/passwd" })).status).toBe(400);
    expect(readVoiceChoice("pick")).toBe("kokoro:bm_george");
  });

  it("marks the voice out of date when another voice is picked", () => {
    const track = { reference: { file: "builtin:ResembleAI/chatterbox@5bb1f6ee/conds.pt", sha256: "0" } } as Parameters<typeof voiceChanged>[1];
    expect(voiceChanged("pick", track)).toBe(true); // picked George, the track is the studio voice
    expect(voiceChanged("nothing-picked", track)).toBe(false);
  });

  it("previews the script's first line of a sensible length", () => {
    const p = projectPaths("prev");
    mkdirSync(p.dir, { recursive: true });
    expect(previewLine("prev")).toMatch(/keeper/); // no script yet
    const line = (id: string, text: string) => ({ id, text, energy: 2, delivery: "plain" });
    writeFileSync(join(p.dir, "script.json"), JSON.stringify({ version: 1, lines: [line("L1.1", "Short."), line("L1.2", "This one is long enough to hear what the voice is like.")] }));
    expect(previewLine("prev")).toBe("This one is long enough to hear what the voice is like.");
  });
});

describe("voice effects from the voice step", () => {
  it("sets and clears the whole-line effect, leaving word effects alone", () => {
    const dir = join(env.dir, "fx-audio");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "fx.json"), JSON.stringify({ version: 1, lines: { "L1.1": [{ preset: "robot" }, { preset: "echo_thought", word: 2 }] } }));
    setLineFx(dir, "L1.1", "phone_call");
    const read = () => JSON.parse(readFileSync(join(dir, "fx.json"), "utf8")).lines;
    expect(read()["L1.1"]).toEqual([{ preset: "phone_call" }, { preset: "echo_thought", word: 2 }]);
    setLineFx(dir, "L1.1", "none");
    expect(read()["L1.1"]).toEqual([{ preset: "echo_thought", word: 2 }]);
    setLineFx(dir, "L1.2", "none");
    expect(read()["L1.2"]).toBeUndefined();
    expect(existsSync(join(dir, "fx.json"))).toBe(true);
  });
});
