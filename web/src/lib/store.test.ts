// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, expect, test, vi } from "vitest";

const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock("./idb", () => ({
  idb: {
    get: async (_: string, key: string) => structuredClone(stored.get(key)),
    set: async (_: string, key: string, value: unknown) => void stored.set(key, structuredClone(value)),
    delete: async (_: string, key: string) => void stored.delete(key),
    entries: async () => [],
  },
}));

afterEach(() => vi.unstubAllGlobals());

test("a name changed on the server reaches a device connected before, which keeps its own rights", async () => {
  const token = { scope: "read_write", actor: "user" };
  const answers: Record<string, object> = {
    "/api/v1/changes?since=0&limit=500": { changes: [], next: 0, more: false },
    "/api/v1/exercises": { exercises: [] },
    "/api/v1/proposals?status=pending": { proposals: [] },
    "/api/v1/me": { id: "u", name: "Alex", role: "member", token, profile: {} },
  };
  vi.stubGlobal("fetch", async (path: string) => new Response(JSON.stringify(answers[path]), { headers: { "Content-Type": "application/json" } }));
  const store = await import("./store");
  Object.assign(store.getState(), { token: "t", me: { id: "u", name: "alex", role: "admin", token } });
  await store.sync();
  expect(store.getState().sync.status).toBe("idle");
  expect(store.getState().me).toEqual({ id: "u", name: "Alex", role: "admin", token });
  expect(stored.get("me")).toEqual(store.getState().me);
});
