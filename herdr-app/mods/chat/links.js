// A link clicked in markdown the chat draws (an answer, a dialog, a question): what it points at.
// Links come from agent output. Only HTTP(S) and local paths are accepted. An explicit line
// always goes to the editor; only the listed document types can go to the desktop opener.

const DOCUMENT = /\.(?:html?|avif|bmp|gif|heic|heif|ico|jpe?g|png|svg|tiff?|webp|pdf|aac|aiff?|flac|m4a|mp3|oga|ogg|opus|wav|avi|m4v|mkv|mov|mp4|mpeg|mpg|ogv|webm)$/i;
/** @param {string} path @param {number | null} line */
export const desktopDocument = (path, line = null) => line === null && DOCUMENT.test(path);
export const invalidLocalPath = (path) => !path || /^[\\/]{2}/.test(path) || /[\x00-\x1f\x7f]/.test(path);

// → { kind: "web", url } | { kind: "file", path, line } | { kind: "refused", url }
export function linkTarget(url) {
  const raw = String(url ?? "").trim();
  const refused = { kind: "refused", url: raw };
  if (invalidLocalPath(raw)) return refused;
  if (/^https?:\/\/[^/]/i.test(raw)) return { kind: "web", url: raw };
  // The fragment: a line when it's #L12 or #L12-L20 (GitHub style); any other (#install) is dropped.
  const hash = raw.indexOf("#");
  const frag = hash < 0 ? "" : raw.slice(hash + 1);
  let path = hash < 0 ? raw : raw.slice(0, hash);
  let line = /^L(\d+)(?:-L?\d+)?$/i.test(frag) ? Number(/\d+/.exec(frag)[0]) : null;
  const fileUrl = /^file:/i.test(path);
  if (fileUrl) {
    // file:///p and file://localhost/p are local; file://server/p is a network path.
    const m = /^file:(?:\/\/(?:localhost)?)?(\/.*)$/i.exec(path);
    if (!m) return refused;
    path = m[1];
  } else if (/^[a-z][a-z0-9+.-]*:(?!\d+(?::\d+)?$)/i.test(path) && !/^[A-Za-z]:[\\/]/.test(path)) {
    // Another scheme (mailto:, javascript:, vscode:…). Not a scheme: C:\ (a drive), main.js:42 (a line).
    return refused;
  }
  // A line, compiler style: :12 or :12:3. An escaped colon belongs to the name.
  const at = /:(\d+)(?::\d+)?$/.exec(path);
  if (at) {
    line ??= Number(at[1]);
    path = path.slice(0, at.index);
  }
  path = decode(path);
  if (fileUrl && /^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1); // /C:/… → C:/…
  return invalidLocalPath(path) ? refused : { kind: "file", path, line };
}

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
