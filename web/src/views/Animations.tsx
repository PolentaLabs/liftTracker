// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState, useSyncExternalStore } from "react";
import { aheadOn, freeSpace, setAhead, spaceUsed } from "../local/media";
import { keptNow, onKept, servedOn, setServed, take } from "../local/served";
import { ask } from "../lib/question";
import { at } from "../lib/settings";
import { useT } from "../ui";

/** The same place for both, where the search arrives. */
function Title() {
  const t = useT();
  return <h2 {...at("space")}>{t("space.title")}</h2>;
}

/** What the animations take on this device, for the app without a server. */
export function AnimationsCard() {
  const t = useT();
  const [ahead, setOn] = useState(aheadOn);
  const [used, setUsed] = useState<{ files: number; bytes: number } | null>(null);
  const [freed, setFreed] = useState(0);
  useEffect(() => void spaceUsed().then(setUsed, () => undefined), [freed]);
  return (
    <>
      <Title />
      <label className="check">
        <input
          type="checkbox"
          checked={ahead}
          onChange={(e) => {
            setOn(e.target.checked);
            setAhead(e.target.checked);
          }}
        />
        {t("space.ahead")}
      </label>
      <p className="muted">{t("space.help")}</p>
      {used && used.files > 0 && (
        <>
          <p>{t(used.files === 1 ? "space.usedOne" : "space.used", { n: used.files, mb: Math.max(1, Math.round(used.bytes / 1e6)) })}</p>
          <button onClick={() => void freeSpace().then(() => setFreed(freed + 1))}>{t("space.free")}</button>
        </>
      )}
    </>
  );
}

/** A phone that does not say which network it is on, as an iPhone: the app cannot wait for Wi-Fi there. */
const HIDES_NETWORK = !("connection" in navigator) && navigator.maxTouchPoints > 0;

const megabytes = (bytes: number) => Math.max(1, Math.round(bytes / 1e6));

/** With a server: keeps the animations of one's routines on this device, for who trains without a network. */
export function KeptAnimations() {
  const t = useT();
  const [on, setOn] = useState(servedOn);
  const { progress, files, bytes, missing } = useSyncExternalStore(onKept, keptNow);
  const stuck = on && missing > 0 && (progress === "waiting" || progress === "stopped" || progress === "full");
  return (
    <>
      <Title />
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          aria-describedby="kept-help"
          onChange={async (e) => {
            const next = e.target.checked;
            if (!next && files > 0 && !(await ask({ text: t("kept.offConfirm"), action: t("kept.offAction"), danger: true }))) return;
            setOn(next);
            void setServed(next);
          }}
        />
        {t("kept.on")}
      </label>
      {on && (
        <div role="status">
          {progress === "taking" && <p>{t("kept.taking", { n: files, all: files + missing })}</p>}
          {progress === "done" && <p>{files === 0 ? t("kept.nothing") : t(files === 1 ? "kept.doneOne" : "kept.done", { n: files, mb: megabytes(bytes) })}</p>}
          {stuck && <p>{t(missing === 1 ? "kept.missingOne" : "kept.missing", { n: missing })} {t(`kept.${progress}`)}</p>}
        </div>
      )}
      {stuck && <button onClick={() => void take(true)}>{t(progress === "waiting" ? "kept.now" : "kept.again")}</button>}
      <p id="kept-help" className="muted">{t("kept.help")} {HIDES_NETWORK && t("kept.mobile")}</p>
    </>
  );
}
