// T88h (#848): files that steer the AI are risk B in every project, also in one whose own deploy/risk.json does not name them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { sensitiveTouches } from '#core/queue/night-claim.mjs';
import { AI_CONTROL_PATHS, AI_TOOL_DIRS, classifyRisk, forbiddenTouches, loadRisk } from '#core/risk/risk.mjs';

// Each entry of AI_CONTROL_PATHS with a file that it protects. An "anywhere" entry has a nested file, which the root entry does not match.
const EXAMPLES = {
  '.teamwain': '.teamwain', '.teamwain/**': '.teamwain/blocks/x/BLOCK.md',
  '.claude': '.claude', '.claude/**': '.claude/routines/implementator.md', '**/.claude': 'src/.claude', '**/.claude/**': 'src/.claude/skills/x/SKILL.md',
  '.codex': '.codex', '.codex/**': '.codex/config.toml', '**/.codex': 'src/.codex', '**/.codex/**': 'src/.codex/config.toml',
  '.gemini': '.gemini', '.gemini/**': '.gemini/settings.json', '**/.gemini': 'src/.gemini', '**/.gemini/**': 'src/.gemini/settings.json',
  '.agents': '.agents', '.agents/**': '.agents/skills/x/run.sh', '**/.agents': 'src/.agents', '**/.agents/**': 'src/.agents/skills/x/run.sh',
  // T88l (#893)
  '.cursor': '.cursor', '.cursor/**': '.cursor/rules/a.mdc', '**/.cursor': 'src/.cursor', '**/.cursor/**': 'src/.cursor/skills/x/run.sh',
  '.windsurf': '.windsurf', '.windsurf/**': '.windsurf/rules/a.md', '**/.windsurf': 'src/.windsurf', '**/.windsurf/**': 'src/.windsurf/skills/x/run.sh',
  '.opencode': '.opencode', '.opencode/**': '.opencode/plugins/a.js', '**/.opencode': 'src/.opencode', '**/.opencode/**': 'src/.opencode/skills/x/run.sh',
  '.github/skills': '.github/skills', '.github/skills/**': '.github/skills/x/run.sh', '**/.github/skills': 'src/.github/skills', '**/.github/skills/**': 'src/.github/skills/x/run.sh',
  'deploy/approved-ai-addons.json': 'deploy/approved-ai-addons.json', 'SKILL.md': 'SKILL.md', '**/SKILL.md': 'tools/x/SKILL.md',
  '.github/copilot-instructions.md': '.github/copilot-instructions.md',
  '.github/instructions': '.github/instructions', '.github/instructions/**': '.github/instructions/ui/web.instructions.md',
  '.mcp.json': '.mcp.json', 'REVIEW.md': 'REVIEW.md', 'teamwain.templates.json': 'teamwain.templates.json',
  'CLAUDE.md': 'CLAUDE.md', '**/CLAUDE.md': 'src/CLAUDE.md', 'CLAUDE.local.md': 'CLAUDE.local.md', '**/CLAUDE.local.md': 'src/CLAUDE.local.md',
  'AGENTS.md': 'AGENTS.md', '**/AGENTS.md': 'src/AGENTS.md', 'AGENTS.override.md': 'AGENTS.override.md', '**/AGENTS.override.md': 'src/AGENTS.override.md',
  'GEMINI.md': 'GEMINI.md', '**/GEMINI.md': 'src/GEMINI.md',
};
const STEERING = Object.values(EXAMPLES);
const OLD = { schemaVersion: 1, b: { paths: ['deploy/*.json'], accounts: [] } };
const oldProject = () => {
  const root = copyProject();
  writeFileSync(join(root, 'deploy', 'risk.json'), JSON.stringify(OLD));
  return root;
};

test('the list holds exactly the entries with an example', () => {
  assert.deepEqual([...AI_CONTROL_PATHS].sort(), Object.keys(EXAMPLES).sort());
});

test('an older deploy/risk.json: every steering file is B through loadRisk', () => {
  const cfg = loadRisk(oldProject());
  for (const f of STEERING) assert.equal(classifyRisk([f], cfg).level, 'B', f);
  assert.equal(classifyRisk(['src/ui/button.css', 'docs/agents.txt'], cfg).level, 'A', 'ordinary files stay A');
});

test('a config that did not go through loadRisk (the train) is protected too', () => {
  for (const f of STEERING) assert.equal(classifyRisk([f], OLD).level, 'B', f);
  assert.equal(classifyRisk(['.Teamwain/blocks/x/BLOCK.md'], OLD).level, 'B', 'letter case does not help');
  assert.equal(classifyRisk(['src/ui/button.css', '.teamwainx/a.md', 'docs/REVIEW.md', 'docs/mcp.json', '.github/instructionsx/a.md'], OLD).level, 'A');
});

test('planning sees the exact steering paths, an ordinary folder does not become sensitive', () => {
  const cfg = loadRisk(oldProject());
  for (const t of ['.teamwain/blocks/', '.claude/**', '.codex/', '.gemini/', '.agents/', '.mcp.json', '.github/instructions/', '.github/copilot-instructions.md', 'REVIEW.md',
    'teamwain.templates.json', 'CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'AGENTS.override.md', 'GEMINI.md']) {
    assert.equal(sensitiveTouches([t], cfg).length, 1, `night: ${t}`);
    assert.ok(forbiddenTouches([t], cfg.b.paths).length === 1, `Dispatcher: ${t}`);
  }
  assert.ok(cfg.b.paths.includes('CLAUDE.md'), 'forbiddenTouches knows this name by itself');
  // By name: the root .claude entries are matched by **/.claude as well, which planning does not get.
  for (const p of Object.keys(EXAMPLES).filter((e) => !e.startsWith('**/'))) assert.ok(cfg.b.paths.includes(p), `planning: ${p}`);
  assert.deepEqual(cfg.b.paths.filter((p) => p.startsWith('**/') && AI_CONTROL_PATHS.includes(p)), []);
  assert.deepEqual(sensitiveTouches(['docs/guide/'], cfg), []);
});

test('the starter template names the steering files as well (a bare folder and .github/** are covered there by a wider entry)', () => {
  const { paths } = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', 'starter', 'risk.json'), 'utf8')).b;
  const wider = AI_CONTROL_PATHS.filter((p) => p.startsWith('.github/') || ['.teamwain', ...AI_TOOL_DIRS.flatMap((d) => [d, `**/${d}`])].includes(p));
  assert.deepEqual(AI_CONTROL_PATHS.filter((p) => !paths.includes(p)), wider);
  assert.ok(paths.includes('.github/**'));
});

test('T88l: the list of approved add-ons is B although an older deploy/risk.json does not name it; letter case does not help', () => {
  const noDeploy = { schemaVersion: 1, b: { paths: ['x/**'], accounts: [] } };
  for (const f of ['deploy/approved-ai-addons.json', 'Deploy/Approved-AI-Addons.json', 'tools/x/skill.MD', '.github/skills/x/run.sh', '.GitHub/Skills/x/run.sh']) assert.equal(classifyRisk([f], noDeploy).level, 'B', f);
  assert.equal(classifyRisk(['deploy/other.json', 'docs/my-SKILL.md', 'src/cursor/a.js'], noDeploy).level, 'A');
});
