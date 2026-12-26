import {
  BUILTINS,
  DATE_BUILTINS,
  DATE_TOKEN,
  FILTER_NAMES,
  FILTERS_WITH_VALUE,
  IDENT,
  parseExpression,
  parseFilterNumber,
  splitFilters,
  type Node,
} from './index';

/**
 * Linter for the variables inside Card text. Pure and position based, so the editor can underline the
 * exact span and offer a fix. Messages are codes with parameters; the UI translates them.
 */

export interface Expression {
  /** Offset of the opening `{{`. */
  from: number;
  /** Offset after the closing `}}` (or the end of the unclosed span). */
  to: number;
  /** Text between the braces. */
  inner: string;
  /** Parsed node, or null when the text is not a valid expression. */
  node: Node | null;
  closed: boolean;
}

export type LintCode =
  | 'unclosed'
  | 'empty'
  | 'badName'
  | 'badScope'
  | 'emptyFilter'
  | 'unknownFilter'
  | 'filterNeedsValue'
  | 'filterNoValue'
  | 'filterNeedsNumber'
  | 'emptyChoice'
  | 'defaultNotInChoices'
  | 'fmtNoTokens'
  | 'fmtNotDate'
  | 'typo'
  | 'typoBuiltin'
  | 'caseClash'
  | 'duplicateDefault'
  | 'unknownGlobal';

export type LintSeverity = 'error' | 'warning' | 'info';

export interface LintFix {
  from: number;
  to: number;
  insert: string;
}

export interface LintDiagnostic {
  from: number;
  to: number;
  severity: LintSeverity;
  code: LintCode;
  params: Record<string, string>;
  /** A replacement that resolves the diagnostic, when one is obvious. */
  fix?: LintFix;
}

export interface LintContext {
  /** Variable names used by other Cards (typo candidates and completions). */
  knownVars?: readonly string[];
  /** Keys of defined global values; when given, unknown globals are reported. */
  globals?: readonly string[];
}

/** Finds every `{{ ... }}` (escaped `\{{` skipped), including an unclosed one at the end. */
export function scanExpressions(src: string): Expression[] {
  const out: Expression[] = [];
  let i = 0;
  while (i < src.length) {
    if (src.startsWith('\\{{', i)) {
      i += 3;
      continue;
    }
    if (!src.startsWith('{{', i)) {
      i += 1;
      continue;
    }
    const close = src.indexOf('}}', i + 2);
    if (close === -1) {
      const lineEnd = src.indexOf('\n', i);
      const to = lineEnd === -1 ? src.length : lineEnd;
      out.push({ from: i, to, inner: src.slice(i + 2, to), node: null, closed: false });
      break;
    }
    const inner = src.slice(i + 2, close);
    out.push({ from: i, to: close + 2, inner, node: parseExpression(inner, src.slice(i, close + 2)), closed: true });
    i = close + 2;
  }
  return out;
}

/** Optimal string alignment distance (Levenshtein plus adjacent transpositions). */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => {
    const row = new Array<number>(n + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= n; j += 1) d[0]![j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[m]![n]!;
}

/** How far apart two names may be and still count as a likely typo. */
function typoThreshold(name: string): number {
  return name.length >= 6 ? 2 : 1;
}

function closest(name: string, candidates: readonly string[], caseInsensitive = true): string | null {
  const probe = caseInsensitive ? name.toLowerCase() : name;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const c of candidates) {
    const target = caseInsensitive ? c.toLowerCase() : c;
    if (target === probe) return c;
    const d = editDistance(probe, target);
    if (d < bestDistance) {
      bestDistance = d;
      best = c;
    }
  }
  return best !== null && bestDistance <= typoThreshold(name) ? best : null;
}

