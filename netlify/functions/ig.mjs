// Fetches public Instagram profile stats by username. No login, no keys.
// shortcut: uses Instagram's public web endpoint, which can rate-limit busy sites; upgrade to a paid scraper API (e.g. Apify) if users see "blocked" often.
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

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": status === 200 ? "public, s-maxage=60" : "no-store" },
  });

export default async (req) => {
  const user = clean(new URL(req.url).searchParams.get("u"));
  if (!user) return json({ error: "bad_username" }, 400);
  try {
    const r = await fetch(`https://i.instagram.com/api/v1/users/web_profile_info/?username=${user}`, {
      headers: {
        "x-ig-app-id": "936619743392459",
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0",
        accept: "application/json",
      },
    });
    if (r.status === 404) return json({ error: "not_found" }, 404);
    if (!r.ok) return json({ error: "blocked", status: r.status }, 502);
    const d = await r.json().catch(() => null);
    if (!d?.data?.user) return json({ error: "not_found" }, 404);
    return json(shape(d.data.user));
  } catch {
    return json({ error: "blocked" }, 502);
  }
};

export const config = { path: "/api/ig" };
