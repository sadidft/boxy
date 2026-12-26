import { describe, expect, it } from 'vitest';
import { hasDynamicContent, parseTemplate, renderTemplate, type RenderContext } from './index';

const base = (over: Partial<RenderContext> = {}): RenderContext => ({
  now: new Date('2026-09-04T17:30:00Z'),
  locale: 'en',
  timeZone: 'Asia/Jakarta',
  values: {},
  globals: {},
  counters: {},
  ...over,
});

const render = (src: string, ctx: Partial<RenderContext> = {}) => renderTemplate(parseTemplate(src), base(ctx));

describe('template engine', () => {
  it('renders dates in the local time zone', () => {
    expect(render('{{date}}').text).toBe('2026-09-05');
    expect(render('{{date-1}}').text).toBe('2026-09-04');
    expect(render('{{today+3}}').text).toBe('2026-09-08');
    expect(render('{{time}}').text).toBe('00:30');
    expect(render('{{datetime}}').text).toBe('2026-09-05 00:30');
    expect(render('{{year}}').text).toBe('2026');
    expect(render('{{date}}', { timeZone: 'UTC' }).text).toBe('2026-09-04');
  });

  it('formats with fmt tokens and locale names', () => {
    expect(render('{{date+3|fmt:DD MMM YYYY}}', { locale: 'id' }).text).toBe('08 Sep 2026');
    expect(render('{{date+3|DD MMM}}', { locale: 'en' }).text).toBe('08 Sep');
    expect(render('{{weekday}}', { locale: 'id' }).text).toBe('Sabtu');
    expect(render('{{weekday}}', { locale: 'en' }).text).toBe('Saturday');
    expect(render('{{month}}', { locale: 'id' }).text).toBe('September');
    expect(render('{{date|fmt:dddd, D MMMM YYYY}}', { locale: 'id' }).text).toBe('Sabtu, 5 September 2026');
  });

  it('handles variables, defaults and choices', () => {
    expect(render('Hi {{name|default:there}}').text).toBe('Hi there');
    expect(render('Hi {{name|default:there}}', { values: { name: 'Ana' } }).text).toBe('Hi Ana');
    const parsed = parseTemplate('{{tone|choice:formal,friendly}} {{name}} {{name|upper}}');
    expect(parsed.vars.map((v) => v.name)).toEqual(['tone', 'name']);
    expect(parsed.vars[0]?.choices).toEqual(['formal', 'friendly']);
    expect(renderTemplate(parsed, base()).text).toBe('formal  ');
    expect(renderTemplate(parsed, base({ values: { name: 'bo' } })).text).toBe('formal bo BO');
    expect(render('{{x|title}}', { values: { x: 'hello big world' } }).text).toBe('Hello Big World');
  });

  it('keeps escapes and invalid expressions verbatim', () => {
    expect(render('\\{{not a var}}').text).toBe('{{not a var}}');
    expect(render('{{unknown thing}}').text).toBe('{{unknown thing}}');
    expect(render('{{ 3x }}').text).toBe('{{ 3x }}');
    expect(render('a {{ b').text).toBe('a {{ b');
    expect(hasDynamicContent('plain')).toBe(false);
    expect(hasDynamicContent('{{unknown thing}}')).toBe(false);
    expect(hasDynamicContent('{{date}}')).toBe(true);
  });

  it('renders counters and globals', () => {
    const r = render('Inv {{counter:invoice}} by {{global:signature}}', {
      counters: { invoice: { value: 41, pad: 4 } },
      globals: { signature: 'RS' },
    });
    expect(r.text).toBe('Inv 0042 by RS');
    expect(r.usedCounters).toEqual(['invoice']);
  });

  it('applies the text filters pad, truncate, slug, urlencode and base64 in the order written', () => {
    const values = { n: '42', city: 'Café au lait!', long: 'abcdefgh', emoji: 'ab😀cd', q: 'a b&c=d/é' };
    expect(render('{{n|pad:5}}', { values }).text).toBe('00042');
    expect(render('{{n|pad:1}}', { values }).text).toBe('42');
    expect(render('{{city|slug}}', { values }).text).toBe('cafe-au-lait');
    expect(render('{{long|truncate:3}}', { values }).text).toBe('abc');
    expect(render('{{long|truncate:20}}', { values }).text).toBe('abcdefgh');
    expect(render('{{emoji|truncate:3}}', { values }).text).toBe('ab😀');
    expect(render('{{q|urlencode}}', { values }).text).toBe('a%20b%26c%3Dd%2F%C3%A9');
    expect(render('{{city|base64}}', { values }).text).toBe('Q2Fmw6kgYXUgbGFpdCE=');
    expect(render('{{city|upper|slug}}', { values }).text).toBe('cafe-au-lait');
    expect(render('{{city|truncate:4|upper}}', { values }).text).toBe('CAFÉ');
    // Filters also apply to builtins, globals and counters.
    expect(render('{{counter:inv|pad:4}}', { counters: { inv: { value: 6 } } }).text).toBe('0007');
    expect(render('{{global:sig|slug}}', { globals: { sig: 'Rafif Sadid' } }).text).toBe('rafif-sadid');
    expect(render('{{weekday|upper|truncate:3}}').text).toBe('SAT');
  });

  it('treats multiline as a form hint and rejects pad or truncate without a sensible number', () => {
    const parsed = parseTemplate('{{note|multiline}} {{note}} {{x|pad:0}} {{y|truncate:abc}} {{z|pad:1001}}');
    expect(parsed.vars.find((v) => v.name === 'note')).toMatchObject({ multiline: true });
    expect(parsed.vars.map((v) => v.name)).toEqual(['note']);
    expect(renderTemplate(parsed, base({ values: { note: 'a\nb' } })).text).toBe(
      'a\nb a\nb {{x|pad:0}} {{y|truncate:abc}} {{z|pad:1001}}',
    );
    expect(parseTemplate('{{x|slug:yes}}').vars).toEqual([]);
  });

  it('uses deterministic random, uuid, timestamp and clipboard', () => {
    const r = render('{{random}} {{uuid}} {{timestamp}} [{{clipboard}}]', {
      random: () => 0.5,
      uuid: () => 'u-1',
      clipboard: 'clip',
    });
    expect(r.text).toBe('550000 u-1 1788543000000 [clip]');
    expect(parseTemplate('{{clipboard}}').usesClipboard).toBe(true);
  });
});
