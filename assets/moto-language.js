const interfaceLanguage = byId("interface-language");
const languageKey = "mxrp:interface-language";
const configuredLanguage = localStorage.getItem(languageKey);
const preferredLanguage = Array.from(interfaceLanguage.options).some(option => option.value === configuredLanguage)
  ? configuredLanguage : "en";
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
interfaceLanguage.addEventListener("change", () => {
  localStorage.setItem(languageKey, interfaceLanguage.value);
  sessionStorage.setItem("mxrp:after-bot-switch", "host-settings");
  location.reload();
});
if (preferredLanguage !== "fr") {
  fetch(`/moto/${preferredLanguage}.json`).then(response => {
    if (!response.ok) throw new Error("Missing UI dictionary");
    return response.json();
  }).then(strings => {
    interfaceStrings = strings;
    document.documentElement.lang = preferredLanguage;
    translateStaticPage();
  }).catch(() => { interfaceLanguage.value = "fr"; });
}
