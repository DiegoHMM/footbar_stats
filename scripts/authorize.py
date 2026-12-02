"""One-time OAuth authorization (run locally).

Opens the Footbar consent screen, receives the authorization code (forwarded by
docs/callback.html to a tiny local server), exchanges it for tokens and prints
the refresh token to paste into the FOOTBAR_REFRESH_TOKEN repository secret.

Usage:
    python scripts/authorize.py
Env (optional, otherwise prompted): FOOTBAR_CLIENT_ID, FOOTBAR_CLIENT_SECRET,
FOOTBAR_REDIRECT_URI.
"""
from __future__ import annotations

import base64
import getpass
import hashlib
import http.server
import json
import os
import pathlib
import secrets
import sys
import threading
import urllib.parse
import webbrowser

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from footbar import AUTHORIZE_URL, ApiError, token_request  # noqa: E402

DEFAULT_REDIRECT = "https://diegohmm.github.io/footbar_stats/callback.html"
LOCAL_PORT = 8765
ROOT = pathlib.Path(__file__).resolve().parent.parent
SECRETS_FILE = ROOT / ".secrets" / "footbar_tokens.json"


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    return verifier, challenge


def wait_for_code(expected_state: str) -> str:
    result: dict[str, str] = {}
    done = threading.Event()

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            code = qs.get("code", [""])[0]
            state = qs.get("state", [""])[0]
            ok = bool(code) and state == expected_state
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
    print("Aguardando autorização no navegador (ou cole o código aqui e tecle Enter)...")

    def manual():
        code = sys.stdin.readline().strip()
        if code and not done.is_set():
            result["code"] = code
            done.set()

    threading.Thread(target=manual, daemon=True).start()
    done.wait()
    server.shutdown()
    return result["code"]


def main() -> None:
    client_id = os.environ.get("FOOTBAR_CLIENT_ID") or input("Client ID: ").strip()
    client_secret = os.environ.get("FOOTBAR_CLIENT_SECRET") or getpass.getpass("Client secret: ").strip()
    redirect_uri = os.environ.get("FOOTBAR_REDIRECT_URI", DEFAULT_REDIRECT)

    verifier, challenge = pkce_pair()
    state = "local-" + secrets.token_urlsafe(16)
    url = AUTHORIZE_URL + "?" + urllib.parse.urlencode({
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "scope": "read",
        "state": state,
    })
    print(f"\nAbrindo o navegador. Se não abrir, acesse:\n{url}\n")
    webbrowser.open(url)

    code = wait_for_code(state)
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
        sys.exit(f"Falha ao trocar o código (ele vale só 60 s): {e}")

    SECRETS_FILE.parent.mkdir(exist_ok=True)
    SECRETS_FILE.write_text(json.dumps({"refresh_token": tokens["refresh_token"]}, indent=2))
    print("\nPronto! Crie/atualize o secret FOOTBAR_REFRESH_TOKEN no GitHub com o valor abaixo:\n")
    print(tokens["refresh_token"])
    print(f"\n(Também salvo em {SECRETS_FILE}, que está no .gitignore.)")
    print("Atenção: o refresh token é de uso único. Não rode o sync local depois de colar no GitHub.")


if __name__ == "__main__":
    main()
