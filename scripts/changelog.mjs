// Renders CHANGELOG.md from src/content/changelog.json (English). `--check` exits 1 when the file is stale.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entries = JSON.parse(fs.readFileSync(path.join(root, 'src/content/changelog.json'), 'utf8'));

export function renderChangelog(list) {
  const months = (d) => {
    const [y, m] = d.split('-').map(Number);
    return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(Date.UTC(y, m - 1, 15)),
    );
  };
  const out = [
    '# Changelog',
    '',
    'What changed in Boxy, newest first. Generated from `src/content/changelog.json` by `node scripts/changelog.mjs`;',
    "the same entries appear under Settings > About > What's new. Builds are identified by the calendar build id on",
    'the About page, not by a version number.',
    '',
  ];
  for (const e of list) {
    out.push(`## ${e.en.title}`, '', `${months(e.date)} (\`${e.key}\`)`, '');
    for (const item of e.en.items) out.push(`- ${item}`);
    out.push('');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = path.join(root, 'CHANGELOG.md');
  const text = renderChangelog(entries);
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (current !== text) {
      console.error('CHANGELOG.md is out of date. Run: node scripts/changelog.mjs');
      process.exit(1);
    }
    console.log('CHANGELOG.md is up to date.');
  } else {
    fs.writeFileSync(target, text);
    console.log(`Wrote ${path.relative(root, target)} (${entries.length} entries).`);
  }
}
