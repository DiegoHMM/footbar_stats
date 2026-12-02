"""Shared helpers for the Footbar API (stdlib only)."""
from __future__ import annotations

import json
import os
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


def mask(value: str) -> None:
    """Hide a secret from GitHub Actions logs (no-op locally)."""
    if value and os.environ.get("GITHUB_ACTIONS") == "true":
        print(f"::add-mask::{value}")
