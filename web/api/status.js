export default async function handler(req, res) {
  const { tag, since } = req.query || {};
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO || "MultiplexGrunt/directo-clips";
  if (!token || !tag) {
    return res.status(400).json({ error: "Falta token o tag" });
  }
  const gh = (path, accept) =>
    fetch(`https://api.github.com${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: accept || "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });

  // 1. ¿Ya existe el release con los resultados?
  const rel = await gh(`/repos/${repo}/releases/tags/${tag}`);
  if (rel.ok) {
    const release = await rel.json();
    const assets = (release.assets || []).map((a) => ({
      name: a.name,
      download_url: a.browser_download_url,
      size: a.size,
    }));
    // Modo clips: hay momentos.json con el ranking.
    const summaryAsset = (release.assets || []).find((a) => a.name === "momentos.json");
    if (summaryAsset) {
      const s = await gh(
        `/repos/${repo}/releases/assets/${summaryAsset.id}`,
        "application/octet-stream"
      );
      if (s.ok) {
        const j = await s.json();
        return res.status(200).json({
          status: "done",
          mode: "clips",
          release_url: release.html_url,
          assets,
          video: j.video || {},
          moments: j.moments || [],
        });
      }
    }
    // Modo download: el release trae el video completo (video.mp4).
    const videoAsset = (release.assets || []).find(
      (a) => a.name === "video.mp4" || (/\.mp4$/i.test(a.name) && !/^clip_/i.test(a.name))
    );
    if (videoAsset) {
      return res.status(200).json({
        status: "done",
        mode: "download",
        release_url: release.html_url,
        download_url: videoAsset.browser_download_url,
        file_name: videoAsset.name,
        size: videoAsset.size,
      });
    }
    // Release existe pero sin los archivos esperados: la corrida termino
    // sin producir nada util.
    return res.status(200).json({ status: "failed" });
  }

  // 2. Si no, ¿cómo va la corrida del workflow?
  const runs = await gh(`/repos/${repo}/actions/workflows/clip.yml/runs?per_page=5`);
  if (runs.ok) {
    const data = await runs.json();
    const list = (data.workflow_runs || []).filter((r) => !since || r.created_at >= since);
    const run = list[0];
    if (run) {
      if (run.status === "completed" && run.conclusion !== "success") {
        return res.status(200).json({ status: "failed" });
      }
      return res.status(200).json({ status: run.status });
    }
  }
  return res.status(200).json({ status: "queued" });
}
