"""Incremental sync of Footbar sessions into the repository.

1. Refreshes the OAuth token. Footbar refresh tokens are single-use, so the new
   one is saved IMMEDIATELY (GitHub secret via `gh`, or .secrets/ locally).
2. Lists all sessions, fetches details only for new ones (plus recent ones,
   which may get RPE/goals filled in later), within a per-run request budget.
3. Writes sanitized JSON to data/sessions/<id>.json and the consolidated
   docs/data/sessions.json read by the dashboard.

The repository is public, so personal fields (location, tracker, description)
are dropped before anything is written. Tokens are never printed.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import pathlib
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from footbar import ApiError, get, mask, token_request  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
SESSIONS_DIR = ROOT / "data" / "sessions"
SITE_DATA = ROOT / "docs" / "data" / "sessions.json"
LOCAL_SECRETS = ROOT / ".secrets" / "footbar_tokens.json"

PRIVATE_FIELDS = {"location", "tracker_data", "description"}
MAX_DETAILS = int(os.environ.get("MAX_DETAILS_PER_RUN", "60"))
REFETCH_DAYS = int(os.environ.get("REFETCH_DAYS", "2"))


def env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"Variável de ambiente ausente: {name}")
    return value


def load_refresh_token() -> str:
    token = os.environ.get("FOOTBAR_REFRESH_TOKEN", "").strip()
    if token:
        return token
    if LOCAL_SECRETS.exists():
        return json.loads(LOCAL_SECRETS.read_text())["refresh_token"]
    sys.exit("Sem refresh token. Rode scripts/authorize.py primeiro.")


def save_refresh_token(token: str) -> None:
    if os.environ.get("GITHUB_ACTIONS") == "true":
        # GH_TOKEN (a PAT with Secrets: write) must be in the environment.
        subprocess.run(
            ["gh", "secret", "set", "FOOTBAR_REFRESH_TOKEN", "--repo", env("GITHUB_REPOSITORY")],
            input=token.encode(), check=True, capture_output=True,
        )
        print("Refresh token rotacionado no secret do repositório.")
    else:
        LOCAL_SECRETS.parent.mkdir(exist_ok=True)
        LOCAL_SECRETS.write_text(json.dumps({"refresh_token": token}, indent=2))
        print(f"Refresh token rotacionado em {LOCAL_SECRETS}.")


def refresh_access_token() -> str:
    try:
        tokens = token_request({
            "client_id": env("FOOTBAR_CLIENT_ID"),
            "client_secret": env("FOOTBAR_CLIENT_SECRET"),
            "grant_type": "refresh_token",
            "refresh_token": load_refresh_token(),
        })
    except ApiError as e:
        if "invalid_grant" in e.body:
            sys.exit("Refresh token inválido/expirado. Rode scripts/authorize.py e atualize o secret.")
        raise
    mask(tokens["access_token"])
    mask(tokens["refresh_token"])
    try:
        save_refresh_token(tokens["refresh_token"])
    except subprocess.CalledProcessError as e:
        sys.exit("ERRO ao salvar o novo refresh token (o antigo já foi invalidado). "
                 f"Confira o secret GH_PAT e rode scripts/authorize.py de novo. stderr: {e.stderr.decode()[:200]}")
    return tokens["access_token"]


def list_sessions(token: str) -> list[dict]:
    results, url = [], "/v2/session/list/"
    while url:
        page = get(url, token)
        results.extend(page.get("results") or [])
        url = page.get("next")
    return results


def unwrap(payload: dict) -> dict | None:
    """/v2/session/detail/ answers with a paginated wrapper {count, results: [session]}."""
    if "results" in payload:
        results = payload.get("results") or []
        return results[0] if results else None
    return payload


def sanitize(detail: dict) -> dict:
    return {k: v for k, v in detail.items() if k not in PRIVATE_FIELDS}


def parse_date(value: str | None) -> dt.datetime | None:
    if not value:
        return None
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def main() -> None:
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    token = refresh_access_token()

    remote = list_sessions(token)
    remote_ids = {int(s["id"]) for s in remote}
    local_ids = {int(p.stem) for p in SESSIONS_DIR.glob("*.json")}
    print(f"Sessões na Footbar: {len(remote_ids)} | já salvas: {len(local_ids)}")

    now = dt.datetime.now(dt.timezone.utc)
    recent = {
        int(s["id"]) for s in remote
        if (d := parse_date(s.get("start_date"))) and (now - d).days < REFETCH_DAYS
    }
    new_ids = sorted(remote_ids - local_ids, reverse=True)  # newest first
    to_fetch = new_ids + sorted((recent & local_ids) - set(new_ids))
    to_fetch = to_fetch[:MAX_DETAILS]

    fetched = 0
    for sid in to_fetch:
        try:
            detail = unwrap(get("/v2/session/detail/", token, {"id": sid}))
        except ApiError as e:
            if e.status == 429:
                print("::warning::Limite de requisições atingido; o restante fica para a próxima execução.")
                break
            raise
        (SESSIONS_DIR / f"{sid}.json").write_text(
            json.dumps(sanitize(detail), indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
        fetched += 1

    # Sessions deleted on Footbar are removed here too (only when the list looks complete).
    removed = 0
    if remote_ids:
        for sid in local_ids - remote_ids:
            (SESSIONS_DIR / f"{sid}.json").unlink()
            removed += 1

    pending = len(remote_ids - {int(p.stem) for p in SESSIONS_DIR.glob("*.json")})
    print(f"Detalhes baixados: {fetched} | removidas: {removed} | pendentes: {pending}")
    build_site_data()


def write_session(path: pathlib.Path, detail: dict) -> None:
    path.write_text(json.dumps(sanitize(detail), indent=2, ensure_ascii=False, sort_keys=True) + "\n",
                    encoding="utf-8")


def build_site_data() -> None:
    sessions = []
    for p in SESSIONS_DIR.glob("*.json"):
        # Re-normalize every stored file, so a fix to unwrap/PRIVATE_FIELDS also cleans old data.
        session = unwrap(json.loads(p.read_text(encoding="utf-8")))
        if session is None:
            p.unlink()
            continue
        write_session(p, session)
        sessions.append(sanitize(session))
    sessions.sort(key=lambda s: s.get("start_date") or "")
    SITE_DATA.parent.mkdir(parents=True, exist_ok=True)
    SITE_DATA.write_text(json.dumps({
        "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "sessions": sessions,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"docs/data/sessions.json: {len(sessions)} sessões")


if __name__ == "__main__":
    if "--build-only" in sys.argv:
        build_site_data()
    else:
        main()
