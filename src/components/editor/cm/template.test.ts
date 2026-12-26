import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { templateCompletionSource, templateContext, type TemplateContext } from './template';

const ctx: TemplateContext = {
  knownVars: ['recipient', 'topic'],
  globals: ['signature', 'phone'],
  counters: ['invoice'],
  message: (d) => d.code,
  fixLabel: (d) => d.fix?.insert ?? '',
  detail: (k) => k,
};

/** Runs the completion source with the cursor at `§` in `text`. */
function complete(text: string, explicit = false) {
  const pos = text.indexOf('§');
  const doc = text.slice(0, pos) + text.slice(pos + 1);
  const state = EditorState.create({ doc, extensions: [templateContext.of(ctx)] });
  const result = templateCompletionSource(new CompletionContext(state, pos, explicit));
  return result
    ? { from: result.from, labels: result.options.map((o) => o.label), details: result.options.map((o) => o.detail) }
    : null;
}

describe('template completion', () => {
  it('offers variables of this Card first, then other Cards, built-ins and scopes right after {{', () => {
    const r = complete('{{name}} and {{§');
    expect(r?.from).toBe(15);
    expect(r?.labels.slice(0, 3)).toEqual(['name', 'recipient', 'topic']);
    expect(r?.details.slice(0, 3)).toEqual(['variable', 'variableElsewhere', 'variableElsewhere']);
    expect(r?.labels).toContain('date');
    expect(r?.labels).toContain('global:');
    expect(r?.labels).toContain('counter:');
    expect(r?.labels).toContain('global:signature');
  });

  it('starts the completion at the typed prefix and keeps the closing braces in mind', () => {
    const r = complete('Hi {{na§}}');
    expect(r?.from).toBe(5);
    expect(r?.labels[0]).toBe('recipient');
  });

  it('lists the names of a scope after global: or counter:', () => {
    expect(complete('{{global:§')?.labels).toEqual(['global:signature', 'global:phone']);
    expect(complete('{{counter:in§')?.labels).toEqual(['counter:invoice']);
    expect(complete('{{other:§')).toBeNull();
  });

  it('lists filters after a pipe and date patterns for fmt', () => {
    const r = complete('{{date|up§');
    expect(r?.from).toBe(7);
    expect(r?.labels.slice(0, 13)).toEqual([
      'default',
      'choice',
      'fmt',
      'upper',
      'lower',
      'title',
      'trim',
      'multiline',
      'pad',
      'truncate',
      'slug',
      'urlencode',
      'base64',
    ]);
    expect(r?.labels).toContain('fmt:DD MMM YYYY');
    expect(complete('{{name|default:Al§')).toBeNull();
  });

  it('stays quiet outside braces, in escaped braces and after a closed expression', () => {
    expect(complete('plain text§')).toBeNull();
    expect(complete('\\{{§')).toBeNull();
    expect(complete('{{name}} §')).toBeNull();
    expect(complete('{{bad name§')).toBeNull();
  });
});
