// Builds the release zip: only what the landing page and the Classic and
// Enhanced versions need to run, plus the songs/ scripts.
//
//   deno task release [version]      e.g. deno task release 1.0
//
// The zip is made with `git archive` from the last commit, so it holds only
// committed files (never your music or the generated playlist files) and keeps
// the scripts' executable bit (the Mac's make-playlist.command needs it).
// Output: dist/C64ChristmasWeb-<version>.zip, with everything in a
// C64ChristmasWeb/ folder.

const NAME = 'C64ChristmasWeb';
const INCLUDE = ['index.html', 'README.md', 'LICENSE', 'classic', 'enhanced', 'shared', 'songs'];
const ROOT = new URL('../', import.meta.url);

async function git(...args) {
  const out = await new Deno.Command('git', { args, cwd: ROOT, stdout: 'piped', stderr: 'piped' }).output();
  const text = new TextDecoder().decode(out.stdout).trim();
  if (!out.success) throw new Error(`git ${args.join(' ')}: ${new TextDecoder().decode(out.stderr).trim()}`);
  return text;
}

const version = Deno.args[0] || (await git('log', '-1', '--format=%cd', '--date=format:%Y-%m-%d'));
if (!/^[\w.-]+$/.test(version)) throw new Error(`bad version "${version}"`);

// Changes that are not committed are not in the zip: say so.
const dirty = (await git('status', '--porcelain', '--', ...INCLUDE)).split('\n').filter(Boolean);
if (dirty.length) {
  console.warn('Warning: these changes are not committed and will not be in the zip:');
  for (const line of dirty) console.warn('  ' + line);
}

await Deno.mkdir(new URL('dist/', ROOT), { recursive: true });
const file = `dist/${NAME}-${version}.zip`;
await git('archive', '--format=zip', `--prefix=${NAME}/`, '-o', file, 'HEAD', '--', ...INCLUDE);

const count = (await git('ls-tree', '-r', '--name-only', 'HEAD', '--', ...INCLUDE)).split('\n').length;
const size = (await Deno.stat(new URL(file, ROOT))).size;
console.log(`${file}: ${count} files, ${(size / 1024).toFixed(0)} KB (from commit ${await git('rev-parse', '--short', 'HEAD')})`);
