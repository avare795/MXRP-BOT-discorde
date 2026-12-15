function explicitMentions(content, requiredUsers = []) {
  const users = new Set(requiredUsers);
  const roles = new Set();
  for (const [, type, id] of content.matchAll(/<@([&!]?)(\d{16,22})>/g)) {
    const targets = type === "&" ? roles : users;
    if (targets.size < 100) targets.add(id);
  }
  return {parse: [], users: [...users], roles: [...roles]};
}
module.exports = {explicitMentions};
