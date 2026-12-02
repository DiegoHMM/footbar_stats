"""Incremental sync of Footbar sessions for every player in players.json.

For each player:
1. Refreshes the OAuth token. Footbar refresh tokens are single-use, so the new
   one is saved IMMEDIATELY (GitHub secret via `gh`, or .secrets/ locally).
2. Lists all sessions, fetches details only for new ones (plus recent ones,
   which may get RPE/goals filled in later), within a per-run request budget
   shared by all players (the free plan allows 100 requests/week per app).
3. Writes sanitized JSON to data/<player>/sessions/<id>.json.
4. Every PHOTO_REFRESH_DAYS, downloads the Footbar profile picture to
   docs/img/players/<player>.<ext>. Only the picture is used from the profile:
   no other profile field is read into or written to the repository.

Then builds docs/data/players.json and docs/data/<player>.json for the dashboard.

The repository is public, so personal fields (location, tracker, description)
are dropped before anything is written. Tokens are never printed.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import pathlib
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from footbar import ApiError, download, get, load_dotenv, mask, token_request  # noqa: E402

load_dotenv()  # local runs: client id/secret from .env

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLAYERS_FILE = ROOT / "players.json"
DATA_DIR = ROOT / "data"
SITE_DIR = ROOT / "docs" / "data"
PHOTO_DIR = ROOT / "docs" / "img" / "players"
PHOTO_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
PHOTO_REFRESH_DAYS = int(os.environ.get("PHOTO_REFRESH_DAYS", "30"))
LOCAL_SECRETS = ROOT / ".secrets"

PRIVATE_FIELDS = {"location", "tracker_data", "description"}
MAX_DETAILS = int(os.environ.get("MAX_DETAILS_PER_RUN", "60"))
REFETCH_DAYS = int(os.environ.get("REFETCH_DAYS", "2"))

# In Actions the workflow passes every repository secret as JSON, so adding a
# player only needs a new secret, not a workflow change.
SECRETS = json.loads(os.environ.get("SECRETS_JSON") or "{}")


class PlayerError(Exception):
    pass


def secret(name: str) -> str:
    value = (SECRETS.get(name) or os.environ.get(name) or "").strip()
    if not value:
        sys.exit(f"Secret/variável ausente: {name}")
    return value


def load_players() -> list[dict]:
    return json.loads(PLAYERS_FILE.read_text(encoding="utf-8"))


def sessions_dir(player: dict) -> pathlib.Path:
    return DATA_DIR / player["slug"] / "sessions"


def load_refresh_token(player: dict) -> str:
    token = (SECRETS.get(player["secret"]) or os.environ.get(player["secret"]) or "").strip()
    if token:
        return token
    local = LOCAL_SECRETS / f"{player['slug']}.json"
    if local.exists():
        return json.loads(local.read_text())["refresh_token"]
    raise PlayerError(f"sem refresh token (secret {player['secret']}). Rode scripts/authorize.py.")


def save_refresh_token(player: dict, token: str) -> None:
    if os.environ.get("GITHUB_ACTIONS") == "true":
        # GH_TOKEN (a PAT with Secrets: write) must be in the environment.
        subprocess.run(
            ["gh", "secret", "set", player["secret"], "--repo", os.environ["GITHUB_REPOSITORY"]],
            input=token.encode(), check=True, capture_output=True,
        )
        print(f"  refresh token rotacionado em {player['secret']}.")
    else:
        LOCAL_SECRETS.mkdir(exist_ok=True)
        (LOCAL_SECRETS / f"{player['slug']}.json").write_text(json.dumps({"refresh_token": token}, indent=2))
        print(f"  refresh token rotacionado em .secrets/{player['slug']}.json.")


def refresh_access_token(player: dict) -> tuple[str, int | None]:
    try:
        tokens = token_request({
            "client_id": secret("FOOTBAR_CLIENT_ID"),
            "client_secret": secret("FOOTBAR_CLIENT_SECRET"),
            "grant_type": "refresh_token",
            "refresh_token": load_refresh_token(player),
        })
    except ApiError as e:
        if "invalid_grant" in e.body:
            raise PlayerError("refresh token inválido/expirado ou acesso revogado. "
                              f"Rode scripts/authorize.py --player {player['slug']}.") from None
        raise
    mask(tokens["access_token"])
    mask(tokens["refresh_token"])
    try:
        save_refresh_token(player, tokens["refresh_token"])
    except subprocess.CalledProcessError as e:
        sys.exit("ERRO ao salvar o novo refresh token (o antigo já foi invalidado). Confira o GH_PAT e "
                 f"rode scripts/authorize.py --player {player['slug']}. stderr: {e.stderr.decode()[:200]}")
    return tokens["access_token"], (tokens.get("user") or {}).get("id")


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


def write_session(path: pathlib.Path, detail: dict) -> None:
    path.write_text(json.dumps(sanitize(detail), indent=2, ensure_ascii=False, sort_keys=True) + "\n",
                    encoding="utf-8")


def parse_date(value: str | None) -> dt.datetime | None:
    if not value:
        return None
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def photo_files(slug: str) -> list[pathlib.Path]:
    return sorted(PHOTO_DIR.glob(f"{slug}.*")) if PHOTO_DIR.exists() else []


def update_photo(player: dict, token: str, user_id: int | None) -> None:
    """Download the Footbar profile picture, at most every PHOTO_REFRESH_DAYS."""
    slug = player["slug"]
    state_file = DATA_DIR / slug / "photo.json"
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {}
    if state.get("checked_at"):
        age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(state["checked_at"])
        # after a failed attempt retry sooner, but not on every daily run (each try costs a request)
        if age.days < (3 if state.get("failed") else PHOTO_REFRESH_DAYS):
            return
    if not user_id:
        return
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    state_file.parent.mkdir(parents=True, exist_ok=True)
    # mark the attempt first: if anything below fails, the next try waits 3 days
    state_file.write_text(json.dumps({"checked_at": now, "failed": True}, indent=2) + "\n", encoding="utf-8")
    profile = get("/v1/profile/detail/", token, {"user_id": user_id})
    url = profile.get("profile_pic")  # the only profile field used
    state = {"checked_at": now}
    if not url:
        for f in photo_files(slug):
            f.unlink()
        print("  sem foto no perfil da Footbar.")
    else:
        if url.startswith("/"):
            url = "https://api.footbar.com" + url
        content, ctype = download(url)
        ext = PHOTO_TYPES.get(ctype)
        if not ext:
            raise ValueError(f"tipo de imagem não suportado: {ctype or 'desconhecido'}")
        target = PHOTO_DIR / f"{slug}.{ext}"
        if not (target.exists() and target.read_bytes() == content):
            PHOTO_DIR.mkdir(parents=True, exist_ok=True)
            for f in photo_files(slug):
                f.unlink()
            target.write_bytes(content)
            print(f"  foto atualizada: {target.relative_to(ROOT)}")
    state_file.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")


def sync_player(player: dict, budget: int) -> int:
    """Returns how many detail requests were used."""
    folder = sessions_dir(player)
    folder.mkdir(parents=True, exist_ok=True)
    token, user_id = refresh_access_token(player)
    try:
        update_photo(player, token, user_id)
    except Exception as e:  # a missing photo must never break the stats sync
        print(f"::warning::{player['slug']}: foto não atualizada ({type(e).__name__}: {str(e)[:120]})")

    remote = list_sessions(token)
    remote_ids = {int(s["id"]) for s in remote}
    local_ids = {int(p.stem) for p in folder.glob("*.json")}
    print(f"  sessões na Footbar: {len(remote_ids)} | já salvas: {len(local_ids)}")

    now = dt.datetime.now(dt.timezone.utc)
    recent = {
        int(s["id"]) for s in remote
        if (d := parse_date(s.get("start_date"))) and (now - d).days < REFETCH_DAYS
    }
    new_ids = sorted(remote_ids - local_ids, reverse=True)  # newest first
    to_fetch = (new_ids + sorted((recent & local_ids) - set(new_ids)))[:budget]

    fetched = 0
    for sid in to_fetch:
        try:
            detail = unwrap(get("/v2/session/detail/", token, {"id": sid}))
        except ApiError as e:
            if e.status == 429:
                print("::warning::Limite de requisições atingido; o restante fica para a próxima execução.")
                break
            raise
        fetched += 1
        if detail is None:
            print(f"::warning::Sessão {sid} sem detalhe; ignorada.")
            continue
        write_session(folder / f"{sid}.json", detail)

    # Sessions deleted on Footbar are removed here too (only when the list looks complete).
    removed = 0
    if remote_ids:
        for sid in local_ids - remote_ids:
            (folder / f"{sid}.json").unlink()
            removed += 1

    pending = len(remote_ids - {int(p.stem) for p in folder.glob("*.json")})
    print(f"  detalhes baixados: {fetched} | removidas: {removed} | pendentes: {pending}")
    return fetched


def main() -> None:
    players = load_players()
    only = os.environ.get("PLAYER")
    budget, failed = MAX_DETAILS, []
    for player in players:
        if only and player["slug"] != only:
            continue
        print(f"[{player['slug']}]")
        try:
            budget -= sync_player(player, max(budget, 0))
        except PlayerError as e:
            print(f"::error::{player['slug']}: {e}")
            failed.append(player["slug"])
    build_site_data()
    if failed:
        sys.exit(f"Falha em: {', '.join(failed)}")


def build_site_data() -> None:
    SITE_DIR.mkdir(parents=True, exist_ok=True)
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    index = []
    for player in load_players():
        folder = sessions_dir(player)
        folder.mkdir(parents=True, exist_ok=True)
        sessions = []
        for p in folder.glob("*.json"):
            # Re-normalize every stored file, so a fix to unwrap/PRIVATE_FIELDS also cleans old data.
            session = unwrap(json.loads(p.read_text(encoding="utf-8")))
            if session is None:
                p.unlink()
                continue
            write_session(p, session)
            sessions.append(sanitize(session))
        sessions.sort(key=lambda s: s.get("start_date") or "")

        out = SITE_DIR / f"{player['slug']}.json"
        payload = {"player": player["name"], "sessions": sessions}
        old = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
        # Only bump updated_at when the data really changed (keeps commits meaningful).
        payload["updated_at"] = old.get("updated_at") if old.get("sessions") == sessions else now
        out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        photo = next(iter(photo_files(player["slug"])), None)
        index.append({"slug": player["slug"], "name": player["name"],
                      # ?v= changes with the image content, so browsers drop a cached old photo
                      "photo": f"img/players/{photo.name}?v={hashlib.sha1(photo.read_bytes()).hexdigest()[:8]}" if photo else None,
                      "sessions": len(sessions), "updated_at": payload["updated_at"]})
        print(f"docs/data/{player['slug']}.json: {len(sessions)} sessões")

    (SITE_DIR / "players.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    if "--build-only" in sys.argv:
        build_site_data()
    else:
        main()
