import type { Csrf, Problem } from "../../../../../docs/api/contracts";

export class Fault extends Error {
  constructor(readonly problem:Problem, readonly status:number) {super(problem.message);}
}

// Keep display keys stable across language changes. Unknown wire codes must
// not surface arbitrary server text or be mistaken for validation failures.
const feedback = {
  invalid:"Review the entered values and try again.",
  bad_credentials:"Sign-in details could not be verified.",
  sign_in_required:"Sign in again to continue.",
  csrf_failed:"Session changed. Refresh the page.",
  forbidden:"You do not have permission for this action. Check your assignment.",
  not_found:"The requested record is unavailable. Refresh the list.",
  version_conflict:"This record changed. Reload it before editing again.",
  key_conflict:"This request identifier was already used. Check the previous result before continuing.",
  pending:"The request is still pending. Check its status before trying again.",
  invalid_transition:"This action is unavailable in the current state. Refresh the record and review its status.",
  stale_preview:"The preview has expired or changed. Review a new preview before continuing.",
  invalid_cursor:"This page is no longer available. Return to the first page.",
  file_unavailable:"The file is unavailable. Check its verification status in Evidence.",
  too_large:"The file or request exceeds the allowed size. Check the size limit.",
  request_timeout:"The request took too long to arrive. Check the connection and try again.",
  storage_limit:"Storage is insufficient or a quota was reached. Ask the manager to review storage.",
  unsupported_format:"Unsupported format. Check the accepted file types.",
  rate_limited:"Too many attempts. Try again in a minute.",
  unavailable:"The service is unavailable. Check the current status before retrying.",
  internal_error:"The server could not confirm the outcome. Check the current status before retrying.",
} satisfies Record<Problem["code"],string>;

export function explain(error:unknown, context?:"disable-manager") {
  if (!(error instanceof Fault)) return "Could not confirm the response. Check the connection.";
  const {code,issues}=error.problem;
  const issue=code==="invalid"?issues?.[0]?.path:undefined;
  if (issue === "/phone") return "Use 7–15 digits with an optional country prefix.";
  if (issue === "/email") return "Enter a valid work email.";
  if (issue === "/digital_address") return "Use a single line for the digital address.";
  if (issue === "/login") return "Choose a different login.";
  if (issue?.includes("password") || issue==="/replacement") return "Choose a stronger, different password of at least 15 characters.";
  if (code==="invalid_transition" && context==="disable-manager") return "Keep at least one active manager.";
  return Object.hasOwn(feedback,code)?feedback[code]:"Could not confirm the response. Check the connection.";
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
