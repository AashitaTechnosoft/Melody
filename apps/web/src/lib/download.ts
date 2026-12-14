/** Saving a song's files (audio, videos) to the device. */

/** A file name made from a song's title: letters, digits, spaces, `_` and `-` only. */
export function fileStem(title: string): string {
  return title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "song";
}

/** The file at `url`, saved as `name`: fetched first, since a link's download name is ignored for another site's files. */
export async function saveFile(url: string, name: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const href = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}
