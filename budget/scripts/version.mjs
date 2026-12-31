// Gives every published version its own stamp, made from the app's files. Phones compare it with
// theirs to see if there's an update. The stamp is only in the published files, not kept in this folder.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const line = (version) => `// Filled in when the app is published (scripts/version.mjs)\nglobalThis.VERSION = '${version}';\n`;

export function makeStamp(root) {
  const hash = createHash('sha256');
  for (const dir of ['public', 'src']) {
    const files = readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
      .map((f) => path.join(f.parentPath, f.name)).filter((f) => path.relative(root, f) !== path.join('public', 'version.js')).sort();
    for (const f of files) hash.update(path.relative(root, f).replaceAll('\\', '/')).update('\0').update(readFileSync(f)).update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

export function stamp(root) {
  const file = path.join(root, 'public', 'version.js');
  writeFileSync(file, line(makeStamp(root)));
  process.on('exit', () => writeFileSync(file, line('dev'))); // also when publishing fails
}
