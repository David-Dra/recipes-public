// Instagram reel/post and YouTube video links, normalised the same way as the hub (hub/recipe_site.py normalise,
// hub/sources.py classify_url): the site's check is only for quick feedback, the hub decides.
// also instagram.com/<user>/reel/<code>/, the form browsers show now; scheme and host in any case
const LINK = /^https?:\/\/(?:www\.|m\.)?instagram\.com\/(?:[A-Za-z0-9._]{1,30}\/)?(reel|reels|p)\/([A-Za-z0-9_-]{1,40})\/?(?:\?\S*)?$/;
const YOUTUBE = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_WATCH = 'https://www.youtube.com/watch?v=';

function youtube(s) {
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || !YOUTUBE.test(u.hostname)) return null;
  const id = u.hostname.endsWith('youtu.be') ? u.pathname.split('/')[1]
    : u.pathname === '/watch' ? u.searchParams.get('v')
      : (/^\/(?:shorts|live|embed|v)\/([^/?#]+)/.exec(u.pathname) || [])[1];
  return YT_ID.test(id || '') ? `${YT_WATCH}${id}` : null;
}

export function normalise(url) {
  const s = String(url ?? '').trim().replace(/^[^/]*\/\/[^/]*/, (h) => h.toLowerCase());
  if (s.length > 500) return null;
  const m = LINK.exec(s);
  return m ? `https://www.instagram.com/${m[1] === 'p' ? 'p' : 'reel'}/${m[2]}/` : youtube(s);
}

// The hub's shortcode for a link: the reel's code, or yt_<id> for a YouTube video
export function shortcodeOf(url) {
  const yt = youtube(String(url ?? ''));
  return yt ? `yt_${yt.slice(YT_WATCH.length)}` : String(url ?? '').split('/').filter(Boolean).at(-1);
}
