// T24o (#831): tells the development repo from the public snapshot for tests that also guard development files.
// The markers are files the snapshot NEVER carries (publish-exclude.txt). ANY of them = development repo, so deleting one guarded
// file there does not switch its test off. None of them is a file a user of the snapshot would add on their own (unlike CLAUDE.md).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const DEV_MARKERS = ['UPSTREAM.md', 'docs/dorovnani.md', 'docs/pokryti-importu.md', '.github/workflows/teamwain-upstream-sync.yml'];

export const isDevRepo = DEV_MARKERS.some((p) => existsSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url))));
/** `skip` option of node:test for a test that reads only development files. */
export const SKIP_IN_SNAPSHOT = isDevRepo ? false : 'development repo only: reads files left out of the public snapshot (publish-exclude.txt)';
