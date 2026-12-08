#!/usr/bin/env python3
"""
Spotify Boutons — raccourcis clavier globaux.

Ce petit programme tourne sur ton ordi et écoute le clavier, même quand tu es
dans un jeu ou une autre fenêtre :

    Ctrl + Alt + 1 … 9, 0   → lance tes 10 premiers boutons
    Ctrl + Alt + <touche>   → lance le bouton qui a cette touche perso
    Ctrl + Alt + →  / ←     → musique suivante / précédente
    Ctrl + Alt + Espace     → pause / reprendre
    Ctrl + Alt + ↑  / ↓     → volume + / -

Les boutons viennent du fichier buttons.json (sur la page : ⚙ Réglages →
« Exporter mes boutons », puis mets le fichier à côté de ce programme).

Installation :  pip install pynput
Lancement    :  python spotify_raccourcis.py
"""
import base64
import hashlib
import http.server
import json
import secrets
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

try:
    from pynput import keyboard
except ImportError:
    sys.exit("Il manque le module pynput. Installe-le avec :  pip install pynput")

CLIENT_ID = "5cfe9401dbde4246af2c5875653e23ca"
REDIRECT_URI = "http://127.0.0.1:8888/"  # déjà enregistrée dans ton app Spotify
SCOPES = "user-modify-playback-state user-read-playback-state"
HERE = Path(__file__).resolve().parent
BUTTONS_FILE = HERE / "buttons.json"
TOKEN_FILE = Path.home() / ".spotify_boutons_token.json"
MOD = "<ctrl>+<alt>+"


# ---------------------------------------------------------------- Connexion
def token_request(data):
    body = urllib.parse.urlencode({"client_id": CLIENT_ID, **data}).encode()
    req = urllib.request.Request("https://accounts.spotify.com/api/token", data=body,
                                 headers={"Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req) as r:
        tok = json.load(r)
    old = load_token() or {}
    tok["refresh_token"] = tok.get("refresh_token") or old.get("refresh_token")
    tok["expires_at"] = time.time() + tok["expires_in"]
    TOKEN_FILE.write_text(json.dumps(tok))
    return tok


def load_token():
    try:
        return json.loads(TOKEN_FILE.read_text())
    except (OSError, ValueError):
        return None


def login():
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    got = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            got["code"] = (q.get("code") or [None])[0]
            got["error"] = (q.get("error") or [None])[0]
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            msg = "C'est bon ! Tu peux fermer cette page." if got["code"] else "Connexion refusée."
            self.wfile.write(f"<h2 style='font-family:sans-serif'>{msg}</h2>".encode())

        def log_message(self, *args):
            pass

    try:
        server = http.server.HTTPServer(("127.0.0.1", 8888), Handler)
    except OSError:
        sys.exit("Le port 8888 est déjà utilisé : ferme la page lancée avec « python -m http.server 8888 » puis relance.")

    url = "https://accounts.spotify.com/authorize?" + urllib.parse.urlencode({
        "client_id": CLIENT_ID, "response_type": "code", "redirect_uri": REDIRECT_URI, "scope": SCOPES,
        "code_challenge_method": "S256", "code_challenge": challenge,
    })
    print("Connexion à Spotify dans ton navigateur…")
    webbrowser.open(url)
    while not got:
        server.handle_request()
    server.server_close()
    if not got.get("code"):
        sys.exit("Connexion annulée.")
    token_request({"grant_type": "authorization_code", "code": got["code"],
                   "redirect_uri": REDIRECT_URI, "code_verifier": verifier})
    print("Connecté ✅")


def access_token():
    tok = load_token()
    if not tok:
        login()
        tok = load_token()
    if time.time() > tok["expires_at"] - 60:
        tok = token_request({"grant_type": "refresh_token", "refresh_token": tok["refresh_token"]})
    return tok["access_token"]


# ---------------------------------------------------------------- API Spotify
def api(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request("https://api.spotify.com/v1" + path, data=data, method=method, headers={
        "Authorization": "Bearer " + access_token(), "Content-Type": "application/json",
    })
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"null")
        except ValueError:
            return e.code, None


def play(uri):
    body = {"uris": [uri]} if uri.startswith(("spotify:track:", "spotify:episode:")) else {"context_uri": uri}
    status, _ = api("PUT", "/me/player/play", body)
    if status == 404:  # aucun appareil actif : on prend le premier disponible
        _, d = api("GET", "/me/player/devices")
        devices = (d or {}).get("devices") or []
        if not devices:
            print("❌ Aucun appareil Spotify trouvé. Ouvre Spotify quelque part.")
            return
        status, _ = api("PUT", "/me/player/play?device_id=" + devices[0]["id"], body)
    if status >= 400:
        print(f"❌ Erreur {status} (il faut Spotify Premium)")


def toggle_pause():
    status, d = api("GET", "/me/player")
    playing = status == 200 and d and d.get("is_playing")
    api("PUT", "/me/player/pause" if playing else "/me/player/play")
    print("⏸ Pause" if playing else "▶ Reprise")


def change_volume(delta):
    status, d = api("GET", "/me/player")
    if status != 200 or not d or not d.get("device"):
        return
    vol = max(0, min(100, (d["device"].get("volume_percent") or 50) + delta))
    api("PUT", f"/me/player/volume?volume_percent={vol}")
    print(f"🔊 Volume {vol}%")


# ---------------------------------------------------------------- Raccourcis
def run(action, label):
    def wrapper():
        def go():
            try:
                print("→", label)
                action()
            except Exception as e:  # on ne veut jamais que le programme s'arrête
                print("❌", e)
        threading.Thread(target=go, daemon=True).start()
    return wrapper


def load_buttons():
    if not BUTTONS_FILE.exists():
        print(f"(Pas de {BUTTONS_FILE.name} à côté du programme : seuls les raccourcis de lecture marchent.)")
        return []
    data = json.loads(BUTTONS_FILE.read_text(encoding="utf-8"))
    return data["buttons"] if isinstance(data, dict) else data


def main():
    access_token()  # se connecte la première fois
    buttons = load_buttons()
    hotkeys = {
        MOD + "<right>": run(lambda: api("POST", "/me/player/next"), "Musique suivante"),
        MOD + "<left>": run(lambda: api("POST", "/me/player/previous"), "Musique précédente"),
        MOD + "<space>": run(toggle_pause, "Pause / reprendre"),
        MOD + "<up>": run(lambda: change_volume(10), "Volume +"),
        MOD + "<down>": run(lambda: change_volume(-10), "Volume -"),
    }
    print("\nRaccourcis :")
    n = 0
    for b in buttons:
        key = (b.get("key") or "").lower()
        if not key and n < 10:
            key = str((n + 1) % 10)
            n += 1
        if not key or (MOD + key) in hotkeys:
            continue
        hotkeys[MOD + key] = run(lambda uri=b["uri"]: play(uri), b["name"])
        print(f"  Ctrl+Alt+{key.upper():<3} {b['name']}")
    print("  Ctrl+Alt+→/←  musique suivante / précédente")
    print("  Ctrl+Alt+Espace  pause")
    print("  Ctrl+Alt+↑/↓  volume")
    print("\nLe programme tourne. Ferme cette fenêtre (ou Ctrl+C) pour l'arrêter.")
    with keyboard.GlobalHotKeys(hotkeys) as h:
        h.join()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
