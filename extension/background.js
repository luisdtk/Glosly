
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  chrome.contextMenus.create({ id: "ask", title: "Ask Glosly about \"%s\"", contexts: ["selection"] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "ask" || !info.selectionText) return;
  await chrome.storage.session.set({ question: info.selectionText.slice(0, 300) });
  await chrome.sidePanel.open({ tabId: tab.id });
});

chrome.storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
