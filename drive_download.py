#!/usr/bin/env python3
"""Directo Clips: baja un archivo de video desde un enlace de Google Drive.

Uso:
    python3 drive_download.py --url "https://drive.google.com/file/d/ID/view?usp=sharing" \
        --out video.mp4

Acepta los formatos habituales de enlace de Drive:
  - https://drive.google.com/file/d/<ID>/view...
  - https://drive.google.com/open?id=<ID>
  - https://drive.google.com/uc?id=<ID>
  - https://drive.google.com/uc?export=download&id=<ID>

Los archivos grandes de Drive piden un token de confirmacion (la pagina
"Descargar de todos modos" / virus scan). Este script lo resuelve: primero
pide el archivo, si la respuesta es una pagina HTML con un `confirm=...`
o trae la cookie `download_warning`, repite la peticion con ese token.
Solo usa `requests` (ya instalado en el runner). No necesita sesion de
Google ni credenciales: el archivo debe ser publico ("cualquier persona
con el enlace").
"""
import argparse
import os
import re
import sys

import requests

UC_URL = "https://drive.google.com/uc?export=download"


def extract_file_id(url):
    """Saca el ID de archivo de cualquier forma de enlace de Drive."""
    m = re.search(r"/file/d/([A-Za-z0-9_-]+)", url)
    if m:
        return m.group(1)
    m = re.search(r"[?&]id=([A-Za-z0-9_-]+)", url)
    if m:
        return m.group(1)
    if re.fullmatch(r"[A-Za-z0-9_-]{20,}", url.strip()):
        return url.strip()
    return None


def find_confirm_token(resp):
    """Busca el token de confirmacion en la respuesta (HTML o cookies).

    Se prefiere el token del HTML (viene en el enlace/formulario de
    descarga); si no hay, se usa la cookie download_warning, que en
    Drive lleva el mismo token."""
    text = resp.text if hasattr(resp, "text") else ""
    m = re.search(r"confirm=([0-9A-Za-z_-]+)", text)
    if m:
        return m.group(1)
    m = re.search(r'name="confirm"\s+value="([^"]+)"', text)
    if m:
        return m.group(1)
    for k, v in resp.cookies.items():
        if k.startswith("download_warning"):
            return v
    return None


def is_html_error_page(resp):
    """True si la respuesta es una pagina HTML de error de Drive."""
    ctype = resp.headers.get("Content-Type", "")
    if "text/html" not in ctype:
        return False
    text = resp.text if hasattr(resp, "text") else ""
    markers = (
        "No se puede ver",
        "cannot be viewed",
        "no se puede descargar",
        "cannot be downloaded",
        "Se ha superado la cuota",
        "quota exceeded",
        "El archivo no existe",
        "file does not exist",
        "Solicitar acceso",
        "Request access",
    )
    return any(m.lower() in text.lower() for m in markers)


def download(file_id, out_path, max_gb=4.0):
    session = requests.Session()
    session.headers["User-Agent"] = (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    )
    params = {"id": file_id}
    resp = session.get(UC_URL, params=params, stream=True, timeout=120)
    if resp.status_code != 200:
        raise SystemExit(f"Drive respondio HTTP {resp.status_code} al pedir el archivo.")

    token = find_confirm_token(resp)
    if token:
        print("Archivo grande: confirmando descarga...", flush=True)
        params["confirm"] = token
        resp = session.get(UC_URL, params=params, stream=True, timeout=120)
        if resp.status_code != 200:
            raise SystemExit(
                f"Drive respondio HTTP {resp.status_code} tras la confirmacion.")

    if is_html_error_page(resp):
        raise SystemExit(
            "Drive no entrego el archivo: revisa que el enlace sea publico "
            "('cualquier persona con el enlace') y que el archivo exista. "
            "Si es un archivo muy descargado, puede ser cuota de Drive.")

    total = int(resp.headers.get("Content-Length") or 0)
    if total and total > max_gb * 1024 ** 3:
        raise SystemExit(
            f"El archivo pesa {total / 1024 ** 3:.1f} GB, mas del limite "
            f"de {max_gb:.0f} GB del runner.")

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    done = 0
    with open(out_path, "wb") as f:
        for chunk in resp.iter_content(chunk_size=1024 * 1024):
            if not chunk:
                continue
            f.write(chunk)
            done += len(chunk)
            if total:
                print(f"\rBajando: {done / 1024 / 1024:.0f} / "
                      f"{total / 1024 / 1024:.0f} MB", end="", flush=True)
    print(flush=True)
    size = os.path.getsize(out_path)
    if size == 0:
        raise SystemExit("La descarga quedo en 0 bytes.")
    print(f"Descargado: {out_path} ({size / 1024 / 1024:.1f} MB)", flush=True)
    return out_path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", required=True,
                    help="Enlace de Google Drive con el archivo de video")
    ap.add_argument("--out", required=True, help="Ruta donde guardar el video")
    ap.add_argument("--max-gb", type=float, default=4.0,
                    help="Tamano maximo aceptado en GB (def. 4)")
    args = ap.parse_args()
    file_id = extract_file_id(args.url)
    if not file_id:
        raise SystemExit("No se pudo sacar el ID de archivo del enlace de Drive.")
    print(f"Archivo de Drive: {file_id}", flush=True)
    download(file_id, args.out, args.max_gb)


if __name__ == "__main__":
    main()
