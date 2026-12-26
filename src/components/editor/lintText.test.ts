import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import id from '@/i18n/id.json';
import { lintTemplate, type LintCode, type LintDiagnostic } from '@/core/template/lint';
import { lintFixLabel, lintMessage } from './lintText';

const CODES: LintCode[] = [
  'unclosed',
  'empty',
  'badName',
  'badScope',
  'emptyFilter',
  'unknownFilter',
  'filterNeedsValue',
  'filterNoValue',
  'emptyChoice',
  'defaultNotInChoices',
  'fmtNoTokens',
  'fmtNotDate',
  'typo',
  'typoBuiltin',
  'caseClash',
  'duplicateDefault',
  'unknownGlobal',
];

/** Minimal i18next stand-in: looks the key up and interpolates {{param}}. */
function translator(table: Record<string, string>) {
  return (key: string, opts: Record<string, unknown> = {}) => {
    const raw = table[key.replace(/^editor\./, '')];
    if (raw === undefined) throw new Error(`missing key ${key}`);
    return raw.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(opts[name] ?? `{{${name}}}`));
  };
}

const strings = (table: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(table).filter((e): e is [string, string] => typeof e[1] === 'string'));
const editorEn = strings(en.editor);
const editorId = strings(id.editor);

// One sample text per code, so every message is exercised with real parameters.
const SAMPLES: Record<LintCode, string> = {
  unclosed: 'Dear {{name',
  empty: '{{}}',
  badName: '{{first name}}',
  badScope: '{{globl:sig}}',
  emptyFilter: '{{name|}}',
  unknownFilter: '{{name|uppper}}',
  filterNeedsValue: '{{name|default}}',
  filterNoValue: '{{name|upper:x}}',
  filterNeedsNumber: '{{name|pad:zero}}',
  emptyChoice: '{{tone|choice:formal}}',
  defaultNotInChoices: '{{tone|choice:a,b|default:c}}',
  fmtNoTokens: '{{date|fmt:hello}}',
  fmtNotDate: '{{name|fmt:YYYY}}',
  typo: '{{name}} {{nmae}}',
  typoBuiltin: '{{dat}}',
  caseClash: '{{Name}} {{name}} {{name}}',
  duplicateDefault: '{{name|default:A}} {{name|default:B}}',
  unknownGlobal: '{{global:signture}}',
};

describe('lint messages', () => {
  it('has an English and an Indonesian sentence for every code, without leftover placeholders', () => {
    for (const code of CODES) {
      const ds = lintTemplate(SAMPLES[code], { globals: ['signature'] });
      const d = ds.find((x) => x.code === code);
      expect(d, `sample for ${code} should produce that code, got ${ds.map((x) => x.code).join(',')}`).toBeDefined();
      for (const table of [editorEn, editorId]) {
        const text = lintMessage(translator(table), d!);
        expect(text).not.toMatch(/\{\{/);
        expect(text.length).toBeGreaterThan(10);
        const fix = lintFixLabel(translator(table), d!);
        if (d!.fix) {
          expect(fix).not.toMatch(/\{\{/);
          expect(fix.length).toBeGreaterThan(0);
        } else expect(fix).toBe('');
      }
    }
  });

  it('names the guess when there is one and falls back to the plain sentence otherwise', () => {
    const t = translator(editorEn);
    const guess: LintDiagnostic = {
      from: 0,
      to: 1,
      severity: 'error',
      code: 'unknownFilter',
      params: { filter: 'uppper', guess: 'upper' },
      fix: { from: 0, to: 1, insert: 'upper' },
    };
    expect(lintMessage(t, guess)).toBe('"uppper" is not a filter. Did you mean "upper"?');
    expect(lintFixLabel(t, guess)).toBe('Fix: upper');
    const plain: LintDiagnostic = {
      from: 0,
      to: 1,
      severity: 'error',
      code: 'unknownFilter',
      params: { filter: 'zzz', guess: '' },
    };
    expect(lintMessage(t, plain)).toBe('"zzz" is not a filter.');
    expect(lintFixLabel(t, plain)).toBe('');
    const typo: LintDiagnostic = {
      from: 0,
      to: 1,
      severity: 'warning',
      code: 'typo',
      params: { name: 'nmae', guess: 'name' },
      fix: { from: 0, to: 1, insert: 'name' },
    };
    expect(lintFixLabel(t, typo)).toBe('Change to "name"');
    const unclosed: LintDiagnostic = {
      from: 0,
      to: 1,
      severity: 'warning',
      code: 'unclosed',
      params: {},
      fix: { from: 1, to: 1, insert: '}}' },
    };
    expect(lintFixLabel(t, unclosed)).toBe('Close the braces');
  });
});