/** Turns "first name" or "first-name" into a valid identifier, or null when nothing sensible remains. */
function sanitiseName(head: string): string | null {
  const cleaned = head
    .trim()
    .replace(/[\s-]+/g, '_')
    .replace(/[^A-Za-z0-9_]/g, '');
  if (!cleaned) return null;
  const named = /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
  return IDENT.test(named) ? named : null;
}

interface Occurrence {
  name: string;
  from: number;
  to: number;
  filters: ReturnType<typeof splitFilters>;
  defaultValue?: string;
}

const OFFSET_HEAD = /^(date|today)([+-])(\d{1,4})$/i;
const SCOPED_HEAD = /^([A-Za-z]+):(.*)$/;

export function lintTemplate(src: string, ctx: LintContext = {}): LintDiagnostic[] {
  const out: LintDiagnostic[] = [];
  const vars: Occurrence[] = [];
  const builtinList = BUILTINS as readonly string[];

  for (const expr of scanExpressions(src)) {
    if (!expr.closed) {
      out.push({
        from: expr.from,
        to: expr.to,
        severity: 'warning',
        code: 'unclosed',
        params: {},
        fix: { from: expr.to, to: expr.to, insert: '}}' },
      });
      continue;
    }
    const parts = splitFilters(expr.inner);
    const headRaw = parts[0]!;
    const head = headRaw.trim();
    const headFrom = expr.from + 2 + (headRaw.length - headRaw.trimStart().length);
    const headTo = headFrom + head.length;
    if (!head) {
      out.push({ from: expr.from, to: expr.to, severity: 'error', code: 'empty', params: {} });
      continue;
    }

    // Name
    let kind: 'builtin' | 'var' | 'global' | 'counter' | null = null;
    let name = head;
    if (OFFSET_HEAD.test(head) || builtinList.includes(head.toLowerCase())) {
      kind = 'builtin';
      name = head.toLowerCase();
    } else {
      const scoped = head.match(SCOPED_HEAD);
      if (scoped) {
        const scope = scoped[1]!.toLowerCase();
        const scopedName = scoped[2]!.trim();
        if (scope === 'global' || scope === 'counter') {
          if (IDENT.test(scopedName)) {
            kind = scope;
            name = scopedName;
          } else {
            const fixed = sanitiseName(scopedName);
            out.push({
              from: headFrom,
              to: headTo,
              severity: 'error',
              code: 'badName',
              params: { name: scopedName },
              fix: fixed ? { from: headFrom, to: headTo, insert: `${scope}:${fixed}` } : undefined,
            });
          }
        } else {
          const guess = closest(scope, ['global', 'counter']);
          out.push({
            from: headFrom,
            to: headTo,
            severity: 'error',
            code: 'badScope',
            params: { scope, guess: guess ?? 'global' },
            fix:
              guess && IDENT.test(scopedName)
                ? { from: headFrom, to: headTo, insert: `${guess}:${scopedName}` }
                : undefined,
          });
        }
      } else if (IDENT.test(head)) {
        kind = 'var';
      } else {
        const fixed = sanitiseName(head);
        out.push({
          from: headFrom,
          to: headTo,
          severity: 'error',
          code: 'badName',
          params: { name: head },
          fix: fixed ? { from: headFrom, to: headTo, insert: fixed } : undefined,
        });
      }
    }

    // Filters
    let defaultValue: string | undefined;
    let choices: string[] | undefined;
    let cursor = expr.from + 2 + headRaw.length + 1;
    for (const partRaw of parts.slice(1)) {
      const partFrom = cursor + (partRaw.length - partRaw.trimStart().length);
      const part = partRaw.trim();
      const partTo = partFrom + part.length;
      cursor += partRaw.length + 1;
      if (!part) {
        out.push({
          from: Math.max(expr.from, partFrom - 1),
          to: partFrom,
          severity: 'error',
          code: 'emptyFilter',
          params: {},
          fix: { from: partFrom - 1, to: partFrom, insert: '' },
        });
        continue;
      }
      const colon = part.indexOf(':');
      const key = (colon === -1 ? part : part.slice(0, colon)).trim().toLowerCase();
      const value = colon === -1 ? '' : part.slice(colon + 1);
      switch (key) {
        case 'default':
          if (colon === -1)
            out.push({
              from: partFrom,
              to: partTo,
              severity: 'error',
              code: 'filterNeedsValue',
              params: { filter: key },
              fix: { from: partTo, to: partTo, insert: ':' },
            });
          else if (defaultValue === undefined) defaultValue = value.trim();
          break;
        case 'choice': {
          if (colon === -1) {
            out.push({
              from: partFrom,
              to: partTo,
              severity: 'error',
              code: 'filterNeedsValue',
              params: { filter: key },
              fix: { from: partTo, to: partTo, insert: ':' },
            });
            break;
          }
          const options = value
            .split(/(?<!\\),/)
            .map((v) => v.trim())
            .filter(Boolean);
          if (options.length < 2)
            out.push({ from: partFrom, to: partTo, severity: 'warning', code: 'emptyChoice', params: {} });
          choices ??= options;
          break;
        }
        case 'fmt':
          if (colon === -1)
            out.push({
              from: partFrom,
              to: partTo,
              severity: 'error',
              code: 'filterNeedsValue',
              params: { filter: key },
              fix: { from: partTo, to: partTo, insert: ':' },
            });
          else if (!DATE_TOKEN.test(value))
            out.push({ from: partFrom, to: partTo, severity: 'warning', code: 'fmtNoTokens', params: {} });
          else if (
            kind &&
            !(kind === 'builtin' && (DATE_BUILTINS as readonly string[]).includes(name.replace(/[+-]\d+$/, '')))
          )
            out.push({ from: partFrom, to: partTo, severity: 'info', code: 'fmtNotDate', params: {} });
          break;
        case 'pad':
        case 'truncate':
          if (colon === -1)
            out.push({
              from: partFrom,
              to: partTo,
              severity: 'error',
              code: 'filterNeedsValue',
              params: { filter: key },
              fix: { from: partTo, to: partTo, insert: ':' },
            });
          else if (parseFilterNumber(value) === null)
            out.push({
              from: partFrom,
              to: partTo,
              severity: 'error',
              code: 'filterNeedsNumber',
              params: { filter: key },
            });
          break;
        case 'upper':
        case 'lower':
        case 'title':
        case 'trim':
        case 'multiline':
        case 'slug':
        case 'urlencode':
        case 'base64':
          if (colon !== -1)
            out.push({
              from: partFrom,
              to: partTo,
              severity: 'error',
              code: 'filterNoValue',
              params: { filter: key },
              fix: { from: partFrom, to: partTo, insert: key },
            });
          break;
        default: {
          if (colon === -1 && DATE_TOKEN.test(part)) {
            // Date pattern shorthand, accepted by the parser as fmt.
            if (
              kind &&
              !(kind === 'builtin' && (DATE_BUILTINS as readonly string[]).includes(name.replace(/[+-]\d+$/, '')))
            )
              out.push({ from: partFrom, to: partTo, severity: 'info', code: 'fmtNotDate', params: {} });
            break;
          }
          const guess = closest(key, FILTER_NAMES);
          const needsValue = guess !== null && (FILTERS_WITH_VALUE as readonly string[]).includes(guess);
          out.push({
            from: partFrom,
            to: partTo,
            severity: 'error',
            code: 'unknownFilter',
            params: { filter: key, guess: guess ?? '' },
            fix: guess ? { from: partFrom, to: partTo, insert: needsValue ? `${guess}:${value}` : guess } : undefined,
          });
        }
      }
    }
    if (defaultValue !== undefined && choices && choices.length >= 2 && !choices.includes(defaultValue)) {
      out.push({
        from: expr.from,
        to: expr.to,
        severity: 'warning',
        code: 'defaultNotInChoices',
        params: { value: defaultValue, choices: choices.join(', ') },
      });
    }

    if (kind === 'var') vars.push({ name, from: headFrom, to: headTo, filters: parts.slice(1), defaultValue });
    else if (kind === 'global' && ctx.globals && !ctx.globals.includes(name)) {
      const guess = closest(name, ctx.globals, false);
      out.push({
        from: headFrom,
        to: headTo,
        severity: 'warning',
        code: 'unknownGlobal',
        params: { name, guess: guess ?? '' },
        fix: guess ? { from: headFrom, to: headTo, insert: `global:${guess}` } : undefined,
      });
    }
  }

  // Cross checks between the variables of this text.
  const counts = new Map<string, number>();
  for (const v of vars) counts.set(v.name, (counts.get(v.name) ?? 0) + 1);
  const names = [...counts.keys()];
  const known = (ctx.knownVars ?? []).filter((k) => !counts.has(k));
  const firstDefault = new Map<string, string>();

  for (const v of vars) {
    // Same name, different case: almost always one variable meant twice.
    const twin = names.find((n) => n !== v.name && n.toLowerCase() === v.name.toLowerCase());
    if (twin) {
      const keep =
        (counts.get(twin) ?? 0) > (counts.get(v.name) ?? 0) ||
        ((counts.get(twin) ?? 0) === (counts.get(v.name) ?? 0) && firstIndex(vars, twin) < firstIndex(vars, v.name));
      if (keep)
        out.push({
          from: v.from,
          to: v.to,
          severity: 'warning',
          code: 'caseClash',
          params: { name: v.name, other: twin },
          fix: { from: v.from, to: v.to, insert: twin },
        });
      continue;
    }
    if ((counts.get(v.name) ?? 0) === 1 && v.name.length >= 3) {
      // A one-off name close to a name that appears more often here, or earlier, is probably a typo.
      const others = names.filter((n) => n !== v.name && ((counts.get(n) ?? 0) > 1 || firstIndex(vars, n) < v.from));
      const local = closest(v.name, others, false);
      if (local) {
        out.push({
          from: v.from,
          to: v.to,
          severity: 'warning',
          code: 'typo',
          params: { name: v.name, guess: local },
          fix: { from: v.from, to: v.to, insert: local },
        });
        continue;
      }
      const elsewhere = closest(v.name, known, false);
      if (elsewhere) {
        out.push({
          from: v.from,
          to: v.to,
          severity: 'info',
          code: 'typo',
          params: { name: v.name, guess: elsewhere },
          fix: { from: v.from, to: v.to, insert: elsewhere },
        });
        continue;
      }
      const builtin = closest(v.name, builtinList);
      if (builtin && builtin !== 'now') {
        out.push({
          from: v.from,
          to: v.to,
          severity: 'info',
          code: 'typoBuiltin',
          params: { name: v.name, guess: builtin },
          fix: { from: v.from, to: v.to, insert: builtin },
        });
        continue;
      }
    }
    if (v.defaultValue !== undefined) {
      const first = firstDefault.get(v.name);
      if (first === undefined) firstDefault.set(v.name, v.defaultValue);
      else if (first !== v.defaultValue)
        out.push({
          from: v.from,
          to: v.to,
          severity: 'info',
          code: 'duplicateDefault',
          params: { name: v.name, value: first },
        });
    }
  }

  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}

function firstIndex(vars: Occurrence[], name: string): number {
  return vars.find((v) => v.name === name)?.from ?? Infinity;
}

/**
 * Variable names in a text, in order of first appearance (cheap, for completions and typo context).
 * `except` skips the expression that starts at that offset, so a name being typed does not list itself.
 */
export function variableNames(src: string, except?: number): string[] {
  const seen = new Set<string>();
  for (const expr of scanExpressions(src)) {
    if (expr.from === except) continue;
    if (expr.node?.kind === 'var') seen.add(expr.node.name);
  }
  return [...seen];
}
