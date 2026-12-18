// Reads a public Instagram profile from Netlify's edge (free, different IPs than Lambda).
// Tries 3 free sources in order; first one that answers wins.
// shortcut: no paid API; if Instagram blocks all 3 for long, add a paid scraper (Apify) as source 4.
export const clean = (s) => {
  s = String(s || "").trim();
  const m = s.match(/instagram\.com\/([A-Za-z0-9._]{1,30})/i);
  if (m) s = m[1];
  s = s.replace(/^@/, "").split(/[/?#]/)[0];
  return /^[A-Za-z0-9._]{1,30}$/.test(s) ? s.toLowerCase() : null;
};

export const shape = (u) => {
  const media = u.edge_owner_to_timeline_media || { count: 0, edges: [] };
  return {
    username: u.username,
    name: u.full_name || "",
    bio: u.biography || "",
    link: u.external_url || "",
    pic: u.profile_pic_url_hd || u.profile_pic_url || "",
    verified: !!u.is_verified,
    business: !!(u.is_business_account || u.is_professional_account),
    category: u.category_name || u.business_category_name || "",
    private: !!u.is_private,
    followers: u.edge_followed_by?.count ?? 0,
    following: u.edge_follow?.count ?? 0,
    postsCount: media.count ?? 0,
    posts: (media.edges || []).map(({ node: n }) => ({
      t: n.taken_at_timestamp,
      video: !!n.is_video,
      likes: n.edge_liked_by?.count ?? n.edge_media_preview_like?.count ?? 0,
      comments: n.edge_media_to_comment?.count ?? 0,
      views: n.video_view_count ?? 0,
      code: n.shortcode,
      cap: (n.edge_media_to_caption?.edges?.[0]?.node?.text || "").slice(0, 300),
    })),
  };
};

const num = (s) => {
  s = String(s).replace(/,/g, "").trim();
  const k = s.match(/^([\d.]+)\s*([KMB])?/i);
  if (!k) return 0;
  return Math.round(parseFloat(k[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(k[2] || "").toUpperCase()] || 1));
};

// "1.2M Followers, 300 Following, 1,024 Posts - See Instagram photos and videos from Name (@user)"
const ent = (s) => s.replace(/&#(\d+);|&#x([0-9a-f]+);|&amp;|&quot;|&#039;|&#39;/gi, (e, d, x) =>
  d ? String.fromCharCode(+d) : x ? String.fromCharCode(parseInt(x, 16)) : { "&amp;": "&", "&quot;": '"', "&#039;": "'", "&#39;": "'" }[e.toLowerCase()]);

// reads <meta> tags in any attribute order
const metas = (html) => {
  const m = {};
  for (const t of html.match(/<meta\b[^>]*>/gi) || []) {
    const k = t.match(/\b(?:property|name)="([^"]+)"/i)?.[1], v = t.match(/\bcontent="([^"]*)"/i)?.[1];
    if (k && v != null && !(k in m)) m[k.toLowerCase()] = ent(v);
  }
  return m;
};

// "1.2M Followers, 300 Following, 1,024 Posts - See Instagram photos and videos from Name (@user)"
export const fromMeta = (html, user) => {
  const m = metas(html), d = m["og:description"] || m["description"] || "";
  const f = d.match(/([\d.,]+[KMB]?)\s+Followers?,\s*([\d.,]+[KMB]?)\s+Following,\s*([\d.,]+[KMB]?)\s+Posts?/i);
  if (!f) return null;
  return {
    username: user, name: (m["og:title"] || "").split(" (@")[0].split(" •")[0], bio: "", link: "", pic: m["og:image"] || "",
    verified: false, business: false, category: "", private: false,
    followers: num(f[1]), following: num(f[2]), postsCount: num(f[3]), posts: [], partial: true,
  };
};

const UA_APP = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0";
const H = { "x-ig-app-id": "936619743392459", "user-agent": UA_APP, accept: "application/json" };

async function viaApi(host, u) {
  const r = await fetch(`https://${host}/api/v1/users/web_profile_info/?username=${u}`, { headers: H });
  if (!r.ok) throw new Error(host + " " + r.status);
  const d = await r.json().catch(() => null);
  if (!d?.data?.user) throw new Error(host + " empty " + r.status); // login wall / blocked, not a real 404
  return shape(d.data.user);
}

async function viaMeta(u) {
  const r = await fetch(`https://www.instagram.com/${u}/`, { headers: { "user-agent": "facebookexternalhit/1.1", accept: "text/html" } });
  if (!r.ok) throw new Error("meta " + r.status);
  const p = fromMeta(await r.text(), u);
  if (!p) throw new Error("meta parse");
  return p;
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      // cache each username 60s at Netlify's CDN so busy days don't hammer Instagram
      "netlify-cdn-cache-control": status === 200 ? "public, s-maxage=60" : "no-store",
      "cache-control": "no-store",
    },
  });

export default async (req) => {
  const url = new URL(req.url);
  const u = clean(url.searchParams.get("u"));
  if (!u) return json({ error: "bad_username" }, 400);
  const tried = [];
  for (const src of [() => viaApi("i.instagram.com", u), () => viaApi("www.instagram.com", u), () => viaMeta(u)]) {
    try {
      const p = await src();
      return json(url.searchParams.has("debug") ? { ...p, tried, v: 3 } : p);
    } catch (e) {
      tried.push(String(e.message || e));
    }
  }
  // Instagram 404s blocked servers too, so only call it "not found" when every source says 404
  const nf = tried.every((t) => / 404$/.test(t));
  return json({ error: nf ? "not_found" : "blocked", tried, v: 3 }, nf ? 404 : 502);
};

export const config = { path: "/api/ig", cache: "manual" };
