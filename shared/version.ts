/**
 * Android versionCode for a version name, the same formula the release workflow
 * uses (.github/workflows/android-release.yml): major*10000 + minor*100 + patch.
 */
export function versionCode(name: string): number {
  const m = String(name).replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : 0;
}

/**
 * Release notes as plain lines for the in-app update prompt (no markdown links, no changelog footer).
 * A first line that is a title naming the version ("Cairn 2.4.0: ...") is dropped, because the
 * prompt's heading already says "Cairn X is out".
 */
export function cleanNotes(body: string): string[] {
  const lines = String(body)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(\*\*)?full changelog/i.test(l) && !/^co-authored-by/i.test(l) && !/^#+\s*what'?s changed/i.test(l));
  if (lines.length > 1 && !/^[-*]\s/.test(lines[0]) && /\bv?\d+\.\d+\.\d+\b/.test(lines[0])) lines.shift();
  return lines
    .map((l) => l.replace(/^#+\s*/, '').replace(/^[-*]\s+/, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*/g, ''))
    .slice(0, 12);
}
