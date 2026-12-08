#!/usr/bin/env python3
"""Directo Clips: consigue el archivo de video para cortar clips.

Prioridad (2026-12-07):
  1. YouTube directo con yt-dlp. El bloqueo de dic 2026 ya no se da en
     esta VM: yt-dlp 2026.10.26 bajo 30 s de un video sin bloqueo. Se
     prueban varios selectores de formato en orden hasta que uno funcione
     (el generico bv+ba a veces no encuentra formato; 134+140 si).
  2. Google Drive (respaldo): solo si YouTube falla y se paso --drive-url.

Uso:
    python3 fetch_video.py --youtube-url URL [--drive-url URL] --out video.mp4

Imprime FUENTE: youtube o FUENTE: drive para que el log del workflow
deje claro que via se uso. Sale con codigo 1 si no se pudo conseguir
el video por ninguna via (mensaje claro en ese caso).
"""
import argparse
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Selectores en orden: el generico primero (mejor calidad <=720p), luego
# el explicito verificado el 2026-12-07, luego el ultimo recurso.
FORMAT_SELECTORS = (
    "bv[height<=720]+ba/b[height<=720]",
    "134+140",
    "best[height<=720]/best",
)

# Clientes de YouTube a probar si el error huele a bloqueo de bot.
PLAYER_CLIENTS = (None, "android", "tv", "ios")


def sh(cmd, timeout=None):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def ffprobe_duration(video_path):
    r = sh(["ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", video_path],
           timeout=120)
    try:
        return float((r.stdout or "").strip())
    except ValueError:
        return 0.0


def looks_like_bot_block(stderr):
    err = (stderr or "").lower()
    return any(k in err for k in ("bot", "sign in", "inicia sesi", "reload",
                                  "cookies", "login required"))


def try_ytdlp(url, out_path):
    """Intenta descargar de YouTube con yt-dlp. Devuelve (ok, ultimo_error)."""
    base = ["yt-dlp"]
    if os.path.exists("cookies.txt"):
        base += ["--cookies", "cookies.txt"]
    last_err = ""
    for sel in FORMAT_SELECTORS:
        for client in PLAYER_CLIENTS:
            extra = (["--extractor-args", f"youtube:player_client={client}"]
                     if client else [])
            print(f"  yt-dlp: formato {sel}"
                  + (f" (cliente {client})" if client else ""), flush=True)
            try:
                r = sh(base + extra + ["-f", sel, "--retries", "3",
                                       "--merge-output-format", "mp4",
                                       "-o", out_path, url], timeout=1800)
            except subprocess.TimeoutExpired:
                print("  Tiempo agotado en este intento.", flush=True)
                last_err = "timeout"
                continue
            if r.returncode == 0 and os.path.exists(out_path):
                if (os.path.getsize(out_path) > 0
                        and ffprobe_duration(out_path) > 0):
                    return True, ""
            last_err = "\n".join(
                ln for ln in (r.stderr or "").splitlines()
                if not ln.startswith("WARNING:")).strip()[-400:]
            print(f"  Fallo: {last_err[:200]}", flush=True)
            if not looks_like_bot_block(r.stderr):
                # El formato no existe o el video no esta: otro cliente no
                # lo arregla; se pasa al siguiente selector.
                break
    return False, last_err


def try_drive(drive_url, out_path, max_gb):
    """Baja de Drive con drive_download.py. Devuelve (ok, error)."""
    from drive_download import download, extract_file_id
    file_id = extract_file_id(drive_url)
    if not file_id:
        return False, "No se pudo sacar el ID de archivo del enlace de Drive."
    try:
        download(file_id, out_path, max_gb)
    except SystemExit as e:
        return False, str(e)
    except Exception as e:  # noqa: BLE001 - cualquier fallo de red/IO
        return False, str(e)
    if not os.path.exists(out_path) or os.path.getsize(out_path) == 0:
        return False, "La descarga de Drive quedo en 0 bytes."
    return True, ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--youtube-url", required=True,
                    help="URL del video de YouTube")
    ap.add_argument("--drive-url", default="",
                    help="Enlace de Google Drive (respaldo si YouTube falla)")
    ap.add_argument("--out", required=True,
                    help="Ruta donde guardar el video")
    ap.add_argument("--max-gb", type=float, default=4.0,
                    help="Tamano maximo aceptado en GB (def. 4)")
    args = ap.parse_args()

    print(f"Video de YouTube: {args.youtube_url}", flush=True)
    ok, err = try_ytdlp(args.youtube_url, args.out)
    if ok:
        print(f"FUENTE: youtube ({os.path.getsize(args.out) / 1024 / 1024:.1f} MB)",
              flush=True)
        return

    print("YouTube directo fallo"
          + (f": {err}" if err else "") + ".", flush=True)
    if args.drive_url:
        print("Respaldo: intentando con Google Drive...", flush=True)
        ok, err2 = try_drive(args.drive_url, args.out, args.max_gb)
        if ok:
            print(f"FUENTE: drive ({os.path.getsize(args.out) / 1024 / 1024:.1f} MB)",
                  flush=True)
            return
        print(f"Drive tambien fallo: {err2}", flush=True)
    raise SystemExit(
        "No se pudo conseguir el video: YouTube directo fallo"
        + (f" ({err})" if err else "")
        + (" y el respaldo de Drive tambien." if args.drive_url
           else " y no se paso enlace de Drive como respaldo.")
        + " Revisa que el video de YouTube sea publico.")


if __name__ == "__main__":
    main()
