// SPDX-License-Identifier: AGPL-3.0-or-later
import { type FormEvent, useState } from "react";
import { ApiFailure } from "../lib/api";
import { LOCAL_BUILD } from "../lib/local";
import type { MessageKey } from "../lib/messages";
import { rename } from "../lib/store";
import { goBack, Page, useStore, useT } from "../ui";

const why = (e: unknown): MessageKey => {
  if (!(e instanceof ApiFailure)) return "setup.failed";
  return e.code === "name_taken" ? "name.taken" : e.status === null ? "setup.offline" : "setup.failed";
};

/** One's own name. Saved with a button: the server may refuse it, and others see it. */
export function YourName() {
  const t = useT();
  const now = useStore().me?.name ?? "";
  const [name, setName] = useState(now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await rename(name);
      goBack("/more");
    } catch (e) {
      setError(why(e));
      setBusy(false);
    }
  };
  const same = name.trim() === now;
  // Without a server a name is not needed (docs/local-mode.md, "First start").
  const missing = name.trim() === "" && !LOCAL_BUILD;
  return (
    <Page title={t("setup.name")} back="/more" narrow>
      <form className="plain" onSubmit={(e) => void submit(e)}>
        <input
          aria-label={t("setup.name")}
          aria-describedby="name-help"
          autoComplete="given-name"
          autoCapitalize="words"
          enterKeyHint="done"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <p id="name-help" className="muted">{t(LOCAL_BUILD ? "name.helpLocal" : "name.help")}</p>
        {error && <p className="error" role="alert">{t(error)}</p>}
        <button className="primary big" disabled={busy || same || missing}>
          {t("gym.save")}
        </button>
      </form>
    </Page>
  );
}
