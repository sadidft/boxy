import type { LintDiagnostic } from '@/core/template/lint';

export type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** Sentence for a lint diagnostic. Codes with a guess have a second wording that names it. */
export function lintMessage(t: Translate, d: LintDiagnostic): string {
  const base = `editor.lint${d.code[0]!.toUpperCase()}${d.code.slice(1)}`;
  if ((d.code === 'unknownFilter' || d.code === 'unknownGlobal') && d.params.guess) return t(`${base}Guess`, d.params);
  return t(base, d.params);
}

export function lintFixLabel(t: Translate, d: LintDiagnostic): string {
  if (!d.fix) return '';
  if (d.code === 'unclosed') return t('editor.lintFixClose');
  if (d.fix.insert === '') return t('editor.lintFixRemove');
  if (
    d.code === 'typo' ||
    d.code === 'typoBuiltin' ||
    d.code === 'caseClash' ||
    d.code === 'badName' ||
    d.code === 'badScope' ||
    d.code === 'unknownGlobal'
  )
    return t('editor.lintFixRename', { insert: d.fix.insert });
  return t('editor.lintFixApply', { insert: d.fix.insert });
}
