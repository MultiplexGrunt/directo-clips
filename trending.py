#!/usr/bin/env python3
"""Directo Clips: actualiza la lista de videos virales (web/trending.json).

Intenta leer las tendencias de YouTube con yt-dlp, sin llave de API y sin
costo. OJO: YouTube elimino la pagina de tendencias en 2025
(/feed/trending redirige al inicio), asi que hoy yt-dlp NO puede leerlas
desde ningun cliente (probado 2026-12-02: web, android, tv; /feed/trending,
/trending, /feed/explore y la pagina principal devuelven 0 videos).

Este script lo reintenta de todos modos (YouTube podria restaurar la
pagina) y, si nada funciona, escribe trending.json con la lista vacia y
una nota: la app muestra entonces "aun no hay datos" y el siguiente paso
real es una llave GRATUITA de YouTube Data API (cuota libre) guardada
como secreto YT_API_KEY, que permite pedir mostPopular por region
(US, MX, ES, BR, GB) y fusionar por vistas. Esa ruta NO esta implementada
aqui: hay que crear la llave primero.

Salida (web/trending.json, la app lo lee en /trending.json):
  {"generated_at": "...", "source": "youtube-trending|none",
   "videos": [{"id","title","channel","views","thumbnail","url"}], "note": "..."}
"""
import argparse
import json
import os
import subprocess
import sys
from datetime import datetime, timezone

CANDIDATES = [
    "https://www.youtube.com/feed/trending",
    "https://www.youtube.com/trending",
    "https://www.youtube.com/feed/explore",
]

NOTE_NO_SOURCE = (
    "YouTube ya no publica la pagina de tendencias que yt-dlp podia leer; "
    "para llenar esta lista hace falta una llave gratuita de YouTube Data "
    "API (mostPopular por region). Mientras tanto, pega cualquier link de "
    "YouTube en el formulario de abajo."
)


def fetch_flat(url, limit=50):
    """Lee una playlist/tab de YouTube con yt-dlp en modo plano."""
    cmd = ["yt-dlp", "--flat-playlist", "--dump-json",
           "--playlist-end", str(limit), "--no-warnings", url]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    videos = []
    for line in (r.stdout or "").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            d = json.loads(line)
        except json.JSONDecodeError:
            continue
        vid = d.get("id")
        if not vid:
            continue
        videos.append({
            "id": vid,
            "title": d.get("title") or "Video de YouTube",
            "channel": d.get("uploader") or d.get("channel") or "",
            "views": d.get("view_count") or 0,
            "thumbnail": (d.get("thumbnails") or [{}])[-1].get("url", ""),
            "url": f"https://www.youtube.com/watch?v={vid}",
        })
    return videos


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="web/trending.json")
    ap.add_argument("--limit", type=int, default=50)
    args = ap.parse_args()

    videos = []
    source = "none"
    for url in CANDIDATES:
        try:
            videos = fetch_flat(url, args.limit)
        except Exception as e:  # noqa: BLE001 - best-effort, se registra y sigue
            print(f"Tendencias {url}: fallo ({e})", flush=True)
            continue
        if videos:
            source = "youtube-trending"
            print(f"Tendencias OK desde {url}: {len(videos)} videos", flush=True)
            break
        print(f"Tendencias {url}: 0 videos", flush=True)

    # ordena por vistas y quita duplicados por id
    seen = set()
    uniq = []
    for v in sorted(videos, key=lambda x: x.get("views") or 0, reverse=True):
        if v["id"] in seen:
            continue
        seen.add(v["id"])
        uniq.append(v)

    data = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": source,
        "videos": uniq[: args.limit],
        "note": "" if uniq else NOTE_NO_SOURCE,
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"Escrito {args.out}: {len(data['videos'])} videos "
          f"(fuente: {source})", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
