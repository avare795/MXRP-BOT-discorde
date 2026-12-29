const interfaceLanguage = byId("interface-language");
const languagePreferenceKeys = {
  interfaceLanguage: "mxrp:interface-language",
  templateLanguage: "mxrp:template-language",
};
const pendingLanguageKey = field => languagePreferenceKeys[field] + ":pending";
let languagePreferenceSave = Promise.resolve();

function preferredPanelLanguage(field, selector) {
  const valid = value => Array.from(selector.options).some(option => option.value === value);
  const local = localStorage.getItem(languagePreferenceKeys[field]);
  const saved = document.documentElement.dataset[field];
  const pending = localStorage.getItem(pendingLanguageKey(field));
  if (valid(pending)) return pending;
  if (valid(saved)) return saved;
  if (!valid(local)) {
    const browser = navigator.language.slice(0, 2).toLowerCase();
    return valid(browser) ? browser : "en";
  }
  localStorage.setItem(pendingLanguageKey(field), local);
  return local;
}

function persistPendingLanguages() {
  languagePreferenceSave = languagePreferenceSave.then(async () => {
    if (byId("dashboard-shell").hidden) return;
    const pending = Object.fromEntries(Object.keys(languagePreferenceKeys)
      .map(field => [field, localStorage.getItem(pendingLanguageKey(field))])
      .filter(([, value]) => value));
    if (!Object.keys(pending).length) return;
    await request("/api/ui-preferences", pending);
    for (const [field, value] of Object.entries(pending)) {
      if (localStorage.getItem(pendingLanguageKey(field)) === value) localStorage.removeItem(pendingLanguageKey(field));
    }
  }).catch(() => {
    // Keep the browser's choice pending until it can reach the phone again.
  });
  return languagePreferenceSave;
}

function savePanelLanguage(field, value) {
  localStorage.setItem(languagePreferenceKeys[field], value);
  localStorage.setItem(pendingLanguageKey(field), value);
  return persistPendingLanguages();
}
document.addEventListener("host:authenticated", persistPendingLanguages);

const preferredLanguage = preferredPanelLanguage("interfaceLanguage", interfaceLanguage);
let interfaceStrings = {};
function uiText(value) {
  return Object.hasOwn(interfaceStrings, value) ? interfaceStrings[value] : value;
}

function translateStaticPage() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement.closest("script, style, textarea, code, pre")) continue;
    const source = node.data.trim();
    const target = uiText(source);
    if (source !== target) node.data = node.data.replace(source, target);
  }
  for (const node of document.querySelectorAll("[aria-label], [placeholder], [title]")) {
    for (const name of ["aria-label", "placeholder", "title"]) {
      if (node.hasAttribute(name)) node.setAttribute(name, uiText(node.getAttribute(name)));
    }
  }
}

interfaceLanguage.value = preferredLanguage;
interfaceLanguage.addEventListener("change", async () => {
  await savePanelLanguage("interfaceLanguage", interfaceLanguage.value);
  sessionStorage.setItem("mxrp:after-bot-switch", "host-settings");
  location.reload();
});
if (preferredLanguage !== "fr") {
  fetch(`/mxrp/${preferredLanguage}.json`).then(response => {
    if (!response.ok) throw new Error("Missing UI dictionary");
    return response.json();
  }).then(strings => {
    interfaceStrings = strings;
    document.documentElement.lang = preferredLanguage;
    translateStaticPage();
  }).catch(() => { interfaceLanguage.value = "fr"; });
}
