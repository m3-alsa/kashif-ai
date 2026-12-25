import type { Csrf, Problem } from "../../../../../docs/api/contracts";

export class Fault extends Error {
  constructor(readonly problem:Problem, readonly status:number) {super(problem.message);}
}

export function explain(error:unknown) {
  if (!(error instanceof Fault)) return "Could not confirm the response. Check the connection.";
  const issue = error.problem.issues?.[0]?.path;
  if (issue === "/phone") return "Use 7–15 digits with an optional country prefix.";
  if (issue === "/email") return "Enter a valid work email.";
  if (issue === "/digital_address") return "Use a single line for the digital address.";
  if (issue === "/login") return "Choose a different login.";
  if (issue?.includes("password") || issue==="/replacement") return "Choose a stronger, different password of at least 15 characters.";
  switch (error.problem.code) {
    case "bad_credentials": return "Sign-in details could not be verified.";
    case "invalid_transition": return "Keep at least one active manager.";
    case "version_conflict": return "This record changed. Reload it before editing again.";
    case "csrf_failed": return "Session changed. Refresh the page.";
    case "rate_limited": return "Too many attempts. Try again in a minute.";
    default: return error.problem.message;
  }
}

type Options = {
  timeoutMs?:number; language?:"ar"|"en";
  method?:"POST"|"PUT"; body?:object; period?:string; version?:number; key?:string;
};

/** Fetch a fresh masked token for each write. Never automatically repeat a mutation. */
export async function api<T>(path:string, options:Options={}):Promise<T> {
  const headers = new Headers();
  if (options.language) headers.set("Accept-Language",options.language);
  if (options.period) headers.set("X-Period-ID",options.period);
  if (options.key) headers.set("Idempotency-Key",options.key);
  if (options.version!==undefined) headers.set("X-Expected-Version",String(options.version));
  if (options.method) {
    const token = await api<Csrf>("auth/csrf");
    headers.set("X-CSRFToken",token.csrf_token);
    if (!(options.body instanceof FormData)) headers.set("Content-Type","application/json");
  }
  const response = await fetch("/api/v1/"+path, {
    method:options.method, credentials:"same-origin", cache:"no-store", headers,
    signal:AbortSignal.timeout(options.timeoutMs??15000), body:options.body instanceof FormData ? options.body : JSON.stringify(options.body),
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status===403 && data.code==="sign_in_required" && path!=="auth/session") window.dispatchEvent(new Event("session-ended"));
    throw new Fault(data,response.status);
  }
  return data;
}
