// 検索のポップアップ：虫眼鏡ボタンか ⌘K（Windows は Ctrl+K）で開く
export function initSearch({ trigger, scrim, input, body }) {
  let returnFocus = null;
  const isOpen = () => !scrim.hidden;

  function render(query) {
    const p = document.createElement("p");
    p.className = "search-empty";
    p.textContent = query ? `No results for “${query}”` : "Type to search";
    body.replaceChildren(p);
  }

  function open() {
    if (isOpen()) return;
    returnFocus = document.activeElement;
    scrim.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    input.value = "";
    render("");
    requestAnimationFrame(() => input.focus());
  }

  function close() {
    if (!isOpen()) return;
    scrim.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    const back = returnFocus && returnFocus.isConnected && !returnFocus.closest("[inert]") ? returnFocus : null;
    back?.focus();
  }

  trigger.addEventListener("click", () => (isOpen() ? close() : open()));
  input.addEventListener("input", () => render(input.value.trim()));

  // 外側を押したら閉じる
  scrim.addEventListener("mousedown", (e) => {
    if (e.target === scrim) close();
  });

  // 開いているあいだは、ポップアップの外へフォーカスを出さない
  scrim.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      input.focus();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      isOpen() ? close() : open();
      return;
    }
    if (isOpen() && e.key === "Escape") {
      e.preventDefault();
      close();
    }
  });

  return { open, close };
}
