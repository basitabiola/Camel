// Camel 2.5 — api/image.js — Vercel serverless function (image generation).
// Secrets come from Vercel environment variables, never from this file:
//   CF_ACCOUNT_ID, CF_API_TOKEN, APP_PASSCODE
const crypto = require("crypto");

const MODEL = "@cf/black-forest-labs/flux-1-schnell";

const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 5; // max 5 images per minute per visitor
}

function same(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only." });

  const { APP_PASSCODE, CF_ACCOUNT_ID, CF_API_TOKEN } = process.env;
  if (!APP_PASSCODE || !CF_ACCOUNT_ID || !CF_API_TOKEN) {
    return res.status(500).json({ error: "Images not set up yet. Add CF_ACCOUNT_ID and CF_API_TOKEN in Vercel." });
  }

  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return res.status(429).json({ error: "Too many images. Wait a minute and try again." });

  const body = req.body || {};
  if (!same(body.passcode || "", APP_PASSCODE)) return res.status(401).json({ error: "Wrong passcode." });

  const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 2048) : "";
  if (!prompt) return res.status(400).json({ error: "Describe the image you want." });

  try {
    const url = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(CF_ACCOUNT_ID) + "/ai/run/" + MODEL;
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + CF_API_TOKEN },
      body: JSON.stringify({ prompt, steps: 4 }),
      signal: AbortSignal.timeout(50000),
    });
    if (r.status === 429) return res.status(429).json({ error: "Image limit reached for now. Try again later or tomorrow." });
    if (r.status === 401 || r.status === 403) return res.status(502).json({ error: "Image service refused the key. Check CF_ACCOUNT_ID and CF_API_TOKEN." });
    if (!r.ok) return res.status(502).json({ error: "Image service error (" + r.status + "). Try a different description." });

    const data = await r.json();
    const image = data.result && data.result.image;
    if (!image) return res.status(502).json({ error: "No image came back. Try again." });
    return res.status(200).json({ image: "data:image/jpeg;base64," + image });
  } catch (e) {
    return res.status(502).json({ error: "Could not reach the image service." });
  }
};
