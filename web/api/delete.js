// POST /api/delete {tag, asset_id, asset_name}
// Borra un clip (asset) del release de GitHub y actualiza momentos.json
// para que el clip ya no aparezca en los resultados. Usa GITHUB_TOKEN
// del servidor; el token nunca sale al cliente.
// Solo se admiten releases de trabajos de la app (tags clips-*/dl-*) y
// assets clip_NN.mp4, para no borrar nada fuera de un trabajo.
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const { tag, asset_id, asset_name } = req.body || {};
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO || "MultiplexGrunt/directo-clips";
  if (!token) {
    return res.status(500).json({ error: "Falta configurar GITHUB_TOKEN en el servidor" });
  }
  if (!tag || !/^(clips|dl)-\d{8}-\d{4}-[a-z0-9]{4}$/.test(tag)) {
    return res.status(400).json({ error: "Tag inválido" });
  }
  const id = Number(asset_id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "asset_id inválido" });
  }
  if (!asset_name || !/^clip_\d+\.mp4$/.test(asset_name)) {
    return res.status(400).json({ error: "Solo se pueden borrar clips (clip_NN.mp4)" });
  }
  const gh = (path, accept, method, body) =>
    fetch(`https://api.github.com${path}`, {
      method: method || "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: accept || "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body } : {}),
    });

  // 1. Confirmar que el release y el asset existen y coinciden.
  const rel = await gh(`/repos/${repo}/releases/tags/${tag}`);
  if (!rel.ok) {
    return res.status(404).json({ error: "No se encontró el release de ese trabajo" });
  }
  const release = await rel.json();
  const asset = (release.assets || []).find((a) => a.id === id);
  if (!asset) {
    // El asset ya no está: el frontend igual lo quita de la lista.
    return res.status(200).json({ ok: true, deleted: asset_name, alreadyGone: true });
  }
  if (asset.name !== asset_name) {
    return res.status(400).json({ error: "El asset no coincide con el nombre" });
  }

  // 2. Borrar el asset del release.
  const del = await gh(`/repos/${repo}/releases/assets/${id}`, null, "DELETE");
  if (!del.ok && del.status !== 204) {
    const t = await del.text().catch(() => "");
    return res.status(502).json({ error: `GitHub no pudo borrar el asset (${del.status}): ${t.slice(0, 150)}` });
  }

  // 3. Mejor esfuerzo: actualizar momentos.json sin el clip borrado,
  // para que no vuelva a aparecer al consultar el estado.
  let momentosUpdated = false;
  try {
    const summaryAsset = (release.assets || []).find((a) => a.name === "momentos.json");
    if (summaryAsset) {
      const s = await gh(
        `/repos/${repo}/releases/assets/${summaryAsset.id}`,
        "application/octet-stream"
      );
      if (s.ok) {
        const j = await s.json();
        const kept = (j.moments || []).filter((m) => m.file !== asset_name);
        if (kept.length !== (j.moments || []).length) {
          j.moments = kept;
          const up = await fetch(
            `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets?name=momentos.json`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                Accept: "application/vnd.github+json",
              },
              body: JSON.stringify(j),
            }
          );
          if (up.ok) {
            // Borrar el momentos.json viejo (el nuevo ya subió).
            await gh(`/repos/${repo}/releases/assets/${summaryAsset.id}`, null, "DELETE");
            momentosUpdated = true;
          }
        } else {
          momentosUpdated = true; // el clip ya no estaba en momentos.json
        }
      }
    }
  } catch (e) {
    momentosUpdated = false;
  }

  return res.status(200).json({ ok: true, deleted: asset_name, momentosUpdated });
}
