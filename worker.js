// Secrets: API_KEY, APP_PASSWORD. Vars: CREATOR, ALLOWED_CREATORS ("user:123,group:456")
const RBX = "https://apis.roblox.com";
const json = (d, s = 200) => Response.json(d, { status: s });

async function rbx(env, path, init = {}) {
  const r = await fetch(RBX + path, { ...init, headers: { "x-api-key": env.API_KEY } });
  if (!r.ok) throw Object.assign(new Error("Roblox " + r.status + ": " + (await r.text()).slice(0, 150)), { status: r.status });
  return r.json();
}

async function upload(env, id) {
  let info;
  try { info = await rbx(env, "/assets/v1/assets/" + id); }
  catch (e) { if (e.status === 403 || e.status === 404) return { skip: "privat / tidak ada izin" }; throw e; }
  const c = info.creationContext?.creator || {};
  const owner = c.userId ? "user:" + c.userId : "group:" + c.groupId;
  if (!env.ALLOWED_CREATORS.split(",").map(s => s.trim()).includes(owner))
    return { skip: "bukan milik/izin (" + owner + ")" };

  const kind = String(info.assetType || "").toLowerCase();
  if (!/animation|audio|image|decal/.test(kind)) return { skip: "tipe tidak didukung: " + info.assetType };

  const d = await rbx(env, "/asset-delivery-api/v1/assetId/" + id);
  if (!d.location) return { skip: "tidak bisa diunduh" };
  const bytes = new Uint8Array(await (await fetch(d.location)).arrayBuffer());
  const head = String.fromCharCode(...bytes.slice(0, 8));

  let assetType, mime, ext;
  if (kind.includes("animation")) [assetType, mime, ext] = ["Animation", "model/x-rbxm", "rbxm"];
  else if (kind.includes("audio")) [assetType, mime, ext] = head.startsWith("OggS") ? ["Audio", "audio/ogg", "ogg"] : ["Audio", "audio/mpeg", "mp3"];
  else if (head.includes("PNG")) [assetType, mime, ext] = ["Image", "image/png", "png"];
  else if (bytes[0] === 0xff && bytes[1] === 0xd8) [assetType, mime, ext] = ["Image", "image/jpeg", "jpg"];
  else return { skip: "format gambar tidak didukung" };

  const [type, target] = env.CREATOR.split(":");
  const form = new FormData();
  form.append("request", JSON.stringify({
    assetType,
    displayName: (info.displayName || "asset " + id).slice(0, 50),
    description: "Reupload dari " + id,
    creationContext: { creator: type === "group" ? { groupId: target } : { userId: target } },
  }));
  form.append("fileContent", new Blob([bytes], { type: mime }), "file." + ext);
  const op = await rbx(env, "/assets/v1/assets", { method: "POST", body: form });
  return { op: op.path.split("/").pop(), name: info.displayName };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!env.APP_PASSWORD || req.headers.get("x-pass") !== env.APP_PASSWORD) return json({ error: "Password salah" }, 401);
    if (!env.API_KEY || !env.CREATOR || !env.ALLOWED_CREATORS) return json({ error: "Variable Worker belum lengkap" }, 500);
    try {
      if (url.pathname === "/ping") return json({ ok: true, creator: env.CREATOR });
      const id = url.searchParams.get("id") || "";
      if (!/^[\w-]+$/.test(id)) return json({ error: "ID tidak valid" }, 400);
      if (url.pathname === "/upload" && req.method === "POST") {
        if (!/^\d+$/.test(id)) return json({ error: "ID tidak valid" }, 400);
        return json(await upload(env, id));
      }
      if (url.pathname === "/op") {
        const o = await rbx(env, "/assets/v1/operations/" + id);
        if (o.error) return json({ error: o.error.message }, 502);
        return json({ done: !!o.done, newId: o.response?.assetId });
      }
      return json({ error: "Not found" }, 404);
    } catch (e) { return json({ error: e.message }, e.status || 500); }
  },
};

