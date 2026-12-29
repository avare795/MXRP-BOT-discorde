const {test} = require("node:test");
const assert = require("node:assert/strict");
const {EventEmitter} = require("node:events");
const {mkdtempSync, readdirSync, readFileSync, writeFileSync} = require("node:fs");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const {ChannelType, Collection, PermissionsBitField, PermissionFlagsBits: P} = require("discord.js");
const {read, save} = require("../modules/storage.cjs");
const {registerAutoMod} = require("../modules/automod.cjs");
const {registerHoneypot} = require("../modules/honeypot.cjs");
const {registerGiveaways} = require("../modules/giveaways.cjs");
const {registerTickets} = require("../modules/tickets.cjs");
const {sections} = require("../modules/discord-settings-fields.cjs");

const guildId = "111111111111111111";
const folder = () => mkdtempSync(join(tmpdir(), "mxrp-"));
const settle = () => new Promise(resolve => setTimeout(resolve, 40));
const allPermissions = {has: () => true, any: () => false};
function fakeClient() {
  const client = new EventEmitter();
  client.setMaxListeners(50);
  return Object.assign(client, {user: {id: "999999999999999999"}, isReady: () => false,
    guilds: {cache: new Map()}, channels: {fetch: async () => null}});
}

test("un fichier de réglages abîmé est mis de côté", () => {
  const directory = folder(), file = join(directory, "a.json");
  assert.deepEqual(read(file, {vide: true}), {vide: true});
  save(file, {nom: "Équipe"});
  assert.deepEqual(read(file, {}), {nom: "Équipe"});
  writeFileSync(file, '{"nom":');
  assert.deepEqual(read(file, {}), {});
  assert.ok(readdirSync(directory).some(name => name.startsWith("a.json.corrompu-")));
});

function message(content, permissions = 0n) {
  const entry = {content, guildId, channelId: "3", deletable: true, deleted: false, guild: {ownerId: "1"},
    author: {id: "222222222222222222", bot: false}, attachments: new Collection(), stickers: new Collection(),
    channel: {}, member: {permissions: new PermissionsBitField(permissions), roles: {cache: new Map()}}};
  entry.delete = async () => { entry.deleted = true; };
  return entry;
}
async function filtered(body, entry) {
  const client = fakeClient();
  registerAutoMod(client, {read, save, directory: folder(), contentAccess: true})
    .configure({id: guildId}, {enabled: true, ...body});
  client.emit("messageCreate", entry);
  await settle();
  return entry.deleted;
}
test("automodération : le staff est exempté par défaut", async () => {
  const rules = {invites: {enabled: true}};
  const text = "viens sur discord.gg/abcdef";
  assert.equal(await filtered({rules}, message(text)), true);
  assert.equal(await filtered({rules}, message("bonjour")), false);
  assert.equal(await filtered({rules}, message(text, P.ManageMessages)), false);
  assert.equal(await filtered({rules, staffExempt: false}, message(text, P.ManageMessages)), true);
});

test("salon piège : l’expulsion précède le nettoyage", async () => {
  const steps = [], client = fakeClient(), trap = "333333333333333333", user = "222222222222222222";
  const spam = {id: "5", author: {id: user}, createdTimestamp: Date.now(), delete: async () => steps.push("suppression")};
  const channel = {id: trap, type: ChannelType.GuildText, permissionsFor: () => allPermissions, bulkDelete: async () => new Map(),
    messages: {fetch: async () => new Collection([["5", spam]])}};
  const member = {kickable: true, permissions: {any: () => false}, kick: async () => steps.push("expulsion")};
  const directory = folder();
  save(join(directory, "honeypot.json"), {[guildId]: {channel: trap, enabled: true, imageEnabled: false}});
  registerHoneypot(client, {read, save, directory});
  client.emit("messageCreate", {guild: {id: guildId, members: {fetch: async () => member, fetchMe: async () => ({})},
    channels: {fetch: async () => new Map([[trap, channel]]), fetchActiveThreads: async () => ({threads: new Map()})}},
    author: {id: user}, channelId: trap, createdTimestamp: Date.now()});
  await settle();
  assert.deepEqual(steps, ["expulsion", "suppression"]);
});

test("giveaways : l’erreur explique le problème", async () => {
  const {configure} = registerGiveaways(fakeClient(), {read, save, directory: folder()});
  await assert.rejects(configure({id: guildId}, {action: "create", prize: ""}), error => error.publicMessage?.includes("lot"));
});

test("tickets : trois ouverts au maximum, et la fiche suit l’état", async () => {
  const client = fakeClient(), directory = folder(), user = "222222222222222222", staff = "444444444444444444";
  const panel = "a".repeat(20), created = [];
  save(join(directory, "tickets.json"), {tickets: {}, panels: {[panel]: {guild: guildId, category: "50", archive: "51",
    adminRoles: [staff], labels: [], mode: "button", revision: "x"}}});
  registerTickets(client, {read, save, directory});
  const guild = {id: guildId, roles: {everyone: {id: guildId}, fetch: async () => new Map([[staff, {}]])},
    members: {fetchMe: async () => ({})}, channels: {cache: new Map(), fetch: async () =>
      ({type: ChannelType.GuildCategory, id: "50", permissionsFor: () => allPermissions}),
    create: async () => {
      const channel = {id: `60${created.length}`, send: async payload => created.push(payload)};
      guild.channels.cache.set(channel.id, channel);
      return channel;
    }}};
  const click = async () => {
    const answers = [];
    client.emit("interactionCreate", {inGuild: () => true, isChatInputCommand: () => false, isStringSelectMenu: () => false,
      isModalSubmit: () => false, isButton: () => true, customId: `mx-ticket:direct:${panel}`, guildId, guild, user: {id: user},
      async deferReply() { this.deferred = true; }, editReply: async value => answers.push(value.content), reply: async value => answers.push(value.content)});
    await settle();
    return answers[0];
  };
  for (let index = 0; index < 3; index++) assert.match(await click(), /Votre ticket|Ton ticket/);
  assert.match(await click(), /déjà 3 tickets/);
  assert.equal(created.length, 3);
  assert.equal(created[0].embeds[0].fields[0].value, `<@${user}>`);
  client.emit("channelDelete", {id: "600"});
  assert.match(await click(), /ticket est ouvert/);
});

test("le menu /configurer respecte les limites de Discord", () => {
  assert.ok(Object.keys(sections).length <= 25);
  for (const entry of Object.values(sections)) assert.ok(entry.title && entry.emoji && entry.hint.length <= 80);
});

test("le code n’utilise pas de fonction absente du Node 18 embarqué", () => {
  const directory = join(__dirname, "../modules");
  for (const name of readdirSync(directory)) {
    assert.doesNotMatch(readFileSync(join(directory, name), "utf8"),
      /URL\.parse\(|Object\.groupBy|Map\.groupBy|Promise\.withResolvers|\.toSorted\(|\.toReversed\(|\.toSpliced\(|Array\.fromAsync/, name);
  }
});
