export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const { mode, youtube_url, drive_url, clips, length } = req.body || {};
  if (mode !== "clips" && mode !== "download") {
    return res.status(400).json({ error: "Modo inválido (clips o download)" });
  }
  if (!youtube_url || !/youtu\.?be/.test(youtube_url)) {
    return res.status(400).json({ error: "URL de YouTube inválida" });
  }
  if (mode === "clips" && (!drive_url || !/drive\.google\.com/.test(drive_url))) {
    return res.status(400).json({ error: "Falta el enlace de Google Drive con el video" });
  }
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO || "MultiplexGrunt/directo-clips";
  if (!token) {
    return res.status(500).json({ error: "Falta configurar GITHUB_TOKEN en el servidor" });
  }
  const rand = Math.random().toString(36).slice(2, 6);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const prefix = mode === "download" ? "dl" : "clips";
  const tag = `${prefix}-${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}-${rand}`;
  const since = now.toISOString();
  const r = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/clip.yml/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ref: "main",
        inputs: {
          mode,
          youtube_url,
          drive_url: drive_url || "",
          clips: String(clips || 5),
          length: String(length || 30),
          tag,
        },
      }),
    }
  );
  if (!r.ok) {
    const t = await r.text();
    return res.status(502).json({ error: `GitHub rechazó el inicio (${r.status}): ${t.slice(0, 200)}` });
  }
  return res.status(200).json({ tag, since, mode });
}
