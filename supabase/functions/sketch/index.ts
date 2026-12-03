// Creator HQ: Claude draws a thumbnail concept as an SVG sketch.
// Runs as a Supabase Edge Function so the Anthropic API key never reaches the browser.
// Secrets (Project Settings → Edge Functions → Secrets):
//   ANTHROPIC_API_KEY  your Anthropic API key
//   SKETCH_EMAILS      comma-separated emails allowed to draw (sign-ups are open, so this keeps the key yours)
import Anthropic from "npm:@anthropic-ai/sdk";

const ORIGINS = ["https://angelica162.github.io"];
const SIZES: Record<string, [number, number]> = { wide: [640, 360], tall: [360, 640], portrait: [512, 640] };

const STYLE = {
  sketch:
    "Rough pencil storyboard sketch: dark grey hand-drawn strokes on a white background, loose slightly wobbly lines " +
    "(stroke-linecap and stroke-linejoin round, varied stroke widths 1.5 to 4), a few hatching lines for shade, no colour fills.",
  cartoon:
    "Bold flat cartoon: bright flat colour fills, thick dark outlines (stroke-width 4 to 6), simple shapes, " +
    "an expressive face where people appear, a simple colourful background.",
};

const SYSTEM =
  "You draw quick concept sketches of social media video thumbnails as SVG so a creator can picture the idea. " +
  "Compose it like a real thumbnail: one clear focal subject, large and close to the camera, readable at a small size, " +
  "with the setting suggested by a few recognisable shapes behind it. People are simple, friendly figures. " +
  "Reply with exactly one <svg> element and nothing else: no prose, no markdown fences. " +
  "Use only basic shapes, paths, groups and gradients. No <script>, <image>, <foreignObject>, external links, fonts or CSS imports. " +
  "Avoid text unless the description asks for words; if so, at most three short words.";

function cors(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

// The page only ever renders this as an image, but strip anything active anyway.
function cleanSvg(raw: string): string | null {
  const m = raw.match(/<svg[\s\S]*<\/svg>/i);
  if (!m) return null;
  return m[0]
    .replace(/<(script|foreignObject|image|iframe|style)[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|foreignObject|image|iframe)\b[^>]*\/>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi, "");
}

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get("origin")), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "Use POST." });

  // Who is asking? A signed-in Creator HQ user on the allow list.
  const auth = req.headers.get("authorization") ?? "";
  const who = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: auth, apikey: req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "" },
  });
  if (!who.ok) return reply(401, { error: "Sign in to draw sketches." });
  const user = await who.json();
  const allowed = (Deno.env.get("SKETCH_EMAILS") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(String(user.email ?? "").toLowerCase())) {
    return reply(403, { error: "This account isn't set up to draw sketches." });
  }
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return reply(503, { error: "The drawing key hasn't been added yet." });

  let body: { text?: unknown; style?: unknown; shape?: unknown };
  try { body = await req.json(); } catch { return reply(400, { error: "Bad request." }); }
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 300) : "";
  if (!text) return reply(400, { error: "Describe the thumbnail first." });
  const style = body.style === "sketch" ? "sketch" : "cartoon";
  const shape = typeof body.shape === "string" && body.shape in SIZES ? body.shape : "wide";
  const [w, h] = SIZES[shape];

  const client = new Anthropic();
  try {
    const msg = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: SYSTEM,
      messages: [{
        role: "user",
        content: `Thumbnail idea: ${text}\n\nStyle: ${STYLE[style]}\n\nCanvas: viewBox="0 0 ${w} ${h}" width="${w}" height="${h}", fill the whole canvas.`,
      }],
    });
    if (msg.stop_reason === "refusal") return reply(422, { error: "Claude couldn't draw that one. Try describing it differently." });
    const out = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const svg = cleanSvg(out);
    if (!svg) return reply(502, { error: "The sketch came back incomplete. Try again." });
    return reply(200, { svg });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return reply(429, { error: "Too many sketches at once. Wait a moment and try again." });
    if (e instanceof Anthropic.AuthenticationError) return reply(503, { error: "The drawing key isn't working. Check it in Supabase." });
    if (e instanceof Anthropic.APIError) return reply(502, { error: `Claude didn't answer (${e.status}). Try again in a minute.` });
    return reply(502, { error: "Couldn't reach Claude. Try again in a minute." });
  }
});
