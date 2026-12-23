/**
 * Local CLI over a checked-in case.
 *
 *   explain <motion>[@n] [--json] [--case <dir>]
 *   diff <a> <b>         [--json] [--case <dir>]
 *
 * Output is the deterministic body only (plain text, or JSON with `--json`),
 * so the same inputs print the same bytes; observation timestamps are never
 * printed. Exit codes: 0 ok, 1 error, 2 usage.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isGovernChainError } from './core/errors.js';
import { loadCase } from './registry.js';
import { renderDiff, renderExplanation } from './render.js';

const USAGE = `usage:
  govern-chain explain <motion>[@revision] [--json] [--case <dir>]
  govern-chain diff <motion@a> <motion@b> [--json] [--case <dir>]

<motion> without a revision resolves to the highest revision in the case.
Default case: examples/meeting-day. Output is the deterministic body only.
`;

export interface CliResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export function defaultCaseDir(): string {
  // dist/src/cli.js -> repo root -> examples/meeting-day
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples', 'meeting-day');
}

export function runCli(argv: readonly string[]): CliResult {
  const positional: string[] = [];
  let json = false;
  let caseDir = defaultCaseDir();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--json') json = true;
    else if (arg === '--case') {
      const next = argv[i + 1];
      if (next === undefined) return { stdout: '', stderr: `--case needs a directory\n${USAGE}`, exitCode: 2 };
      caseDir = resolve(next);
      i++;
    } else if (arg === '--help' || arg === '-h') return { stdout: USAGE, stderr: '', exitCode: 0 };
    else if (arg.startsWith('--')) return { stdout: '', stderr: `unknown option ${arg}\n${USAGE}`, exitCode: 2 };
    else positional.push(arg);
  }
  const [command, ...rest] = positional;
  try {
    const registry = loadCase(caseDir);
    if (command === 'explain' && rest.length === 1) {
      const body = registry.explain(rest[0] as string).body;
      return { stdout: json ? JSON.stringify(body, null, 2) + '\n' : renderExplanation(body), stderr: '', exitCode: 0 };
    }
    if (command === 'diff' && rest.length === 2) {
      const body = registry.diff(rest[0] as string, rest[1] as string).body;
      return { stdout: json ? JSON.stringify(body, null, 2) + '\n' : renderDiff(body), stderr: '', exitCode: 0 };
    }
    return { stdout: '', stderr: USAGE, exitCode: 2 };
  } catch (err) {
    if (isGovernChainError(err)) {
      return { stdout: '', stderr: `${err.message}\n${JSON.stringify(err.details)}\n`, exitCode: 1 };
    }
    throw err;
  }
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (invokedDirectly) {
  const result = runCli(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
