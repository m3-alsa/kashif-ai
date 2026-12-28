"""Shared aggregate limits for snapshot capture, hydration and OOXML generation."""

MAX_FINDINGS = 500
MAX_OCCURRENCES = 2_000
MAX_CITATIONS = 20_000
MAX_TEXT_BYTES = 4 * 1024 * 1024
MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024
MAX_XML_NODES = 250_000
QUERY_CHUNK_SIZE = 100

BASE_XML_NODES = 512
OCCURRENCE_XML_NODES = 96
CITATION_XML_NODES = 12

LIMITS = {
    "findings": MAX_FINDINGS,
    "occurrences": MAX_OCCURRENCES,
    "citations": MAX_CITATIONS,
    "text bytes": MAX_TEXT_BYTES,
    "snapshot bytes": MAX_SNAPSHOT_BYTES,
    "XML nodes": MAX_XML_NODES,
}


class ReportLimitError(ValueError):
    """Identify the aggregate that made a report unsafe to materialize."""

    def __init__(self, metric, limit=None):
        self.metric = metric
        self.limit = limit if limit is not None else LIMITS[metric]
        super().__init__(f"Report exceeds the {metric} limit of {self.limit:,}.")


def limit_issue(error):
    return dict(code="report_budget", path="/items",
                message=(f"Report exceeds the {error.metric} limit of {error.limit:,}. "
                         "Reduce the selected findings or their cited evidence."))


class ReportBudget:
    """Fail incrementally so no report representation can grow without a bound."""

    def __init__(self):
        self.findings = 0
        self.occurrences = 0
        self.citations = 0
        self.text_bytes = 0
        self.snapshot_bytes = 0
        self.estimated_nodes = BASE_XML_NODES
        self._finding_ids = set()
        self._check("XML nodes", self.estimated_nodes)

    @staticmethod
    def _check(metric, value):
        if value > LIMITS[metric]:
            raise ReportLimitError(metric)

    def add_findings(self, count):
        self.findings += count
        self._check("findings", self.findings)

    def add_finding(self, value):
        key = str(value)
        if key not in self._finding_ids:
            self._finding_ids.add(key)
            self.add_findings(1)

    def add_occurrences(self, count):
        self.occurrences += count
        self._check("occurrences", self.occurrences)
        self.add_nodes(count * OCCURRENCE_XML_NODES)

    def add_citations(self, count):
        self.citations += count
        self._check("citations", self.citations)
        self.add_nodes(count * CITATION_XML_NODES)

    def add_nodes(self, count=1):
        self.estimated_nodes += count
        self._check("XML nodes", self.estimated_nodes)

    def add_snapshot_bytes(self, count):
        self.snapshot_bytes += count
        self._check("snapshot bytes", self.snapshot_bytes)

    def add_payload(self, value):
        """Account for text and structure without copying nested report values."""
        stack = [iter((value,))]
        while stack:
            try:
                current = next(stack[-1])
            except StopIteration:
                stack.pop()
                continue
            self.add_nodes()
            if isinstance(current, dict):
                self.add_nodes(7)
                stack.append(iter(current.values()))
                continue
            if isinstance(current, (list, tuple, set)):
                self.add_nodes(7)
                stack.append(iter(current))
                continue
            if current is None:
                continue
            text = current if isinstance(current, str) else str(current)
            encoded = text.encode("utf-8")
            self.text_bytes += len(encoded)
            self._check("text bytes", self.text_bytes)
            # Long and multiline values split into additional Word runs or paragraphs.
            self.add_nodes(text.count("\n") + len(encoded) // 256)


def validate_report_data(data):
    """Recheck a complete render input independently of its snapshot provenance."""
    blocked = data.get("_report_limit")
    if blocked:
        raise ReportLimitError(blocked["metric"], blocked["limit"])
    items = data["items"]
    budget = ReportBudget()
    budget.add_occurrences(len(items))
    budget.add_payload({key:value for key,value in data.items() if key != "items"})
    for item in items:
        budget.add_finding(item["values"]["finding_id"])
        budget.add_citations(len(item["evidence"]))
        budget.add_payload(item)
    return budget
