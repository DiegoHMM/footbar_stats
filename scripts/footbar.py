"""Shared helpers for the Footbar API (stdlib only)."""
from __future__ import annotations

import json
import os
import pathlib
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.footbar.com"
TOKEN_URL = f"{API}/oauth/token/"
AUTHORIZE_URL = f"{API}/oauth/authorize/"
USER_AGENT = "footbar-stats-sync/1.0"


class ApiError(Exception):
    def __init__(self, status: int, body: str):
        super().__init__(f"HTTP {status}: {body[:300]}")
        self.status = status
        self.body = body


def _request(req: urllib.request.Request) -> dict:
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Accept", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            if resp.headers.get("Deprecation"):
                print(f"::warning::Endpoint deprecated: {req.full_url} (Sunset: {resp.headers.get('Sunset')})")
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise ApiError(e.code, e.read().decode("utf-8", "replace")) from None


def token_request(fields: dict) -> dict:
    data = urllib.parse.urlencode(fields).encode()
    req = urllib.request.Request(TOKEN_URL, data=data, method="POST")
    req.add_header("Content-Type", "application/x-www-form-urlencoded")
    req.add_header("Cache-Control", "no-cache")
    return _request(req)


def get(path_or_url: str, access_token: str, params: dict | None = None) -> dict:
    url = path_or_url if path_or_url.startswith("http") else f"{API}{path_or_url}"
    if params:
        url += ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
    req = urllib.request.Request(url)
    req.add_header("Authorization", f"Bearer {access_token}")
    return _request(req)


def load_dotenv(path: pathlib.Path | None = None) -> None:
    """Load KEY=VALUE lines from the repo's .env into os.environ (local runs only).

    Variables already set in the environment win. Supports comments (#), blank
    lines, an optional `export ` prefix and single/double quotes around values.
    """
    path = path or pathlib.Path(__file__).resolve().parent.parent / ".env"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.removeprefix("export ").partition("=")
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        os.environ.setdefault(key, value)


def download(url: str, max_bytes: int = 5_000_000) -> tuple[bytes, str]:
    """GET a binary file (e.g. a profile picture). Returns (content, content-type)."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes:
                raise ApiError(413, f"file larger than {max_bytes} bytes")
            return data, resp.headers.get("Content-Type", "").split(";")[0].strip().lower()
    except urllib.error.HTTPError as e:
        raise ApiError(e.code, e.read().decode("utf-8", "replace")) from None


def mask(value: str) -> None:
    """Hide a secret from GitHub Actions logs (no-op locally)."""
    if value and os.environ.get("GITHUB_ACTIONS") == "true":
        print(f"::add-mask::{value}")
