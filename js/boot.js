// This small, independent guard must run even when an SDK import fails.
(() => {
  const root = document.querySelector("[data-boot]");
  if (!root || root.hidden) return;
  function offerRetry() {
    if (root.hidden || root.querySelector(".load-retry")) return;
    const message = document.createElement("div");
    message.className = "load-retry";
    message.setAttribute("role","alert");
    message.textContent = "This page is taking longer than expected. Check your connection.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn";
    retry.textContent = "Reload page";
    retry.onclick = () => location.reload();
    message.append(retry);
    root.prepend(message);
  }
  const onError = event => {
    if (event.target?.matches?.('script[type="module"]') || event instanceof ErrorEvent) offerRetry();
  };
  const timeout = setTimeout(offerRetry, 25000);
  window.addEventListener("error", onError, true);
  const observer = new MutationObserver(() => {
    if (!root.hidden) return;
    clearTimeout(timeout);
    observer.disconnect();
    window.removeEventListener("error", onError, true);
    root.querySelector(".load-retry")?.remove();
  });
  observer.observe(root,{attributes:true,attributeFilter:["hidden"]});
})();
