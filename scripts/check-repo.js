// Repo checks for CI: the plugin files parse and agree, every skill has a valid name and description, ships with its
// banner, a pill on the top banners and a home page section,
// and no file uses an em or en dash (house style).
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const errors = [];
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
const market = JSON.parse(read('.claude-plugin/marketplace.json'));
if (!market.plugins?.some((p) => p.name === plugin.name)) {
  errors.push(`marketplace.json lists no plugin named "${plugin.name}" (plugin.json)`);
}

for (const dir of fs.readdirSync(path.join(root, 'skills'))) {
  const file = `skills/${dir}/SKILL.md`;
  if (!fs.existsSync(path.join(root, file))) { errors.push(`${file} is missing`); continue; }
  const front = read(file).match(/^---\n([\s\S]*?)\n---/);
  const name = front?.[1].match(/^name:\s*(.+)$/m)?.[1].trim();
  const desc = front?.[1].match(/^description:\s*(.+)$/m)?.[1].trim();
  if (name !== dir) errors.push(`${file}: name "${name}" must match its folder "${dir}"`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name ?? '')) errors.push(`${file}: name must be lowercase with hyphens`);
  if (!desc) errors.push(`${file}: description is missing`);
  // An unquoted value with ": " or " #" is not valid YAML, and the skills installer skips the whole skill.
  for (const m of front?.[1].matchAll(/^([a-z-]+):[ \t]+(.+)$/gm) ?? []) {
    const v = m[2].trim();
    if (!/^["'\[{|>]/.test(v) && /: | #/.test(v)) errors.push(`${file}: quote the ${m[1]} value (it has ": " or " #")`);
  }
  const readme = path.join(root, `skills/${dir}/README.md`);
  if (!fs.existsSync(readme)) { errors.push(`skills/${dir}/README.md is missing`); continue; }
  // A skill ships complete: its own banner image, a pill on both top banners, and a section on the home page.
  const banner = read(`skills/${dir}/README.md`).match(/src="\.\.\/\.\.\/(assets\/[^"]+\.png)"/)?.[1];
  if (!banner) errors.push(`skills/${dir}/README.md: add its banner image (assets/<name>.png) at the top`);
  else if (!fs.existsSync(path.join(root, banner))) errors.push(`skills/${dir}/README.md: ${banner} is missing`);
  for (const top of ['assets/banner-dark.svg', 'assets/banner-light.svg']) {
    if (!read(top).includes(`>${dir}</text>`)) errors.push(`${top}: add a pill for ${dir}, then render the PNGs`);
  }
  if (!read('README.md').includes(`(skills/${dir}/)`)) errors.push(`README.md: add a section for ${dir}`);
}

const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.name === '.git' || e.name === 'node_modules') return [];
  return e.isDirectory() ? walk(p) : [p];
});
for (const file of walk('.')) {
  if (!/\.(md|js|json|ya?ml|svg)$/.test(file)) continue;
  if (/[\u2013\u2014]/.test(read(file))) errors.push(`${file}: uses an em or en dash`);
}

if (errors.length) {
  console.error(errors.map((e) => `- ${e}`).join('\n'));
  process.exit(1);
}
console.log('check-repo: plugin files, skill front matter and house style are fine.');
