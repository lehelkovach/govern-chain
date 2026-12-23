import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { GOLDEN_DIR, REPO_ROOT } from './helpers.js';

const CLI = join(REPO_ROOT, 'dist', 'src', 'cli.js');

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: REPO_ROOT });
}

function golden(name: string): string {
  return readFileSync(join(GOLDEN_DIR, name), 'utf8');
}

test('explain meeting-day matches the golden plain-text output byte for byte', () => {
  const r = run('explain', 'meeting-day');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, golden('explain-meeting-day.txt'));
});

test('explain meeting-day --json matches the golden JSON byte for byte', () => {
  const r = run('explain', 'meeting-day', '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, golden('explain-meeting-day.json'));
  const parsed = JSON.parse(r.stdout) as { motionRef: string; status: string; observation?: unknown };
  assert.equal(parsed.motionRef, 'meeting-day@2');
  assert.equal(parsed.status, 'advisory');
  assert.equal(parsed.observation, undefined);
});

test('explain meeting-day@1 matches its golden outputs', () => {
  assert.equal(run('explain', 'meeting-day@1').stdout, golden('explain-meeting-day@1.txt'));
  assert.equal(run('explain', 'meeting-day@1', '--json').stdout, golden('explain-meeting-day@1.json'));
});

test('diff meeting-day@1 meeting-day@2 matches the golden outputs byte for byte', () => {
  const text = run('diff', 'meeting-day@1', 'meeting-day@2');
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stdout, golden('diff-meeting-day@1-meeting-day@2.txt'));
  const json = run('diff', 'meeting-day@1', 'meeting-day@2', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(json.stdout, golden('diff-meeting-day@1-meeting-day@2.json'));
});

test('repeated CLI runs produce identical bytes', () => {
  assert.equal(run('explain', 'meeting-day', '--json').stdout, run('explain', 'meeting-day', '--json').stdout);
});

test('usage and lookup errors exit non-zero with nothing on stdout', () => {
  const usage = run();
  assert.equal(usage.status, 2);
  assert.equal(usage.stdout, '');
  assert.match(usage.stderr, /usage:/);
  const unknown = run('explain', 'nonexistent');
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stdout, '');
  assert.match(unknown.stderr, /UNKNOWN_REFERENCE/);
  const badOption = run('explain', 'meeting-day', '--yaml');
  assert.equal(badOption.status, 2);
});
