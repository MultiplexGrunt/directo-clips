// GET /api/asset?tag=<tag>&name=<clip_NN.mp4|thumb_NN.jpg>
// Sirve un asset del release para la vista previa (<video> / <img>).
// Los assets de GitHub se sirven como application/octet-stream con
// Content-Disposition: attachment, y el navegador no los reproduce
// en linea; este proxy los re-sirve con el Content-Type correcto y
// soporta Range (el navegador pide los trozos que necesita).
// Solo se admiten releases de trabajos de la app (tags clips-*/dl-*) y
// archivos clip_NN.mp4 / thumb_NN.jpg. El repo es publico, asi que no
// hace falta token: se sigue la URL publica de descarga del release.
export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const { tag, name } = req.query || {};
  const repo = process.env.GITHUB_REPO || "MultiplexGrunt/directo-clips";
  if (!tag || !/^(clips|dl)-\d{8}-\d{4}-[a-z0-9]{4}$/.test(tag)) {
    return res.status(400).json({ error: "Tag inválido" });
  }
  if (!name || !/^(clip_\d+\.mp4|thumb_\d+\.jpg)$/.test(name)) {
    return res.status(400).json({ error: "Archivo inválido" });
  }
  const type = name.endsWith(".mp4") ? "video/mp4" : "image/jpeg";
  const url = `https://github.com/${repo}/releases/download/${tag}/${name}`;
  const headers = {};
  if (req.headers.range) headers.Range = req.headers.range;
  let upstream;
  try {
    upstream = await fetch(url, { headers, redirect: "follow" });
  } catch (e) {
    return res.status(502).json({ error: "No se pudo bajar el archivo de GitHub" });
  }
  if (!upstream.ok && upstream.status !== 206) {
    return res.status(upstream.status === 404 ? 404 : 502).json({ error: "Archivo no encontrado" });
  }
  const out = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=86400",
  };
  if (upstream.headers.get("content-length")) {
    out["Content-Length"] = upstream.headers.get("content-length");
  }
  if (upstream.headers.get("content-range")) {
    out["Content-Range"] = upstream.headers.get("content-range");
  }
  res.writeHead(upstream.status, out);
  if (upstream.body) {
    const reader = upstream.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
    } catch (e) {
      // El cliente cerró la conexión (p. ej. cambió de clip): no es error.
    } finally {
      try { reader.releaseLock(); } catch (e) {}
    }
  }
  res.end();
}
