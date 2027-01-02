#!/usr/bin/env python3
"""MárcIA: outbound-only bridge. Python 3.10+, standard library; optional Vosk/ffmpeg."""
import argparse
import base64
import getpass
import json
import os
import re
import sqlite3
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

INSTANCE = "MarciaFinance"
REMOTE = "https://marcia.ultraviews.com.br/api/public/support-whatsapp-webhook"
HOME = Path.home() / ".marcia-whatsapp"
CONFIG = HOME / "config.json"

class HTTPError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(f"HTTP {code}")

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def request(url, headers, data=None, timeout=90):
    body = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json", **headers})
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=timeout) as r:
            raw = r.read(25_000_001)
    except urllib.error.HTTPError as e:
        raise HTTPError(e.code) from None
    if len(raw) > 25_000_000:
        raise ValueError("Resposta muito grande")
    return json.loads(raw)

def phone(value):
    result = re.sub(r"\D", "", value)
    if not re.fullmatch(r"[1-9][0-9]{9,14}", result):
        raise ValueError("Número inválido: informe DDI e DDD.")
    return result

def setup():
    HOME.mkdir(mode=0o700, exist_ok=True)
    HOME.chmod(0o700)
    if CONFIG.exists() and input("Substituir configuração local? [s/N] ").lower() != "s":
        return
    port = input("Porta local da Evolution [8080]: ").strip() or "8080"
    if not port.isdigit() or not 1 <= int(port) <= 65535:
        raise ValueError("Porta inválida")
    cfg = {"port": int(port), "evo_key": getpass.getpass("Chave da Evolution: ").strip(),
           "token": getpass.getpass("Token exclusivo MárcIA da Vercel: ").strip(),
           "phone": phone(input("Seu número pessoal autorizado (DDI+DDD): ")),
           "bot": phone(input("Número separado que será o bot (DDI+DDD): ")),
           "vosk_model": input("Pasta do modelo Vosk português (opcional): ").strip()}
    if not cfg["evo_key"] or len(cfg["token"]) < 40 or cfg["phone"] == cfg["bot"]:
        raise ValueError("Chaves ou números inválidos; use dois números diferentes.")
    fd = os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(cfg, f)
    CONFIG.chmod(0o600)
    print("Configuração salva com permissões privadas.")

