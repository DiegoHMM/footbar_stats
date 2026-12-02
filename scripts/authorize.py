"""OAuth authorization of a player (run locally, once per player).

Your own account (browser on this machine):
    python scripts/authorize.py --player diego --name "Diego"

A friend on another device (you send them a link, they send back the code):
    python scripts/authorize.py --player joao --name "João" --remote

The script registers the player in players.json, exchanges the code for tokens
and prints the refresh token plus the name of the repository secret to create.

FOOTBAR_CLIENT_ID and FOOTBAR_CLIENT_SECRET are read from the environment or
from a .env file at the repo root (see .env.example); missing ones are prompted.
"""
from __future__ import annotations

import argparse
import base64
import getpass
import hashlib
import http.server
import json
import os
import pathlib
import re
import secrets
import sys
import threading
import urllib.parse
import webbrowser

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from footbar import AUTHORIZE_URL, ApiError, load_dotenv, token_request  # noqa: E402

DEFAULT_REDIRECT = "https://diegohmm.github.io/footbar_stats/callback.html"
LOCAL_PORT = 8765
ROOT = pathlib.Path(__file__).resolve().parent.parent
PLAYERS_FILE = ROOT / "players.json"
SECRETS_DIR = ROOT / ".secrets"


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    return verifier, challenge


def wait_for_code(expected_state: str, listen: bool) -> str:
    """Code arrives via the local server (forwarded by callback.html) or pasted in the terminal."""
    result: dict[str, str] = {}
    done = threading.Event()
    server = None

    if listen:
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                code = qs.get("code", [""])[0]
                ok = bool(code) and qs.get("state", [""])[0] == expected_state
                self.send_response(200 if ok else 400)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                msg = "Autorizado! Pode fechar esta aba e voltar ao terminal." if ok else "Código ou state inválido."
                self.wfile.write(f"<h2 style='font-family:sans-serif'>{msg}</h2>".encode())
                if ok:
                    result["code"] = code
                    done.set()

            def log_message(self, *args):
                pass

        server = http.server.HTTPServer(("127.0.0.1", LOCAL_PORT), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()

    def manual():
        code = sys.stdin.readline().strip()
        if code and not done.is_set():
            result["code"] = code
            done.set()

    threading.Thread(target=manual, daemon=True).start()
    done.wait()
    if server:
        server.shutdown()
    return result["code"]


def secret_name(slug: str, players: list[dict]) -> str:
    for p in players:
        if p["slug"] == slug:
            return p["secret"]
    return "FOOTBAR_REFRESH_TOKEN_" + slug.upper().replace("-", "_")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--player", required=True, help="identificador curto, ex.: joao (vira parte da URL)")
    ap.add_argument("--name", help="nome exibido no site (padrão: o identificador)")
    ap.add_argument("--remote", action="store_true", help="o jogador autoriza em outro aparelho")
    args = ap.parse_args()
    load_dotenv()

    slug = args.player.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,30}", slug):
        sys.exit("--player deve ter só letras minúsculas, números e hífen (ex.: joao).")
    players = json.loads(PLAYERS_FILE.read_text(encoding="utf-8")) if PLAYERS_FILE.exists() else []
    existing = next((p for p in players if p["slug"] == slug), None)
    name = args.name or (existing or {}).get("name") or slug

    client_id = os.environ.get("FOOTBAR_CLIENT_ID") or input("Client ID: ").strip()
    client_secret = os.environ.get("FOOTBAR_CLIENT_SECRET") or getpass.getpass("Client secret: ").strip()
    redirect_uri = os.environ.get("FOOTBAR_REDIRECT_URI", DEFAULT_REDIRECT)

    verifier, challenge = pkce_pair()
    state = ("remote-" if args.remote else "local-") + secrets.token_urlsafe(16)
    url = AUTHORIZE_URL + "?" + urllib.parse.urlencode({
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "scope": "read",
        "state": state,
    })

    if args.remote:
        print(f"\nEnvie este link para {name}:\n\n{url}\n")
        print(f"{name} deve abrir o link, entrar na conta Footbar DELE e clicar em Authorize.")
        print("A página mostra um código: ele vale só 60 s. Cole o código aqui assim que receber:")
    else:
        print(f"\nAbrindo o navegador. Se não abrir, acesse:\n{url}\n")
        print("Aguardando autorização no navegador (ou cole o código aqui e tecle Enter)...")
        webbrowser.open(url)

    code = wait_for_code(state, listen=not args.remote)
    try:
        tokens = token_request({
            "client_id": client_id,
            "client_secret": client_secret,
            "code": code,
            "code_verifier": verifier,
            "grant_type": "authorization_code",
            "redirect_uri": redirect_uri,
            "scope": "read",
        })
    except ApiError as e:
        sys.exit(f"Falha ao trocar o código (ele vale só 60 s; rode de novo): {e}")

    secret = secret_name(slug, players)
    user_id = (tokens.get("user") or {}).get("id") or tokens.get("user_id")
    if existing:
        existing["name"] = name
        entry = existing
    else:
        entry = {"slug": slug, "name": name, "secret": secret}
        players.append(entry)
    if user_id:
        entry["user_id"] = user_id  # used by the sync to fetch the profile (photo, flag, nickname...)
    PLAYERS_FILE.write_text(json.dumps(players, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    SECRETS_DIR.mkdir(exist_ok=True)
    (SECRETS_DIR / f"{slug}.json").write_text(json.dumps({"refresh_token": tokens["refresh_token"]}, indent=2))

    print(f"\nPronto! Jogador '{slug}' ({name}) registrado em players.json.")
    print(f"Crie/atualize o secret {secret} no GitHub com o valor abaixo (não compartilhe):\n")
    print(tokens["refresh_token"])
    print(f"\n(Também salvo em .secrets/{slug}.json, que está no .gitignore.)")
    if not existing:
        print("Depois faça commit e push do players.json para o sync incluir o jogador.")
    print("O refresh token é de uso único: não rode o sync local depois de colar no GitHub.")


if __name__ == "__main__":
    main()
