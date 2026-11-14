"""Best-effort common credential/PII masking; not a complete DLP guarantee."""
import re

SECRET_KEY = re.compile(r"(?i)(?:password|passwd|secret|token|api[_-]?key|authorization|credential)")
PATTERNS = [
    re.compile(r"-----BEGIN (?:[A-Z ]*PRIVATE KEY)-----.*?-----END (?:[A-Z ]*PRIVATE KEY)-----", re.S),
    re.compile(r"(?i)\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+"),
    re.compile(r'''(?ix)["']?\b(?:password|passwd|secret|token|api[_-]?key|authorization|credential)["']?
                   \s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;}]+)'''),
    re.compile(r"\b(?:sk-[A-Za-z0-9_-]{12,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b"),
    re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
    re.compile(r"(?<!\d)(?:\+82[- ]?|0)1[016789][- ]?\d{3,4}[- ]?\d{4}(?!\d)"),
    re.compile(r"https?://[^\s/@]+:[^\s/@]+@", re.I),
]


def mask(text: str) -> str:
    for pattern in PATTERNS:
        text = pattern.sub("[REDACTED]", text)
    return text


def sanitize(value):
    if isinstance(value, str):
        return mask(value)
    if isinstance(value, list):
        return [sanitize(item) for item in value]
    if isinstance(value, dict):
        return {key: "[REDACTED]" if SECRET_KEY.search(key) and isinstance(item, str)
                else sanitize(item) for key, item in value.items()}
    return value


def clip_log(text: str, lines: int) -> tuple[str, bool]:
    limited = "".join(text.splitlines(keepends=True)[-lines:])
    clipped = limited.encode("utf-8")[:16 * 1024].decode("utf-8", errors="ignore")
    return clipped, clipped != text
