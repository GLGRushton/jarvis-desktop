// The renderer never puts a URL a plugin wrote into the page. The one URL it draws, an image's,
// comes from the host; this keeps even that on the page's own base: a relative path with no
// scheme, no host, no leading slash (ingress serves us under a prefix) and no way to climb out.

const RELATIVE = /^(?![a-zA-Z][a-zA-Z0-9+.-]*:)(?!\/)(?!.*\\)[A-Za-z0-9._~/?=&%-]+$/;

export function safePath(url: string): string | null {
  if (!RELATIVE.test(url)) return null;
  if (url.split(/[/?]/).some((part) => part === "..")) return null;
  return url;
}

// A manifest's way into Home Assistant (`ui.fallback.ha_path`): a path at Home Assistant's own root,
// as the manifest schema allows it, so it leaves the ingress frame for the house's own page and
// never for another host.
const HA_PATH = /^\/[A-Za-z0-9_-][A-Za-z0-9_./?=&-]*$/;

export function haPath(path: string): string | null {
  if (path.length > 200 || !HA_PATH.test(path)) return null;
  if (path.split(/[/?]/).some((part) => part === "..")) return null;
  return path;
}
