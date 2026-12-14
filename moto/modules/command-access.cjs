const {readFileSync} = require("node:fs");
const {join} = require("node:path");

const staffNames = new Set(["Owner", "Staff", "Staff MXB", "Staff boutique"]);

function commandAccess(directory) {
  function permits(guild, member, actor) {
    if (!guild || !actor) return false;
    if (actor === guild.ownerId) return true;
    const roles = (Array.isArray(member?.roles) ? member.roles : [...(member?.roles?.cache?.keys() || [])])
      .filter(id => id !== guild.id);
    let policy = {};
    try {
      policy = JSON.parse(readFileSync(join(directory, `command-access-${guild.id}.json`), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") return false;
    }
    return roles.some(id => id === policy.staff || staffNames.has(guild.roles.cache.get(id)?.name));
  }

  return (interaction, member = interaction.member, guild = interaction.guild) =>
    permits(guild, member, interaction.user.id);
}

module.exports = {commandAccess};
