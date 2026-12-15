const {readFileSync} = require("node:fs");
const {homedir} = require("node:os");
const {join} = require("node:path");

const tokenFile = join(process.env.MXRP_DATA || homedir(), ".bot-dashboard", "discord-bot-token.json");
const memberFlags = (1 << 14) | (1 << 15);

async function start() {
  let token;
  try {
    token = JSON.parse(readFileSync(tokenFile, "utf8")).token;
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Jeton Discord illisible");
  }
  let enabled = false;
  let content = false;
  if (token) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch("https://discord.com/api/v10/applications/@me", {
          headers: {Authorization: `Bot ${token}`}, signal: AbortSignal.timeout(5000),
        });
        if (response.ok) {
          const flags = (await response.json()).flags;
          enabled = Boolean(flags & memberFlags);
          content = Boolean(flags & ((1 << 18) | (1 << 19)));
          break;
        }
        if (response.status === 401 || response.status === 403) break;
      } catch {
        // Start the bot with its regular features if Discord cannot report the intent.
      }
    }
  }
  process.env.MXRP_MEMBERS_INTENT = enabled ? "1" : "0";
  process.env.MXRP_MESSAGE_INTENT = content ? "1" : "0";
  require("./discord-app.cjs");
}

void start();
