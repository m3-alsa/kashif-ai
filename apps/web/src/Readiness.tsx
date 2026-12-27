import {Activity,Database,DatabaseZap} from "lucide-react";
import {useText} from "./locale";
import { useEffect, useState } from "react";
import { useOutletContext } from "react-router";

type Status = "checking" | "ready" | "unavailable";

const messages = {
  checking: "Checking the local API and database…",
  ready: "The API can read the account schema.",
  unavailable: "Could not confirm database access. Check the local server and try again.",
};

/** One bounded request shared by the sidebar, mobile drawer and diagnostics page. */
export function useReadiness() {
  const [status, setStatus] = useState<Status>("checking");
  const [checkedAt, setCheckedAt] = useState("");

  useEffect(() => {
    if (status !== "checking") {
      const timer = setTimeout(() => setStatus("checking"), 30_000);
      return () => clearTimeout(timer);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let active = true;
    async function check() {
      let result: Status = "unavailable";
      try {
        const response = await fetch("/health/ready/", {
          cache: "no-store", signal: controller.signal,
        });
        if (response.status === 200 && (await response.json())?.ready === true) result = "ready";
      } catch {
        // A network failure must never leave an earlier success visible.
      } finally {
        clearTimeout(timeout);
        if (active) {
          setCheckedAt(new Date().toLocaleTimeString("en-GB"));
          setStatus(result);
        }
      }
    }
    void check();
    return () => { active = false; controller.abort(); clearTimeout(timeout); };
  }, [status]);
  return {status, checkedAt, refresh: () => setStatus("checking")};
}

export function Readiness() {
  const t=useText();
  const {status, checkedAt, refresh} = useOutletContext<ReturnType<typeof useReadiness>>();

  return (
    <main>
      <section className="box readiness">
        <div className="diagnosticMark" data-status={status}>
          {status==="ready"?<Database/>:status==="checking"?<Activity/>:<DatabaseZap/>}
          <small className="eyebrow">{t("Local API · PostgreSQL")}</small>
        </div>
        <h1 tabIndex={-1}>{t("System readiness")}</h1>
        <p role="status" className={status}>{t(messages[status])}</p>
        <p>{t("This checks the API and database only. A manager can check component health in Components. Verify processing with a test file before a review.")}</p>
        <footer className="actions">
          <span>{status !== "checking" && t("Last check")+" · " + checkedAt}</span>
          <button className="primary" disabled={status === "checking"} onClick={refresh}>
            {t("Check again")}
          </button>
        </footer>
      </section>
    </main>
  );
}

