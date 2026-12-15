const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const root = path.resolve(process.argv[2]);
const runtimeRequire = createRequire(path.join(root, 'package.json'));
const babel = runtimeRequire('@babel/core');
const sets = runtimeRequire.resolve('@babel/plugin-transform-unicode-sets-regex');
const properties = runtimeRequire.resolve('@babel/plugin-transform-unicode-property-regex');

function compile(folder) {
  for (const entry of fs.readdirSync(folder, {withFileTypes:true})) {
    if (entry.name.startsWith('.')) continue;
    const target = path.join(folder, entry.name);
    if (entry.isDirectory()) compile(target);
    else if (/\.(?:cjs|js)$/.test(entry.name)) {
      const original = fs.readFileSync(target, 'utf8');
      if (!original.includes('\\p{') && !original.includes('\\P{')) continue;
      const result = babel.transformSync(original, {
        plugins:[sets, properties], filename:target, configFile:false, babelrc:false,
        compact:false, retainLines:true, sourceMaps:false,
      });
      fs.writeFileSync(target, result.code + '\n');
    }
  }
}

compile(path.join(root, 'modules'));
for (const name of ['discord.js','discord-api-types','@discordjs/builders'])
  compile(path.join(root, 'node_modules', name));

