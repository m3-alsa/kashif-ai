/** Standalone D02 fixtures. No customer records, real endpoints or API writes. */
export const base = "/sample/engagements/142";
export const list = base + "/findings";
export const levels = ["Critical", "High", "Medium", "Low", "Info"] as const;
export type Level = typeof levels[number];
export const states = ["Open", "In review", "Resolved"] as const;
export type Status = typeof states[number];
export const assets = [
  "gateway", "portal", "mail", "intranet", "files", "api", "directory", "vpn",
].map((name, i) => ({ host: name + ".cedar.example", ip: "192.0.2." + (10 + i) }));

// The first eleven samples in each series are previous daily snapshots.
// The final value is always derived from the current record set.
export const history: Record<Level, number[]> = {
  Critical: [1, 2, 2, 4, 3, 2, 3, 2, 4, 4, 5],
  High: [4, 5, 4, 7, 7, 6, 8, 6, 7, 9, 8],
  Medium: [6, 9, 7, 8, 11, 10, 8, 10, 12, 11, 13],
  Low: [6, 5, 7, 6, 8, 9, 7, 8, 6, 7, 6],
  Info: [2, 3, 2, 4, 5, 4, 5, 3, 4, 3, 4],
};

type Row = [string, Level, number, Status, "Nuclei" | "Nmap"];
const rows: Row[] = [
  ["Unsupported operating system", "Critical", 0, "Open", "Nmap"],
  ["Expired TLS certificate", "High", 1, "In review", "Nuclei"],
  ["Missing content security policy", "Medium", 5, "Open", "Nuclei"],
  ["Legacy file sharing protocol", "High", 4, "Open", "Nmap"],
  ["Server version disclosed", "Low", 3, "Resolved", "Nuclei"],
  ["Outdated mail server software", "Critical", 2, "In review", "Nmap"],
  ["Missing strict transport security", "Medium", 7, "Open", "Nuclei"],
  ["Certificate chain incomplete", "Medium", 2, "Open", "Nuclei"],
  ["Service inventory change", "Info", 0, "Resolved", "Nmap"],
  ["Insecure session cookie settings", "Medium", 1, "In review", "Nuclei"],
  ["Unencrypted directory service", "High", 6, "Open", "Nmap"],
  ["Missing frame protection", "Medium", 3, "Resolved", "Nuclei"],
  ["Service name unavailable", "Info", 4, "Open", "Nmap"],
  ["Web server maintenance overdue", "High", 1, "Open", "Nmap"],
  ["Certificate name mismatch", "Medium", 0, "In review", "Nuclei"],
  ["Unsupported database release", "Critical", 3, "Open", "Nmap"],
  ["Incomplete cache policy", "Low", 5, "Resolved", "Nuclei"],
  ["Untrusted certificate issuer", "High", 7, "Open", "Nuclei"],
  ["Unknown application version", "Info", 6, "In review", "Nmap"],
  ["Unapproved remote service", "High", 0, "Open", "Nmap"],
  ["Missing referrer policy", "Low", 1, "Open", "Nuclei"],
  ["Certificate renewal due", "Low", 2, "Resolved", "Nuclei"],
  ["Deprecated encryption protocol", "Medium", 5, "In review", "Nmap"],
  ["Cross-origin policy mismatch", "Medium", 3, "Open", "Nuclei"],
  ["Service ownership unverified", "Info", 1, "Open", "Nmap"],
  ["Incomplete domain mail policy", "Medium", 2, "Open", "Nuclei"],
  ["Service banner mismatch", "Low", 4, "Resolved", "Nmap"],
  ["Missing response type protection", "Low", 7, "In review", "Nuclei"],
  ["Unapproved service release", "Medium", 6, "Open", "Nmap"],
  ["Legacy gateway firmware", "Critical", 7, "Open", "Nmap"],
  ["Inconsistent certificate metadata", "Low", 0, "Open", "Nuclei"],
  ["Unsupported application runtime", "High", 5, "In review", "Nuclei"],
  ["Nonstandard service port", "Info", 2, "Open", "Nmap"],
  ["Incomplete cookie policy", "Medium", 3, "Resolved", "Nuclei"],
  ["Legacy authentication service", "High", 6, "Open", "Nmap"],
  ["Unverified service identity", "Medium", 4, "In review", "Nmap"],
];

export const findings = rows.map(([title, severity, asset, status, source], index) => {
  const number = String(rows.length - index).padStart(3, "0");
  const date = new Date(Date.UTC(2026, 11, 22, 10, 42) - index * 3_780_000);
  const time = date.toISOString().slice(11, 16);
  return {
    title, severity, asset: assets[asset], status, source,
    id: "F-" + number, evidence: "EV-" + number,
    seen: "Dec " + date.getUTCDate() + ", " + time,
    recorded: date.toISOString(),
    file: source === "Nmap" ? "infrastructure.xml" : "application.jsonl",
    line: 12 + index * 7,
    note: index % 2 === 0 ? "عينة من سجل المراجعة الداخلي" : "Sample from the internal review log",
  };
});
export type Finding = typeof findings[number];
