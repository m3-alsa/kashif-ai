import {useText} from "../../locale";
import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { NotebookPen, Save } from "lucide-react";

// D02 sample only. Keep text out of the browser URL, history and persistent storage.
const saved = new Map<string, string>();

export function Notes({ id }: { id: string }) {
  const t=useText();
  const [value, setValue] = useState(saved.get(id) ?? "");
  const [baseline, setBaseline] = useState(value);
  const dirty = value !== baseline;
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const blocker = useBlocker(dirty);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (blocker.state === "blocked") {
      if (!dialog.current?.open) dialog.current?.showModal();
    } else if (dialog.current?.open) {
      dialog.current.close();
      if (blocker.state === "unblocked") field.current?.focus();
    }
  }, [blocker]);

  function save() {
    saved.set(id, value);
    setBaseline(value);
  }
  function stay() {
    if (blocker.state === "blocked") blocker.reset();
    // Wait for the navigation reset before allowing another history action.
  }

  return <section className="box notes">
    <h2><NotebookPen/> {t("Analyst note")}</h2>
    <textarea dir="auto" aria-label={t("Analyst note")} ref={field} rows={5} value={value}
      onChange={e => setValue(e.target.value)} placeholder={t("Add your observations…")} />
    <div className="actions">
      <span role="status">{dirty ? t("Unsaved changes") : baseline ? t("Saved in this tab") : t("Sample note")}</span>
      <button className="primary" disabled={!dirty} onClick={save}><Save/> {t("Save note")}</button>
    </div>
    <p className="muted">{t("Sample notes are cleared on refresh or when this tab closes.")}</p>
    <dialog className="k-modal" ref={dialog} aria-labelledby="confirm-title" onCancel={e => { e.preventDefault(); stay(); }}>
      <h2 id="confirm-title">{t("Leave with unsaved changes?")}</h2>
      <p>{t("Save the sample note for this tab, discard your edits, or stay here to keep writing.")}</p>
      <div className="actions">
        <button onClick={stay}>{t("Stay here")}</button>
        <button className="danger" onClick={() => blocker.proceed?.()}>{t("Discard")}</button>
        <button data-save className="primary" onClick={() => { save(); blocker.proceed?.(); }}>{t("Save and leave")}</button>
      </div>
    </dialog>
  </section>;
}
