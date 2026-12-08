const {readFileSync, renameSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');
const dir = join(process.env.MXRP_DATA, '.bot-dashboard');
const settings = join(dir, 'ragdoll-webhooks.json');
const sentFile = join(dir, 'ragdoll-sent.json');
const webhook = /^https:\/\/discord\.com\/api(?:\/v10)?\/webhooks\/\d{16,22}\/[A-Za-z0-9_-]{30,200}$/;
function read(path, defaults) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return defaults;
    throw error;
  }
}
function remember(path, data) {
  writeFileSync(path + '.partial', JSON.stringify(data), {mode:0o600});
  renameSync(path + '.partial', path);
}
async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options, redirect:'error', signal:AbortSignal.timeout(18000),
    headers:{'User-Agent':'MXRP-ragdoll-release-notifier', ...options.headers},
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}
async function poll() {
  let interval = 5000;
  try {
    const config = read(settings, {active:true, channels:[]});
    if (!config.active || !config.channels.length) return;
    interval = 300000;
    const known = read(sentFile, {});
    for (const id of Object.keys(known)) {
      if (!config.channels.some(channel => channel.id === id)) delete known[id];
    }
    const releases = [];
    for (let page = 1; page <= 10; page++) {
      const result = await request('https://api.github.com/repos/avare795/MXRP-ragdoll/releases?per_page=100&page=' + page, {
        headers:{Accept:'application/vnd.github+json'},
      });
      releases.push(...result.filter(release => !release.draft && release.published_at));
      if (result.length < 100) break;
    }
    releases.sort((first, second) => first.published_at.localeCompare(second.published_at) || first.id - second.id);
    for (const channel of config.channels) {
      if (!webhook.test(channel.url)) continue;
      const announced = new Set(known[channel.id] || []);
      for (const release of releases) {
        if (announced.has(release.id) || Date.parse(release.published_at) < Date.parse(channel.since)) continue;
        const current = read(settings, {active:true, channels:[]});
        if (!current.active || !current.channels.some(value => value.id === channel.id && value.url === channel.url &&
          value.mention === channel.mention && value.role === channel.role)) break;
        try {
          const embed = {
            title:(`${release.prerelease ? 'Préversion' : 'Nouvelle release'} · ${release.name || release.tag_name}`).slice(0,256),
            url:release.html_url, timestamp:release.published_at, color:0x5865f2,
            footer:{text:('MXRP-ragdoll · ' + release.tag_name).slice(0,2048)},
          };
          if (release.body?.trim()) embed.description = release.body.trim().slice(0,3000);
          const payload = {username:'MXRP-ragdoll Releases', embeds:[embed], allowed_mentions:{parse:[]}};
          if (channel.mention === 'everyone') {
            payload.content = '@everyone';
            payload.allowed_mentions.parse.push('everyone');
          } else if (channel.mention === 'role' && /^\d{16,22}$/.test(channel.role)) {
            payload.content = '<@&' + channel.role + '>';
            payload.allowed_mentions.roles = [channel.role];
          }
          const delivered = await request(channel.url + '?wait=true', {method:'POST',
            headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
          if (!delivered.id) throw new Error('Réponse Discord incomplète');
          announced.add(release.id);
          known[channel.id] = Array.from(announced);
          remember(sentFile, known);
          console.log('Ragdoll • annonce publiée pour le salon ' + channel.label);
        } catch { console.warn('Ragdoll • Discord n’a pas confirmé une annonce.'); break; }
      }
    }
  } catch { console.warn('Ragdoll • récupération des releases momentanément indisponible.'); }
  finally { setTimeout(poll, interval); }
}
module.exports = {poll};
