import { describe, expect, it } from 'vitest';
import { editDistance, lintTemplate, scanExpressions, variableNames } from './lint';

const codes = (src: string, ctx?: Parameters<typeof lintTemplate>[1]) => lintTemplate(src, ctx).map((d) => d.code);
const span = (src: string, d: { from: number; to: number }) => src.slice(d.from, d.to);
const applyFix = (src: string, d: { fix?: { from: number; to: number; insert: string } }) =>
  d.fix ? src.slice(0, d.fix.from) + d.fix.insert + src.slice(d.fix.to) : src;

describe('template lint', () => {
  it('finds every expression with its span and skips escaped braces', () => {
    const src = 'Hi {{name}}, \\{{literal}} and {{date+1|fmt:D MMM}} {{bad name}}';
    const found = scanExpressions(src);
    expect(found.map((e) => span(src, e))).toEqual(['{{name}}', '{{date+1|fmt:D MMM}}', '{{bad name}}']);
    expect(found.map((e) => e.node?.kind ?? null)).toEqual(['var', 'builtin', null]);
    expect(variableNames('{{a}} {{b}} {{a}} {{date}}')).toEqual(['a', 'b']);
  });

  it('is quiet on valid text', () => {
    expect(
      codes(
        'Hello {{name}}, today is {{date|fmt:dddd, D MMMM}}. {{counter:invoice}} {{global:signature}} {{tone|choice:formal,casual|upper}}',
      ),
    ).toEqual([]);
    expect(codes('No variables here, just {single} braces and }} stray closers')).toEqual([]);
  });

  it('reports an unclosed expression and offers to close it', () => {
    const src = 'Dear {{name, see you';
    const [d] = lintTemplate(src);
    expect(d).toMatchObject({ code: 'unclosed', severity: 'warning' });
    expect(span(src, d!)).toBe('{{name, see you');
    expect(applyFix(src, d!)).toBe('Dear {{name, see you}}');
  });

  it('explains bad names and suggests a valid identifier', () => {
    const src = 'Hi {{first name}} and {{2nd}}';
    const ds = lintTemplate(src);
    expect(ds.map((d) => d.code)).toEqual(['badName', 'badName']);
    expect(applyFix(src, ds[0]!)).toBe('Hi {{first_name}} and {{2nd}}');
    expect(applyFix(src, ds[1]!)).toBe('Hi {{first name}} and {{_2nd}}');
    expect(codes('{{}}')).toEqual(['empty']);
    expect(codes('{{ | upper }}')).toEqual(['empty']);
  });

  it('knows the two scopes and corrects a misspelt one', () => {
    const src = '{{globl:sig}} {{counter:my id}}';
    const ds = lintTemplate(src);
    expect(ds.map((d) => d.code)).toEqual(['badScope', 'badName']);
    expect(applyFix(src, ds[0]!)).toBe('{{global:sig}} {{counter:my id}}');
    expect(applyFix(src, ds[1]!)).toBe('{{globl:sig}} {{counter:my_id}}');
  });

  it('checks filters: unknown, missing value, stray value, empty, choice and fmt', () => {
    const unknown = lintTemplate('{{name|uppper}}');
    expect(unknown[0]).toMatchObject({ code: 'unknownFilter', params: { filter: 'uppper', guess: 'upper' } });
    expect(applyFix('{{name|uppper}}', unknown[0]!)).toBe('{{name|upper}}');

    const defaults = lintTemplate('{{name|defualt:Alex}}');
    expect(defaults[0]).toMatchObject({ code: 'unknownFilter', params: { guess: 'default' } });
    expect(applyFix('{{name|defualt:Alex}}', defaults[0]!)).toBe('{{name|default:Alex}}');

    expect(applyFix('{{name|default}}', lintTemplate('{{name|default}}')[0]!)).toBe('{{name|default:}}');
    expect(codes('{{name|default}}')).toEqual(['filterNeedsValue']);
    expect(applyFix('{{name|upper:yes}}', lintTemplate('{{name|upper:yes}}')[0]!)).toBe('{{name|upper}}');
    expect(applyFix('{{name|}}', lintTemplate('{{name|}}')[0]!)).toBe('{{name}}');
    expect(applyFix('{{name||trim}}', lintTemplate('{{name||trim}}')[0]!)).toBe('{{name|trim}}');

    expect(codes('{{tone|choice:formal}}')).toEqual(['emptyChoice']);
    expect(codes('{{tone|choice:formal,casual|default:warm}}')).toEqual(['defaultNotInChoices']);
    expect(codes('{{tone|choice:formal,casual|default:casual}}')).toEqual([]);

    expect(codes('{{date|fmt:hello}}')).toEqual(['fmtNoTokens']);
    expect(codes('{{name|fmt:YYYY}}')).toEqual(['fmtNotDate']);
    expect(codes('{{weekday|DD MMM}}')).toEqual(['fmtNotDate']);
    expect(codes('{{date+3|DD MMM}}')).toEqual([]);
  });

  it('checks the value of pad and truncate and the bare form of the other new filters', () => {
    expect(codes('{{n|pad:4}} {{t|truncate:80}} {{a|slug}} {{b|urlencode}} {{c|base64}} {{d|multiline}}')).toEqual([]);
    expect(codes('{{n|pad}}')).toEqual(['filterNeedsValue']);
    expect(applyFix('{{n|pad}}', lintTemplate('{{n|pad}}')[0]!)).toBe('{{n|pad:}}');
    expect(codes('{{n|pad:zero}}')).toEqual(['filterNeedsNumber']);
    expect(codes('{{n|truncate:0}}')).toEqual(['filterNeedsNumber']);
    expect(codes('{{n|truncate:1001}}')).toEqual(['filterNeedsNumber']);
    expect(codes('{{a|slug:x}}')).toEqual(['filterNoValue']);
    expect(applyFix('{{a|slug:x}}', lintTemplate('{{a|slug:x}}')[0]!)).toBe('{{a|slug}}');
    const typo = lintTemplate('{{a|truncat:5}}');
    expect(typo[0]).toMatchObject({ code: 'unknownFilter', params: { guess: 'truncate' } });
    expect(applyFix('{{a|truncat:5}}', typo[0]!)).toBe('{{a|truncate:5}}');
    const bare = lintTemplate('{{a|urlencod}}');
    expect(bare[0]).toMatchObject({ code: 'unknownFilter', params: { guess: 'urlencode' } });
    expect(applyFix('{{a|urlencod}}', bare[0]!)).toBe('{{a|urlencode}}');
  });

  it('flags a likely typo of a variable used elsewhere in the text, with a rename fix', () => {
    const src = 'Hi {{name}}. Bye {{nmae}}.';
    const ds = lintTemplate(src);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({ code: 'typo', severity: 'warning', params: { name: 'nmae', guess: 'name' } });
    expect(applyFix(src, ds[0]!)).toBe('Hi {{name}}. Bye {{name}}.');
    // Short names need to be one edit apart; two edits is a different word.
    expect(codes('{{to}} {{cc}} {{city}} {{site}}')).toEqual([]);
    // Long names allow two edits.
    expect(codes('{{customer_name}} {{custmoer_nme}}')).toEqual(['typo']);
  });

  it('treats a case difference as the same variable spelt twice', () => {
    const src = '{{Name}} and {{name}} and {{name}}';
    const ds = lintTemplate(src);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({ code: 'caseClash', params: { name: 'Name', other: 'name' } });
    expect(applyFix(src, ds[0]!)).toBe('{{name}} and {{name}} and {{name}}');
  });

  it('uses names from other Cards and builtins as gentler hints', () => {
    const other = lintTemplate('Hello {{recipeint}}', { knownVars: ['recipient', 'topic'] });
    expect(other[0]).toMatchObject({ code: 'typo', severity: 'info', params: { guess: 'recipient' } });
    const builtin = lintTemplate('Sent on {{dat}} by {{uid}}');
    expect(builtin.map((d) => [d.code, d.params.guess])).toEqual([
      ['typoBuiltin', 'date'],
      ['typoBuiltin', 'uuid'],
    ]);
    // "now" is too short a word to guess at.
    expect(codes('{{new}} {{no}}')).toEqual([]);
  });

  it('reports a global that has no value yet only when the list of globals is known', () => {
    expect(codes('{{global:signature}}')).toEqual([]);
    expect(codes('{{global:signature}}', { globals: ['signature'] })).toEqual([]);
    const ds = lintTemplate('{{global:signture}}', { globals: ['signature', 'phone'] });
    expect(ds[0]).toMatchObject({ code: 'unknownGlobal', params: { name: 'signture', guess: 'signature' } });
    expect(applyFix('{{global:signture}}', ds[0]!)).toBe('{{global:signature}}');
  });

  it('notes a second, different default for the same variable', () => {
    expect(codes('{{name|default:Alex}} {{name|default:Sam}}')).toEqual(['duplicateDefault']);
    expect(codes('{{name|default:Alex}} {{name|default:Alex}}')).toEqual([]);
  });

  it('measures edit distance with transpositions', () => {
    expect(editDistance('name', 'nmae')).toBe(1);
    expect(editDistance('time', 'tiem')).toBe(1);
    expect(editDistance('abc', 'abc')).toBe(0);
    expect(editDistance('', 'abc')).toBe(3);
    expect(editDistance('kitten', 'sitting')).toBe(3);
  });
});
