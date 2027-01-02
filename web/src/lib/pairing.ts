// SPDX-License-Identifier: AGPL-3.0-or-later
// Connecting devices without a token (docs/api.md, "Access"; ADR 0024).

import { host } from "./host";

/** Where the Android app is downloaded from, for who opens the link without having it. */
export const ANDROID_APP = "https://github.com/PolentaLabs/liftTracker/releases";

/** The public page, whose links a phone opens in the app when it is there (docs/app-host.md, "Links that open the app"). */
export const PUBLIC_APP = "https://polentalabs.github.io/liftTracker/app/";

type ServerPage = "pair" | "gym" | "coach";

/** A page of this server, through the public page: a phone knows that one only. All of it is after the #, so it is in no logs. */
function throughPublicPage(page: ServerPage, origin: string, code: string): string {
  // An address of this device alone cannot be reached from elsewhere anyway.
  return onlyHere(new URL(origin).hostname) ? `${origin}/#/${page}/${code}` : `${PUBLIC_APP}#/${page}/${code}-${packed(origin)}`;
}

/** What the QR code that connects a device says. */
export function pairAddress(origin: string, code: string): string {
  return throughPublicPage("pair", origin, code);
}

/** The QR code of a gym: whoever has an account there takes a copy. */
export function gymAddress(origin: string, code: string): string {
  return throughPublicPage("gym", origin, code);
}

/** An invitation to be coached, on the coach's server. */
export function coachAddress(origin: string, code: string): string {
  return throughPublicPage("coach", origin, code);
}

/** On the public page: the page of the server that the link is for, when nobody's app has opened it. Only these pages, with nothing but a code. */
export function serverPage(hash: string): string | null {
  const [, page, data] = /^#\/(pair|gym|coach)\/([\w-]+)$/.exec(hash) ?? [];
  const { code, server } = invitationOf(data ?? "");
  return page && code && server ? `${server}/#/${page}/${code}` : null;
}

/** Opens the phone app on an invitation. It works on one server only, so the address of that goes with the code. */
export function coachLink(platform: Platform, origin: string, code: string): string {
  return pageLink(platform, `coach/${code}-${packed(origin)}`);
}

const packed = (origin: string) => btoa(origin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** An invitation that gives a profile, a gym and a group: a page of the server (docs/api.md, "Invitations"). */
export function joinAddress(origin: string, secret: string): string {
  return `${origin}/#/join/${secret}`;
}

/** Opens the phone app on what `packJoin` holds, for who keeps their workouts elsewhere. */
export function joinLink(platform: Platform, data: string): string {
  return pageLink(platform, `join/${data}`);
}

export interface Invitation {
  code: string;
  /** Where it was made, when it says so. */
  server: string | null;
}

/** An invitation as it is typed or pasted: the code, a link with it, or what a link gives the app. */
export function invitationOf(text: string): Invitation {
  const link = /(https?:\/\/[^\s#]+)#\/(?:coach|gym)\/([\w-]+)/.exec(text);
  const given = /^\s*(\w{4}-\w{4})-([\w-]+)\s*$/.exec(link ? link[2]! : text);
  if (given) return { code: given[1]!, server: originOf(() => atob(given[2]!.replace(/-/g, "+").replace(/_/g, "/"))) };
  return link ? { code: codeIn(link[2]!), server: originOf(() => link[1]!) } : { code: codeIn(text), server: null };
}

/** What cannot be a code is none: whoever writes a link must not choose words that the page then shows. */
function codeIn(text: string): string {
  const code = text.replace(/\s/g, "");
  return /^\w{4}-?\w{4}$/.test(code) ? code : "";
}

function originOf(address: () => string): string | null {
  try {
    const { protocol, origin } = new URL(address());
    return /^https?:$/.test(protocol) ? origin : null;
  } catch {
    return null;
  }
}

/** The line to paste on the page that Garmin Connect opens (docs/garmin.md, "Connecting"). */
export function garminLine(origin: string, code: string): string {
  return `${origin} ${code}`;
}

/** Opens the phone app on the question whether to connect. Without the app Android opens the page to download it, an iPhone nothing. */
export function appLink(platform: Platform, origin: string, code: string): string {
  return pageLink(platform, `pair?server=${encodeURIComponent(origin)}&code=${encodeURIComponent(code)}`);
}

/** Opens the phone app on a routine that came in a link: `data` is what the link holds (docs/shared-routine.md). */
export function routineLink(platform: Platform, data: string): string {
  return pageLink(platform, `routine/${data}`);
}

/** Opens the phone app on a page of ours. */
function pageLink(platform: Platform, page: string): string {
  if (platform !== "android") return `lifttracker://${page}`;
  return `intent://${page}#Intent;scheme=lifttracker;package=io.github.lifttracker.app;S.browser_fallback_url=${encodeURIComponent(ANDROID_APP)};end`;
}

export type Platform = "android" | "ios" | "other";

export function platformOf(userAgent: string, touchPoints = 0): Platform {
  if (/Android/.test(userAgent)) return "android";
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return "ios";
  return "other";
}

/** In the browser of a phone or tablet, where the app may be installed too. */
export const inPhoneBrowser = () => !host() && platformOf(navigator.userAgent, navigator.maxTouchPoints) !== "other";

/** Name of this device in the list of the connected ones. */
export function deviceLabel(userAgent: string, touchPoints = 0): string {
  const platform = platformOf(userAgent, touchPoints);
  const browser = /Edg/.test(userAgent) ? "Edge" : /Firefox|FxiOS/.test(userAgent) ? "Firefox" : /Chrome|CriOS/.test(userAgent) ? "Chrome" : /Safari/.test(userAgent) ? "Safari" : "";
  const system =
    platform === "android" ? "Android"
    : /iPhone/.test(userAgent) ? "iPhone"
    : platform === "ios" ? "iPad"
    : /Windows/.test(userAgent) ? "Windows"
    : /Macintosh/.test(userAgent) ? "Mac"
    : /Linux/.test(userAgent) ? "Linux"
    : "Web";
  return browser ? `${system}, ${browser}` : system;
}

/** A token, which the server gave before there were codes: used as it is. */
export function isToken(text: string): boolean {
  return text.trim().startsWith("lt_");
}

/** An address that means "this same device": a phone cannot open it. */
export function onlyHere(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || hostname.startsWith("127.");
}
