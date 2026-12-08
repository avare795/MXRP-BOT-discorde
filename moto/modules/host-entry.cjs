const { readFileSync, appendFileSync, statSync, renameSync } = require('node:fs');
const { join } = require('node:path');
const panel = join(process.env.MXRP_DATA, '.bot-dashboard');
const { token } = JSON.parse(readFileSync(join(panel, 'discord-bot-token.json'), 'utf8'));
const logPath = join(panel, 'moteur.log');
function writeLog(line) {
  try {
    if ((statSync(logPath, {throwIfNoEntry:false})?.size || 0) > 262144) renameSync(logPath, logPath + '.previous');
    const safe = String(line).replace(/https:\/\/discord\.com\/api[^\s]*\/webhooks\/[^\s]+/g, '[webhook]')
      .replace(/\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{15,}\b/g, '[jeton]');
    appendFileSync(logPath, new Date().toISOString() + ' ' + safe.slice(0,1000) + '\n');
  } catch {}
}
for (const level of ['log','warn','error']) {
  console[level] = (...values) => writeLog(values.map(value => typeof value === 'string' ? value : value?.code || value?.name || '').join(' '));
}
process.on('uncaughtExceptionMonitor', error => writeLog('Moteur arrêté : ' + error.name + ' ' + error.message));
require('discord.js');
void require('./webhook-releases.cjs').poll();
if (token) require('./gateway-entry.cjs');
else {
  for (const moduleName of ['config-bridge','tickets','member-notices','server-logs','social-notices',
    'self-roles','honeypot','automod','stat-channels','temp-voice','clear-messages','voice-moderation','discord-settings']) {
    require('./' + moduleName + '.cjs');
  }
  console.log('Options MXRP chargées • en attente du jeton Discord');
  setInterval(() => {}, 60000);
}
