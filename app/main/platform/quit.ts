// 二度終了を頼まれても、保存中は待つ
export function quitAfterClose(close: () => void | Promise<void>, quit: () => void) {
  let closing = false,
    finished = false;
  return (event: { preventDefault(): void }) => {
    if (finished) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      quit();
    }
    const timer = setTimeout(finish, 8000);
    void Promise.resolve().then(close).then(finish, finish);
  };
}
