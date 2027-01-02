// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, expect, test, vi } from "vitest";

const files = new Map<string, Response>();
let room = true;
let mobile = false;
let state: Record<string, unknown>;
vi.mock("./files", () => ({
  AHEAD: "animations.ahead",
  deleteFiles: async () => files.clear(),
  openFiles: async () => ({
    match: async (url: string) => files.get(url)?.clone(),
    put: async (url: string, r: Response) => (room ? void files.set(url, r) : Promise.reject(new Error("full"))),
    remove: async (url: string) => files.delete(url),
    urls: async () => [...files.keys()],
  }),
}));
vi.mock("./media", () => ({ spareData: () => mobile }));
vi.mock("../lib/store", () => ({ getState: () => state, subscribe: () => undefined }));

const routines = (...ids: string[]) => new Map([["r", { id: "r", content: { exercises: ids.map((exercise_id) => ({ exercise_id })) } }]]);
/** What the server has, and its mark; an exercise not here has no animation. */
let server: Record<string, string>;
let asked: string[];
let up = true;

async function fresh() {
  vi.resetModules();
  return import("./served");
}
const kept = () => [...files].filter(([, r]) => !r.headers.has("X-None")).map(([url]) => /media\/(\w+)/.exec(url)![1]);

beforeEach(() => {
  files.clear();
  [room, mobile, up, asked, server] = [true, false, true, [], { a: "1", b: "1", c: "1" }];
  state = { token: "t", profile: {}, unreadable: false, routines: routines("a", "b", "none"), exercises: new Map(["a", "b", "c", "none"].map((id) => [id, { id }])) };
  const choices = new Map([["animations.ahead", "on"]]);
  vi.stubGlobal("localStorage", { getItem: (k: string) => choices.get(k) ?? null, setItem: (k: string, v: string) => choices.set(k, v) });
  vi.stubGlobal("location", { href: "https://gym.example/" });
  vi.stubGlobal("fetch", async (path: string, init: { headers: Record<string, string> }) => {
    const id = /media\/(\w+)/.exec(path)![1]!;
    asked.push(id);
    if (!up) throw new TypeError("no network");
    const mark = server[id];
    if (!mark) return new Response("{}", { status: 404 });
    if (init.headers["If-None-Match"] === mark) return new Response(null, { status: 304 });
    return new Response(`${id}${mark}`, { headers: { "Content-Type": "image/webp", ETag: mark, "X-Media-View": "front" } });
  });
});

test("takes those of the routines, and an exercise without one is not missing", async () => {
  const { take, keptNow } = await fresh();
  await take();
  expect(kept()).toEqual(["a", "b"]);
  expect(keptNow()).toEqual({ progress: "done", files: 2, bytes: 4, missing: 0 });
});

test("when a routine changes, takes the new one and deletes the one no longer needed", async () => {
  const { take } = await fresh();
  await take();
  asked = [];
  state.routines = routines("b", "c");
  await take();
  expect(kept()).toEqual(["b", "c"]);
  expect(asked).toContain("c");
});

test("a corrected animation is taken again after the next start, the others are not", async () => {
  await (await fresh()).take();
  server.a = "2";
  await (await fresh()).take();
  expect(await Promise.all([...files.values()].slice(0, 3).map((r) => r.clone().text())).then((t) => t.sort())).toEqual(["", "a2", "b1"]);
});

test("without the server everything taken stays, and nothing counts as missing", async () => {
  await (await fresh()).take();
  up = false;
  const { take, keptNow } = await fresh();
  await take();
  expect(kept()).toEqual(["a", "b"]);
  expect(keptNow()).toMatchObject({ progress: "done", files: 2, missing: 0 });
  state.routines = routines("a", "c");
  await take();
  expect(kept()).toEqual(["a", "b"]);
  expect(keptNow()).toMatchObject({ progress: "stopped", files: 1, missing: 1 });
});

test("on mobile data it waits, unless the person wants them now", async () => {
  mobile = true;
  const { take, keptNow } = await fresh();
  await take();
  expect(asked).toEqual([]);
  expect(keptNow()).toMatchObject({ progress: "waiting", missing: 3 });
  await take(true);
  expect(kept()).toEqual(["a", "b"]);
});

test("without room it says so", async () => {
  room = false;
  const { take, keptNow } = await fresh();
  await take();
  expect(keptNow().progress).toBe("full");
});

test("turned off, or never turned on, nothing is kept", async () => {
  const { take, setServed } = await fresh();
  await take();
  await setServed(false);
  await take();
  expect(files.size).toBe(0);
});
