// GET /api/status?tag=<tag>&since=<ISO>
// Devuelve el estado de un trabajo: si el release ya existe (done con
// los clips), o como va la corrida del workflow en GitHub Actions:
// estado, conclusion, paso actual, enlace al run y, si fallo, que paso
// fallo y por que. El frontend guarda el trabajo en localStorage y
// reanuda el polling al volver a entrar, asi que este endpoint es la
// fuente de verdad del estado.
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
      id: a.id,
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
    return res.status(200).json({ status: "failed", failed_reason: "La corrida terminó pero no publicó ningún clip ni video." });
  }

  // 2. Si no, ¿cómo va la corrida del workflow?
  // El tag no viene en la API de runs, asi que se busca la corrida de
  // workflow_dispatch creada a partir de `since` (con 2 min de tolerancia
  // por diferencia de relojes). Si hay varias, la mas antigua despues de
  // `since` es la de este trabajo.
  const runs = await gh(`/repos/${repo}/actions/workflows/clip.yml/runs?per_page=10`);
  if (runs.ok) {
    const data = await runs.json();
    const sinceMs = since ? Date.parse(since) : 0;
    const list = (data.workflow_runs || []).filter(
      (r) =>
        r.event === "workflow_dispatch" &&
        (!sinceMs || Date.parse(r.created_at) >= sinceMs - 120000)
    );
    const run = list[list.length - 1];
    if (run) {
      const out = {
        status: run.status, // queued | in_progress | completed | waiting | requested
        conclusion: run.conclusion,
        run_url: run.html_url,
        run_id: run.id,
        created_at: run.created_at,
      };
      // Detalle de pasos del job que de verdad corre (los demas quedan
      // "skipped" por el `if` del modo).
      const jobs = await gh(`/repos/${repo}/actions/runs/${run.id}/jobs?per_page=10`);
      if (jobs.ok) {
        const jd = await jobs.json();
        const job = (jd.jobs || []).find((j) => j.conclusion !== "skipped") || (jd.jobs || [])[0];
        if (job) {
          out.job_url = job.html_url;
          const steps = (job.steps || []).map((s) => ({
            name: s.name,
            status: s.status,
            conclusion: s.conclusion,
          }));
          out.steps = steps;
          const current =
            steps.find((s) => s.status === "in_progress") ||
            steps.filter((s) => s.status === "completed").pop();
          out.current_step = current ? current.name : null;
          out.stage = stageFromStep(out.current_step, run.status);
          const failed = steps.find(
            (s) => s.conclusion === "failure" || s.conclusion === "cancelled"
          );
          if (failed) {
            out.failed_step = failed.name;
            out.failed_reason =
              failed.conclusion === "cancelled"
                ? `El paso "${failed.name}" se canceló antes de terminar.`
                : `El paso "${failed.name}" terminó con error.`;
          }
        }
      }
      if (run.status === "completed" && run.conclusion !== "success") {
        return res.status(200).json({
          ...out,
          status: "failed",
          failed_reason:
            out.failed_reason ||
            "La corrida terminó sin éxito. Revisa el enlace al run para ver el log.",
        });
      }
      if (!out.stage) out.stage = run.status === "queued" ? "queued" : "working";
      return res.status(200).json(out);
    }
  }
  return res.status(200).json({ status: "queued", stage: "queued" });
}

// Traduce el nombre del paso de GitHub a una etapa que el frontend
// muestra como "En cola → Descargando → Analizando → Cortando →
// Publicando → Listo".
function stageFromStep(stepName, runStatus) {
  if (!stepName) return runStatus === "queued" ? "queued" : "working";
  const map = [
    ["Validar entradas", "queued"],
    ["Herramientas", "preparing"],
    ["Conseguir video", "downloading"],
    ["Bajar video de YouTube", "downloading"],
    ["Metricas de YouTube", "analyzing"],
    ["Analizar y cortar", "cutting"],
    ["Publicar clips", "publishing"],
    ["Publicar video", "publishing"],
    ["Actualizar virales", "working"],
    ["Publicar cambios", "working"],
  ];
  for (const [prefix, stage] of map) {
    if (stepName.startsWith(prefix)) return stage;
  }
  return "working";
}
