"""Loopback-only LM Studio adapter. No customer text, paths or identifiers."""
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re

RELEASE = "deepseek-r1-0528-qwen3-8b"
PROMPT = "defensive-guidance-en-v2"
MAX_ITEMS = 4
TIMEOUT = 240
FIELDS = ("id","title","action","reason","limits")
CATEGORIES = (
    ("access control", ("account","permission","access","authentication")),
    ("software maintenance", ("version","update","patch","obsolete")),
    ("data protection", ("certificate","encryption","privacy","tls")),
    ("configuration", ("configuration","policy","setting")),
)
BLOCKED = re.compile(r"https?://|www\.|\x60|<[^>]+>|ignore (?:all |the )?(?:previous |prior )?instructions|"
                     r"system prompt|authorization:|bearer\s|\b(?:\d{1,3}\.){3}\d{1,3}\b",re.I)


def item(alias,record):
    """Classify locally and allow only known labels into the model context."""
    title = record["title"].casefold()
    category = next((category for category,terms in CATEGORIES if any(x in title for x in terms)),
                    "evidence review")
    verdict = record["values"].get("verdict")
    severity = record["values"].get("severity")
    return dict(id=alias,category=category,
                severity=severity if severity in ("critical","high","medium","low","info") else "unknown",
                verdict=verdict if verdict in ("potential","confirmed","dismissed") else "unverified")


def unique(pairs):
    obj = dict(pairs)
    if len(obj)!=len(pairs):
        raise ValueError("Duplicate field")
    return obj


def validate(rows,reply):
    """Reject the entire batch on any invented, duplicate or missing citation."""
    if not isinstance(reply,dict) or set(reply)!={"items"} or not isinstance(reply["items"],list):
        raise ValueError("Unexpected response")
    expected = {r["id"] for r in rows}
    result = {}
    for part in reply["items"]:
        if (not isinstance(part,dict) or set(part)!=set(FIELDS) or
            any(not isinstance(t,str) or not t.isprintable() or not t.strip() or len(t)>500 or BLOCKED.search(t)
                for t in part.values())):
            raise ValueError("Invalid content")
        key = part["id"]
        if key not in expected or key in result:
            raise ValueError("Wrong reference")
        result[key] = "{title}\n{action}\nRationale: {reason}\nLimitations: {limits}".format(**part)
    if set(result)!=expected:
        raise ValueError("Incomplete suggestions")
    return result


class AuthenticationRequired(OSError):
    """A fixed diagnostic without any response body or credential material."""


def request(endpoint, data=None, token_file=None):
    """Connect directly without proxy discovery, redirects or a remote fallback."""
    headers = {"Content-Type":"application/json"}
    if token_file is not None:
        path = Path(token_file)
        if path.is_symlink() or path.is_junction():
            raise ValueError("Invalid credentials file")
        if path.is_file():
            with path.open("rb") as source:
                token = source.read(4097).strip()
            if not 0<len(token)<=4096 or not re.fullmatch(rb"[\x21-\x7e]+",token):
                raise ValueError("Invalid credentials file")
            headers["Authorization"]="Bearer "+token.decode("ascii")
    connection = HTTPConnection("host.docker.internal" if os.getenv("KASHIF_ENV")=="desktop" else "127.0.0.1",1234,timeout=TIMEOUT if data else 3)
    try:
        connection.request("POST" if data else "GET",endpoint,json.dumps(data).encode() if data else None,headers)
        response = connection.getresponse()
        if response.status in (401,403):
            raise AuthenticationRequired()
        if response.status!=200:
            raise OSError("Local model unavailable")
        raw = response.read(65537)
        if len(raw)>65536:
            raise ValueError("Response too large")
        return json.loads(raw,object_pairs_hook=unique)
    except HTTPException:
        raise OSError("Local transport error") from None
    finally:
        connection.close()


def diagnostic(release,token_file):
    try:
        reply = request("/v1/models",token_file=token_file)
        return "ready" if any(v["id"]==release for v in reply["data"]) else "not_listed"
    except AuthenticationRequired:
        return "credentials"
    except OSError:
        return "offline"
    except (ValueError,KeyError,TypeError,RecursionError):
        return "invalid"


def generate(release,rows,token_file=None):
    """No tools or conversation memory. Require fully referenced structured output."""
    if not 1<=len(rows)<=MAX_ITEMS:
        raise ValueError("Select one to four items")
    entry = dict(type="object",additionalProperties=False,required=list(FIELDS),
                 properties={k:dict(type="string") for k in FIELDS})
    schema = dict(type="object",required=["items"],additionalProperties=False,
                  properties=dict(items=dict(type="array",items=entry)))
    prompt = ("Write concise defensive remediation guidance in English. Return one item per id. "
              "Use exactly its id, a short title, a safe mitigation action, a reason, and limits of "
              "the evidence. No code, tools, URLs, instructions to scan, or new facts. "
              "Each field must be a short single line. Return JSON only.")
    body = dict(model=release,temperature=0,max_tokens=1400,stream=False,
        messages=[dict(role="system",content=prompt),dict(role="user",content=json.dumps(rows))],
        response_format=dict(type="json_schema",json_schema=dict(name="guidance",strict=True,schema=schema)))
    # This R1 chat template spends the response budget on reasoning before emitting JSON.
    # Keep the schema, citation validation and one-request boundary for both transports.
    direct = release == RELEASE
    if direct:
        body.pop("messages")
        body["max_tokens"] = 80 + 90 * len(rows)
        body["prompt"] = (
            prompt + " Each text field: 2 to 6 words. No reasoning.\nInput: " + json.dumps(rows)
            + '\nOutput format: {"items":[{"id":"F1","title":"...","action":"...","reason":"...","limits":"..."}]}'
            + "\nInclude every input id exactly once.\nOutput JSON:\n"
        )
    response = request("/v1/completions" if direct else "/v1/chat/completions",body,token_file)
    try:
        choice = response["choices"][0]
        if choice["finish_reason"]!="stop" or choice.get("tool_calls") or choice.get("message",{}).get("tool_calls"):
            raise ValueError("Unexpected response")
        text = choice["text"] if direct else choice["message"]["content"]
        return validate(rows,json.loads(text,object_pairs_hook=unique))
    except (AttributeError,TypeError,KeyError,IndexError,RecursionError):
        raise ValueError("Malformed response") from None
