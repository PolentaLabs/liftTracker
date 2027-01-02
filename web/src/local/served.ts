// SPDX-License-Identifier: AGPL-3.0-or-later
// With a server: the animations of one's routines kept on the device, for who trains without a network
// (docs/api.md, "Kept on a device"). Off until the person asks for it.

import { lookHereFirst, mediaPath } from "../lib/api";
import { pathsAhead } from "../lib/animations";
import { figureModel } from "../lib/art";
import { other } from "../lib/other";
import { getState, subscribe } from "../lib/store";
import { gearOf } from "../lib/versions";
import { AHEAD, deleteFiles, type Files, openFiles } from "./files";
import { spareData } from "./media";

/** `waiting`: on mobile data. `stopped`: the server did not answer. `full`: no room on the device. */
export type Progress = "looking" | "taking" | "done" | "waiting" | "stopped" | "full";

export interface Kept {
  progress: Progress;
  files: number;
  bytes: number;
  missing: number;
}

/** Corrected animations are looked for once after each start, and then once a day. */
const CHECK_MS = 24 * 3600_000;
const KEEP = ["Content-Type", "ETag", "X-Media-View", "X-Media-Views"];

let now: Kept = { progress: "looking", files: 0, bytes: 0, missing: 0 };
const listeners = new Set<() => void>();
function tell(next: Partial<Kept>): void {
  now = { ...now, ...next };
  for (const l of listeners) l();
}
export const keptNow = (): Kept => now;
export function onKept(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const servedOn = (): boolean => localStorage.getItem(AHEAD) === "on";

/** Turned off, what was taken goes away. */
export async function setServed(on: boolean): Promise<void> {
  localStorage.setItem(AHEAD, on ? "on" : "off");
  if (on) return take();
  await deleteFiles();
  tell({ progress: "looking", files: 0, bytes: 0, missing: 0 });
}

const address = (path: string) => new URL(path, location.href).href;

/** For each exercise of the routines, where to ask for its animation. */
function wanted(): string[][] {
  const { routines, exercises, profile } = getState();
  return pathsAhead(routines.values(), exercises, (ref, exercise) =>
    mediaPath(ref, exercise ? { style: profile.animation_style, gear: gearOf(profile, exercise), model: figureModel(profile) } : {}),
  );
}

type Answer = "new" | "same" | "none" | "stopped" | "full";

async function askServer(path: string, mine: Response | undefined, cache: Files, token: string): Promise<Answer> {
  const mark = mine?.headers.get("ETag");
  try {
    const response = await fetch(path, { cache: "no-store", headers: { Authorization: `Bearer ${token}`, ...(mark && { "If-None-Match": mark }) } });
    if (response.status === 304) return "same";
    if (response.status === 404) return "none";
    // The page of a public Wi-Fi may answer for the server.
    if (!response.ok || !/^(image|video)\//.test(response.headers.get("Content-Type") ?? "")) return "stopped";
    const blob = await response.blob();
    // Turned off, or signed out, while it was on its way.
    if (!servedOn() || getState().token !== token) return "stopped";
    const headers = new Headers({ "Content-Length": String(blob.size) });
    for (const name of KEEP) if (response.headers.has(name)) headers.set(name, response.headers.get(name)!);
    return await cache.put(address(path), new Response(blob, { headers })).then(
      () => "new" as const,
      () => "full" as const,
    );
  } catch {
    return "stopped";
  }
}

const sizeOf = (found: Response | undefined) => Number(found?.headers.get("Content-Length")) || 0;

/** Stands for an exercise without an animation, so that it is not taken for a missing one. */
const NONE = "X-None";
const isNone = (found: Response) => found.headers.has(NONE);

/** The animation of one exercise, from the first address that has one. */
async function askFor(paths: string[], cache: Files, token: string): Promise<Answer> {
  for (const path of paths) {
    const mine = await cache.match(address(path));
    const answer = await askServer(path, mine, cache, token);
    if (answer !== "none") return answer;
    if (mine) await cache.remove(address(path));
  }
  return cache.put(address(paths[0]!), new Response("", { headers: { [NONE]: "1" } })).then(
    () => "none",
    () => "full",
  );
}

let checked = 0;

/** One pass over the routines: what is missing, then what was corrected, and last what is no longer needed. */
async function pass(token: string, anyNetwork: boolean): Promise<Progress> {
  const cache = await openFiles();
  if (!cache) return "full";
  const all = wanted();
  const sizes = new Map<string[], number>();
  /** Whether the device knows this exercise, with or without an animation. */
  const look = async (paths: string[]): Promise<boolean> => {
    const found = (await Promise.all(paths.map((path) => cache.match(address(path))))).filter((r) => r !== undefined);
    const mine = found.find((r) => !isNone(r));
    if (mine) sizes.set(paths, sizeOf(mine));
    else sizes.delete(paths);
    return found.length > 0;
  };
  const show = (progress: Progress, missing: number) => tell({ progress, missing, files: sizes.size, bytes: [...sizes.values()].reduce((a, b) => a + b, 0) });
  const waits = () => !anyNetwork && spareData();

  const missing: string[][] = [];
  for (const paths of all) if (!(await look(paths))) missing.push(paths);
  const before = all.filter((paths) => !missing.includes(paths));
  for (const [i, paths] of missing.entries()) {
    show(waits() ? "waiting" : "taking", missing.length - i);
    if (waits()) return "waiting";
    const answer = await askFor(paths, cache, token);
    if (answer === "stopped" || answer === "full") return answer;
    await look(paths);
  }
  show("done", 0);
  // Everything needed is here: a correction that cannot be taken now waits for the next time.
  if (Date.now() - checked > CHECK_MS) {
    for (const paths of before) {
      const answer = waits() ? "stopped" : await askFor(paths, cache, token);
      if (answer === "stopped" || answer === "full") return "done";
      await look(paths);
    }
    checked = Date.now();
  }
  const keep = new Set(all.flat().map(address));
  for (const url of await cache.urls()) if (!keep.has(url)) await cache.remove(url);
  show("done", 0);
  return "done";
}

let running = false;
let again = false;

/** `anyNetwork`: the person wants them now, on mobile data too. */
export async function take(anyNetwork = false): Promise<void> {
  const { token, exercises, unreadable } = getState();
  if (!servedOn() || !token || other() || unreadable || exercises.size === 0) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    const progress = await pass(token, anyNetwork).catch((): Progress => "stopped");
    if (servedOn()) tell({ progress });
  } finally {
    running = false;
    if (again) {
      again = false;
      void take(anyNetwork);
    }
  }
}

/** Looks at the routines a little after every change, and again when a network may be back. */
export function startServed(): void {
  lookHereFirst(async (path) => {
    const found = servedOn() && !other() ? await (await openFiles())?.match(address(path)) : undefined;
    return found && !isNone(found) ? found : null;
  });
  let seen: unknown[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  subscribe(() => {
    const { token, routines, exercises, profile } = getState();
    const next = [token, routines, exercises, profile];
    if (!servedOn() || next.every((x, i) => x === seen[i])) return;
    seen = next;
    clearTimeout(timer);
    timer = setTimeout(() => void take(), 3000);
  });
  addEventListener("online", () => void take());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void take();
  });
}
