/**
 * Plain-text renderers for explanations and diffs. Deterministic: they read
 * only the body of each result, never the observation metadata.
 */
import type { ExplanationBody, Unresolved } from './explain/explain.js';
import type { DiffBody } from './explain/diff.js';

function section(title: string): string {
  return `\n${title}\n${'-'.repeat(title.length)}`;
}

function describeUnresolved(u: Unresolved): string {
  switch (u.kind) {
    case 'assumption':
      return `assumption        ${u.claimRef} is held without sources`;
    case 'open-claim':
      return `open claim        ${u.claimRef} is neither established nor defeated`;
    case 'undecided-argument':
      return `undecided         ${u.argumentRef} was left undecided by the evaluator`;
    case 'missing-evidence':
      return `missing evidence  ${u.evidenceRef} cited by ${u.claimRef} is not in the snapshot`;
    case 'ambiguous-grounding':
      return `ambiguous term    "${u.symbol}" in ${u.argumentRef} could be ${u.candidates.join(' or ')}`;
    case 'equivocation':
      return `equivocation      "${u.symbol}" in ${u.argumentRef} is bound to ${u.concepts.join(' and ')}`;
  }
}

export function renderExplanation(e: ExplanationBody): string {
  const lines: string[] = [];
  lines.push(`GovernChain explanation (${e.status}) for ${e.motionRef}`);
  lines.push(`Decision   ${e.decisionRef}`);
  lines.push(`Commit     ${e.commit}`);
  lines.push(`Evaluator  ${e.evaluator.id}@${e.evaluator.version}`);
  lines.push(`Motion     ${e.motionText}`);
  lines.push(`Effect     ${e.requestedEffect}`);
  lines.push(`Claim      ${e.motionClaimRef} [${e.motionClaimLabel}]`);

  lines.push(section('Selection'));
  if (e.selection.argumentRef === null) {
    lines.push('No argument selected: the record is unresolved.');
  } else {
    lines.push(`${e.selection.argumentRef} [${e.selection.label}]`);
    lines.push(`source: ${e.selection.source}`);
    for (const s of e.selection.supporters) lines.push(`  supported by ${s.argumentRef} [${s.label}]`);
    for (const a of e.selection.attackers) {
      lines.push(`  ${a.type === 'REBUTS' ? 'rebutted' : 'undercut'} by ${a.argumentRef} [${a.label}]`);
    }
  }
  lines.push(`flags: ${e.selection.flags.length === 0 ? 'none' : e.selection.flags.join(', ')}`);

  lines.push(section('Arguments (walk order)'));
  const byRef = new Map(e.arguments.map((a) => [a.argumentRef, a] as const));
  for (const ref of e.walkOrder) {
    const a = byRef.get(ref);
    if (a === undefined) continue;
    lines.push(`${a.argumentRef} [${a.label}]  ${a.premises.join(' + ')}  =>  ${a.conclusion}`);
    for (const g of a.grounding) {
      lines.push(`  "${g.symbol}" -> ${g.concept ?? `? (${(g.candidates ?? []).join(' | ')})`}`);
    }
    for (const i of a.incoming) lines.push(`  <- ${i.type} ${i.argumentRef} [${i.label}]`);
    for (const o of a.outgoing) lines.push(`  -> ${o.type} ${o.argumentRef}`);
  }

  lines.push(section('Claims'));
  for (const c of e.claims) {
    lines.push(`${c.claimRef} [${c.label}, ${c.basis}]  ${c.text}`);
    for (const s of c.sources) {
      lines.push(`  evidence ${s.evidenceRef}: ${s.resolved ? s.title : 'MISSING'}`);
    }
  }

  lines.push(section('Cycles'));
  if (e.cycles.length === 0) lines.push('none');
  for (const cycle of e.cycles) lines.push(cycle.join(' -> '));

  lines.push(section('Unresolved'));
  if (e.unresolved.length === 0) lines.push('none');
  for (const u of e.unresolved) lines.push(describeUnresolved(u));

  lines.push(section('Completeness'));
  lines.push(e.complete ? 'complete: every cited evidence item is present' : 'INCOMPLETE: cited evidence is missing');
  lines.push(e.stagingBlocked ? `staging blocked: ${e.stagingBlockedReasons.join('; ')}` : 'staging not blocked by this explanation');
  lines.push('status: advisory. This record carries no authority; staging and binding are later rungs.');
  return lines.join('\n') + '\n';
}

