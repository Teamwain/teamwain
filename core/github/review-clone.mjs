// Ported from <upstream> scripts/release/lib/review-clone.mjs @ a323f90beacd3515ab2185e7d936e8ce78f4dec2 (UPSTREAM.md)
// scripts/release/lib/review-clone.mjs — společné stažení objektů hlavy PR a zrevidovaného SHA do klonu bez pracovního stromu
// (captain-review.mjs › verify i captain-b-approval.mjs › žádost o klepnutí). Kód PR se tu nikdy nečte ani nespouští.

// Větev se stahuje VŽDY a chyba = výjimka (síť → PR se přeskočí, štítek zůstane, #625 bod 6);
// zrevidované SHA jen když po stažení větve chybí a GitHub ho po force-pushi už nevydává („not our ref“ = nedosažitelné = legitimní odmítnutí).
export const UNREACHABLE = /not our ref|couldn't find remote ref|unadvertised|did not match any|no such remote ref|bad object|upload-pack: not our ref/i;

export const fetchObjects = (git, n) => (rec, head, pull) => {
  git(['fetch', '-q', '--no-tags', '--filter=blob:none', 'origin', `+refs/heads/${pull.head.ref}:refs/remotes/origin/pr-${n}`]);
  for (const sha of [rec.sha, head]) {
    if (git(['cat-file', '-e', `${sha}^{commit}`], { allowFail: true }).code === 0) continue;
    const f = git(['fetch', '-q', '--no-tags', '--filter=blob:none', 'origin', sha], { allowFail: true });
    if (f.code !== 0 && !UNREACHABLE.test(f.stderr)) throw new Error(`fetch ${sha.slice(0, 8)} selhal: ${f.stderr.trim().slice(0, 120)}`);
  }
};
