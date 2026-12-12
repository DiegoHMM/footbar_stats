"""Register a player from GitHub Actions (see .github/workflows/add-player.yml).

The player opens docs/convite.html, authorizes the app and gets a one-time
"<code>.<verifier>" string (the OAuth code plus the PKCE verifier created in
their browser). This script exchanges it for tokens, saves the refresh token as
a repository secret and adds the player to players.json.

Inputs are read from the event file, not from the environment, because Actions
prints the environment of every step in the (public) logs.
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from authorize import DEFAULT_REDIRECT, secret_name  # noqa: E402
from footbar import ApiError, mask, token_request  # noqa: E402
from sync import PLAYERS_FILE, load_players, save_refresh_token, secret  # noqa: E402

# docs/data/<slug>.json would overwrite these files of the site.
RESERVED = {"demo", "players"}


def main() -> None:
    event = json.loads(pathlib.Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    inputs = event.get("inputs") or {}
    combined = (inputs.get("codigo") or "").strip()
    mask(combined)
    slug = (inputs.get("jogador") or "").strip().lower()
    name = " ".join((inputs.get("nome") or "").split())
    reauthorize = str(inputs.get("reautorizar")).lower() == "true"

    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,30}", slug):
        sys.exit("::error::O identificador deve ter só letras minúsculas sem acento, números e hífen (ex.: joao).")
    if slug in RESERVED:
        sys.exit(f"::error::O identificador '{slug}' é reservado. Escolha outro.")
    code, _, verifier = combined.rpartition(".")
    if not code or not re.fullmatch(r"[A-Za-z0-9_-]{43,128}", verifier):
        sys.exit("::error::Código incompleto. Copie o código inteiro mostrado na página depois do Authorize.")
    mask(code)
    mask(verifier)

    players = load_players()
    existing = next((p for p in players if p["slug"] == slug), None)
    if existing and not reauthorize:
        sys.exit(f"::error::O jogador '{slug}' já existe. Use outro identificador ou marque 'Reautorizar'.")
    if reauthorize and not existing:
        sys.exit(f"::error::O jogador '{slug}' não existe. Confira o identificador ou desmarque 'Reautorizar'.")
    entry = existing or {"slug": slug, "name": name or slug, "secret": secret_name(slug, players)}
    if existing and name:
        entry["name"] = name

    try:
        tokens = token_request({
            "client_id": secret("FOOTBAR_CLIENT_ID"),
            "client_secret": secret("FOOTBAR_CLIENT_SECRET"),
            "code": code,
            "code_verifier": verifier,
            "grant_type": "authorization_code",
            "redirect_uri": DEFAULT_REDIRECT,
            "scope": "read",
        })
    except ApiError as e:
        sys.exit(f"::error::A Footbar recusou o código (ele vale só 60 s). Peça um novo e rode de novo. {e}")
    mask(tokens["access_token"])
    mask(tokens["refresh_token"])

    try:
        save_refresh_token(entry, tokens["refresh_token"])
    except subprocess.CalledProcessError as e:
        sys.exit("::error::Não consegui salvar o secret. Confira se o GH_PAT é válido e tem permissão de "
                 f"Secrets, e peça um código novo. {e.stderr.decode()[:200]}")

    user_id = (tokens.get("user") or {}).get("id") or tokens.get("user_id")
    if user_id:
        entry["user_id"] = user_id
    if not existing:
        players.append(entry)
    PLAYERS_FILE.write_text(json.dumps(players, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Jogador '{slug}' registrado em players.json.")


if __name__ == "__main__":
    main()