function fmt(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function renderDiff(d: DiffBody): string {
  const lines: string[] = [];
  lines.push(`GovernChain diff ${d.from.motionRef} -> ${d.to.motionRef}`);
  lines.push(`from  commit ${d.from.commit}  decision ${d.from.decisionRef}`);
  lines.push(`to    commit ${d.to.commit}  decision ${d.to.decisionRef}`);
  lines.push(`flags: ${d.flags.length === 0 ? 'none' : d.flags.join(', ')}`);

  lines.push(section('Motion'));
  lines.push(d.motionText ? `text:\n  - ${d.motionText.from}\n  + ${d.motionText.to}` : 'text: unchanged');
  lines.push(d.requestedEffect ? `effect:\n  - ${d.requestedEffect.from}\n  + ${d.requestedEffect.to}` : 'effect: unchanged');
  lines.push(
    d.evaluator
      ? `evaluator: ${d.evaluator.from.id}@${d.evaluator.from.version} -> ${d.evaluator.to.id}@${d.evaluator.to.version}  (labels are not comparable across evaluators)`
      : 'evaluator: unchanged',
  );
  lines.push(d.motionClaimLabel ? `motion claim label: ${d.motionClaimLabel.from} -> ${d.motionClaimLabel.to}` : 'motion claim label: unchanged');

  lines.push(section('Selection'));
  lines.push(d.selection.argumentRef ? `argument: ${d.selection.argumentRef.from ?? 'none'} -> ${d.selection.argumentRef.to ?? 'none'}` : 'argument: unchanged');
  lines.push(d.selection.label ? `label: ${d.selection.label.from ?? 'none'} -> ${d.selection.label.to ?? 'none'}` : 'label: unchanged');
  if (d.selection.flagsAdded.length > 0) lines.push(`flags added: ${d.selection.flagsAdded.join(', ')}`);
  if (d.selection.flagsRemoved.length > 0) lines.push(`flags removed: ${d.selection.flagsRemoved.join(', ')}`);

  const setSection = (title: string, s: { added: readonly string[]; removed: readonly string[]; changed?: readonly { ref: string; fields: readonly string[]; from: Readonly<Record<string, unknown>>; to: Readonly<Record<string, unknown>> }[] }): void => {
    lines.push(section(title));
    if (s.added.length === 0 && s.removed.length === 0 && (s.changed?.length ?? 0) === 0) lines.push('unchanged');
    for (const x of s.added) lines.push(`+ ${x}`);
    for (const x of s.removed) lines.push(`- ${x}`);
    for (const c of s.changed ?? []) {
      lines.push(`~ ${c.ref}`);
      for (const f of c.fields) lines.push(`    ${f}: ${fmt(c.from[f])} -> ${fmt(c.to[f])}`);
    }
  };
  setSection('Claims', d.claims);
  setSection('Arguments', d.arguments);
  setSection('Edges', d.edges);
  setSection('Evidence', d.evidence);

  lines.push(section('Unresolved'));
  if (d.unresolved.added.length === 0 && d.unresolved.removed.length === 0) lines.push('unchanged');
  for (const u of d.unresolved.added) lines.push(`+ ${describeUnresolved(u)}`);
  for (const u of d.unresolved.removed) lines.push(`- ${describeUnresolved(u)}`);

  lines.push(section('Completeness'));
  lines.push(d.complete ? `complete: ${d.complete.from} -> ${d.complete.to}` : 'complete: unchanged');
  lines.push(d.stagingBlocked ? `staging blocked: ${d.stagingBlocked.from} -> ${d.stagingBlocked.to}` : 'staging blocked: unchanged');
  return lines.join('\n') + '\n';
}
