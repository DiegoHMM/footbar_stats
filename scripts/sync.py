"""Incremental sync of Footbar sessions for every player in players.json.

For each player:
1. Refreshes the OAuth token. Footbar refresh tokens are single-use, so the new
   one is saved IMMEDIATELY (GitHub secret via `gh`, or .secrets/ locally).
2. Lists all sessions, fetches details only for new ones (plus recent ones,
   which may get RPE/goals filled in later), within a per-run request budget
   shared by all players (the free plan allows 100 requests/week per app).
3. Writes sanitized JSON to data/<player>/sessions/<id>.json.
4. Every PHOTO_REFRESH_DAYS, reads the Footbar profile and keeps only card
   fields: the picture (docs/img/players/<player>.<ext>), the country flag
   (docs/img/flags/<player>.<ext>) and nickname, preferred foot, preferred
   position and strength (data/<player>/profile.json). Personal fields (full
   name, birth date, gender, height, weight) are never written.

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
FLAG_DIR = ROOT / "docs" / "img" / "flags"
PHOTO_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/svg+xml": "svg"}
# The only profile fields published (see the module docstring).
PROFILE_FIELDS = ("nickname", "fav_foot", "fav_position", "strength")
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
    user_id = (tokens.get("user") or {}).get("id") or tokens.get("user_id")
    return tokens["access_token"], user_id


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


def photo_files(slug: str, folder: pathlib.Path = PHOTO_DIR) -> list[pathlib.Path]:
    return sorted(folder.glob(f"{slug}.*")) if folder.exists() else []


def save_image(url: str | None, folder: pathlib.Path, slug: str, label: str) -> None:
    """Download url to folder/<slug>.<ext>; remove the image when the profile has none."""
    if not url:
        for f in photo_files(slug, folder):
            f.unlink()
        return
    if url.startswith("/"):
        url = "https://api.footbar.com" + url
    content, ctype = download(url)
    ext = PHOTO_TYPES.get(ctype)
    if not ext:
        raise ValueError(f"{label}: tipo de imagem não suportado: {ctype or 'desconhecido'}")
    target = folder / f"{slug}.{ext}"
    if target.exists() and target.read_bytes() == content:
        return
    folder.mkdir(parents=True, exist_ok=True)
    for f in photo_files(slug, folder):
        f.unlink()
    target.write_bytes(content)
    print(f"  {label} atualizada: {target.relative_to(ROOT)}")


def update_profile(player: dict, token: str, user_id: int | None) -> None:
    """Card data from the Footbar profile, at most every PHOTO_REFRESH_DAYS."""
    slug = player["slug"]
    state_file = DATA_DIR / slug / "profile.json"
    legacy = DATA_DIR / slug / "photo.json"  # earlier name of the state file
    if not state_file.exists() and legacy.exists():
        legacy.rename(state_file)
    state = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else {}
    if state.get("checked_at") and all(k in state for k in PROFILE_FIELDS):
        age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(state["checked_at"])
        # after a failed attempt retry sooner, but not on every daily run (each try costs a request)
        if age.days < (3 if state.get("failed") else PHOTO_REFRESH_DAYS):
            return
    user_id = user_id or player.get("user_id")
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    state_file.parent.mkdir(parents=True, exist_ok=True)
    # mark the attempt first (keeping the last good fields): a failure waits 3 days to retry
    state_file.write_text(json.dumps({**state, "checked_at": now, "failed": True}, indent=2) + "\n", encoding="utf-8")
    if not user_id:
        print("  perfil: o ID do usuário não veio na renovação do token; tentando sem ele.")
    profile = get("/v1/profile/detail/", token, {"user_id": user_id} if user_id else None)
    if isinstance(profile.get("results"), list):  # paginated shape, like the session endpoints
        profile = profile["results"][0] if profile["results"] else {}
    # field names only (no values), to diagnose what the API sends
    print(f"  perfil: campos recebidos: {', '.join(sorted(profile)) or 'nenhum'}")
    fields = {k: profile.get(k) or None for k in PROFILE_FIELDS}
    errors = []
    for url, folder, label in ((profile.get("profile_pic"), PHOTO_DIR, "foto"),
                               (profile.get("country_flag"), FLAG_DIR, "bandeira")):
        try:
            save_image(url, folder, slug, label)
        except Exception as e:
            errors.append(f"{label}: {type(e).__name__}: {str(e)[:100]}")
    state_file.write_text(json.dumps({"checked_at": now, **fields, **({"failed": True} if errors else {})},
                                     indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    if errors:
        raise RuntimeError("; ".join(errors))


def sync_player(player: dict, budget: int) -> int:
    """Returns how many detail requests were used."""
    folder = sessions_dir(player)
    folder.mkdir(parents=True, exist_ok=True)
    token, user_id = refresh_access_token(player)
    try:
        update_profile(player, token, user_id)
    except Exception as e:  # profile/photo problems must never break the stats sync
        print(f"::warning::{player['slug']}: perfil não atualizado ({type(e).__name__}: {str(e)[:160]})")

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
        # ?v= changes with the image content, so browsers drop a cached old image
        def img(folder: pathlib.Path, web: str) -> str | None:
            f = next(iter(photo_files(player["slug"], folder)), None)
            return f"{web}/{f.name}?v={hashlib.sha1(f.read_bytes()).hexdigest()[:8]}" if f else None

        prof_file = DATA_DIR / player["slug"] / "profile.json"
        prof = json.loads(prof_file.read_text(encoding="utf-8")) if prof_file.exists() else {}
        index.append({"slug": player["slug"], "name": player["name"],
                      "photo": img(PHOTO_DIR, "img/players"), "flag": img(FLAG_DIR, "img/flags"),
                      **{k: prof.get(k) for k in PROFILE_FIELDS},
                      "sessions": len(sessions), "updated_at": payload["updated_at"]})
        print(f"docs/data/{player['slug']}.json: {len(sessions)} sessões")

    (SITE_DIR / "players.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    if "--build-only" in sys.argv:
        build_site_data()
    else:
        main()