class Worker:
    def __init__(self, cfg):
        self.cfg = cfg
        self.evo_url = f"http://127.0.0.1:{int(cfg['port'])}"
        self.model = None
        self.db = sqlite3.connect(HOME / "state.sqlite3")
        self.db.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER)")
        self.db.execute("CREATE TABLE IF NOT EXISTS done (id TEXT PRIMARY KEY, status TEXT, ts INTEGER)")
        self.db.execute("INSERT OR IGNORE INTO meta VALUES ('start', ?)", (int(time.time()),))
        self.db.commit()
        (HOME / "state.sqlite3").chmod(0o600)

    def evo(self, path, data=None):
        return request(self.evo_url + path, {"apikey": self.cfg["evo_key"]}, data, 30)

    def cloud(self, data, check=False):
        headers = {"x-marcia-local-worker": self.cfg["token"]}
        if check: headers["x-marcia-local-check"] = "1"
        return request(REMOTE, headers, data, timeout=15 if check else 90)

    def state(self):
        value = self.evo("/instance/connectionState/" + INSTANCE)
        return value.get("instance", {}).get("state") or value.get("state")

    def verify_bot(self):
        rows = self.evo("/instance/fetchInstances?instanceName=" + INSTANCE)
        if isinstance(rows, dict): rows = [rows]
        for row in rows:
            instance = row.get("instance", row)
            name = instance.get("name") or instance.get("instanceName")
            if name == INSTANCE:
                owner = str(instance.get("ownerJid") or instance.get("owner") or "").split("@")[0].split(":")[0]
                if owner == self.cfg["bot"]: return
        raise ValueError("Número da instância não corresponde ao bot configurado")

    def pair(self):
        try:
            if self.state() == "open":
                print("Instância já aberta. Não foi alterada."); return
        except HTTPError as e:
            if e.code != 404: raise
            self.evo("/instance/create", {"instanceName": INSTANCE,
                     "integration": "WHATSAPP-BAILEYS", "qrcode": True})
        q = self.evo("/instance/connect/" + INSTANCE)
        q = q.get("qrcode", q)
        code = q.get("base64")
        if code:
            img = base64.b64decode(code.split(",")[-1], validate=True)
            if not img.startswith(b"\x89PNG"):
                raise ValueError("QR retornado em formato inesperado")
            path = HOME / "qr.png"
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "wb") as f: f.write(img)
            print("Abra no PC e escaneie em Aparelhos conectados:", path)
            try: print(subprocess.check_output(["wslpath", "-w", str(path)], text=True).strip())
            except (OSError, subprocess.SubprocessError): pass
        else:
            print("Abra o Manager da Evolution, selecione somente MarciaFinance e escaneie o QR.")
        print("Depois execute --check. Se expirar, execute --pair novamente.")

    def messages(self):
        cutoff = self.db.execute("SELECT value FROM meta WHERE key='start'").fetchone()[0]
        result = []
        for page in range(1, 31):
            data = self.evo("/chat/findMessages/" + INSTANCE, {"where": {}, "page": page, "offset": 100})
            outer = data.get("messages", data) if isinstance(data, dict) else data
            records = outer.get("records", []) if isinstance(outer, dict) else outer
            if not isinstance(records, list): raise ValueError("Formato de mensagens inesperado")
            if not records: break
            result.extend(x for x in records if isinstance(x, dict) and timestamp(x) >= cutoff)
            if any(timestamp(x) < cutoff for x in records if isinstance(x, dict) and timestamp(x)):
                break
            if isinstance(outer, dict) and page >= int(outer.get("pages", 1)): break
            if not isinstance(outer, dict): break
        return sorted(result, key=timestamp)

    def media(self, item):
        data = self.evo("/chat/getBase64FromMediaMessage/" + INSTANCE,
                        {"message": item, "convertToMp4": False})
        if not isinstance(data, dict): raise ValueError("Mídia indisponível")
        data = data.get("data", data)
        b64 = data.get("base64", "").split(",")[-1]
        if len(b64) > 18_000_000: raise ValueError("Mídia muito grande")
        return base64.b64decode(b64, validate=True)

    def image(self, item):
        raw = self.media(item)
        # ffmpeg resizes receipts before the Vercel body limit.
        try:
            result = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-frames:v", "1",
                     "-vf", "scale=1600:1600:force_original_aspect_ratio=decrease",
                     "-q:v", "3", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"],
                     input=raw, capture_output=True, timeout=30, check=True)
            raw = result.stdout
        except (OSError, subprocess.SubprocessError): pass
        mime = ("jpeg" if raw.startswith(b"\xff\xd8") else "png" if raw.startswith(b"\x89PNG") else
                "webp" if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP" else None)
        if not mime or len(raw) > 2_500_000: raise ValueError("Imagem inválida ou grande demais")
        return f"data:image/{mime};base64," + base64.b64encode(raw).decode()

    def audio(self, item):
        path = self.cfg.get("vosk_model")
        if not path: raise ValueError("Transcrição local não configurada")
        from vosk import Model, KaldiRecognizer, SetLogLevel
        SetLogLevel(-1)
        if self.model is None: self.model = Model(path)
        raw = self.media(item)
        wav = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-t", "120",
                            "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1"],
                            input=raw, capture_output=True, timeout=45, check=True).stdout
        rec = KaldiRecognizer(self.model, 16000)
        texts = []
        for i in range(0, len(wav), 8000):
            if rec.AcceptWaveform(wav[i:i+8000]):
                texts.append(json.loads(rec.Result()).get("text", ""))
        texts.append(json.loads(rec.FinalResult()).get("text", ""))
        text = " ".join(texts).strip()
        if not text: raise ValueError("Áudio não reconhecido")
        return text

    def send(self, reply):
        self.evo("/message/sendText/" + INSTANCE, {"number": self.cfg["phone"], "text": reply})

    def process(self, item):
        key = item.get("key") or {}
        if key.get("fromMe") is not False: return
        jids = [key.get("remoteJid"), key.get("remoteJidAlt")]
        if any(isinstance(j, str) and j.endswith("@g.us") for j in jids): return
        if self.cfg["phone"] + "@s.whatsapp.net" not in jids: return
        mid = key.get("id")
        if not isinstance(mid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{6,150}", mid): return
        if self.db.execute("SELECT 1 FROM done WHERE id=?", (mid,)).fetchone(): return
        msg = item.get("message") or {}
        payload = {"instance": INSTANCE, "phone": self.cfg["phone"], "bot": self.cfg["bot"], "id": mid}
        try:
            if msg.get("imageMessage"):
                payload.update(message=msg["imageMessage"].get("caption") or "Comprovante enviado por imagem",
                               imageDataUrl=self.image(item))
            elif msg.get("audioMessage"):
                payload["message"] = self.audio(item)
            else:
                payload["message"] = msg.get("conversation") or (msg.get("extendedTextMessage") or {}).get("text")
                if not payload["message"]: return
            result = self.cloud(payload)
        except (ValueError, ImportError, subprocess.SubprocessError):
            result = {"status": "media_error", "reply": "Não consegui ler esta mídia. Envie uma foto mais nítida ou escreva o valor e a descrição."}
        # Commit before send: never automatically repeat an uncertain outbound send.
        self.db.execute("INSERT INTO done VALUES (?, ?, ?)", (mid, result.get("status", "unknown"), int(time.time())))
        self.db.commit()
        if result.get("reply"):
            try: self.send(result["reply"])
            except (OSError, HTTPError, ValueError): print("Resposta não confirmada; confira o WhatsApp e o app.", flush=True)
        print("Mensagem:", result.get("status"), flush=True)

    def heartbeat(self):
        return self.cloud({"instance": INSTANCE, "phone": self.cfg["phone"],
                           "bot": self.cfg["bot"], "heartbeat": True}, check=True)

    def run(self):
        print("Worker MárciA ativo. Nenhuma outra instância será modificada.", flush=True)
        last_heartbeat = float("-inf")
        while True:
            try:
                if self.state() == "open":
                    self.verify_bot()
                    if time.monotonic() - last_heartbeat >= 300:
                        last_heartbeat = time.monotonic()
                        try: self.heartbeat()
                        except (OSError, HTTPError, ValueError):
                            print("Monitoramento do worker indisponível; mantendo processamento.", flush=True)
                    for msg in self.messages(): self.process(msg)
                else:
                    # Connect retries without deleting/logging out any session.
                    self.evo("/instance/connect/" + INSTANCE)
                    print("WhatsApp desconectado. Se persistir, execute --pair.", flush=True)
                time.sleep(5)
            except (OSError, HTTPError, ValueError) as e:
                print("Conexão temporariamente indisponível:", type(e).__name__, getattr(e, "code", ""), flush=True)
                time.sleep(20)

def timestamp(item):
    try: return int(item.get("messageTimestamp", 0))
    except (TypeError, ValueError): return 0

def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    actions = parser.add_mutually_exclusive_group(required=True)
    for flag in ("setup", "pair", "check", "run"): actions.add_argument("--" + flag, action="store_true")
    args = parser.parse_args()
    if args.setup: setup(); return
    worker = Worker(json.loads(CONFIG.read_text()))
    try:
        if args.pair: worker.pair()
        elif args.check:
            state = worker.state()
            print("Evolution:", state)
            if state == "open": worker.verify_bot()
            print("MárciA:", worker.cloud({"instance": INSTANCE, "phone": worker.cfg["phone"], "bot": worker.cfg["bot"], "heartbeat": state == "open"}, check=True).get("status"))
        else: worker.run()
    except (OSError, HTTPError, ValueError) as e:
        raise SystemExit(f"Falha: {type(e).__name__} {getattr(e, 'code', '')}")

if __name__ == "__main__":
    main()
