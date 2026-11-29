// About page: scroll reveals, number counters and the timeline progress line.
(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fmt = (n) => n.toLocaleString("en-US");

  function count(el) {
    const end = Number(el.dataset.count) || 0;
    const suffix = el.dataset.suffix || "";
    if (reduce) { el.textContent = fmt(end) + suffix; return; }
    const dur = 1400 + Math.min(end, 20000) / 40;
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 4);
      el.textContent = fmt(Math.round(end * e)) + (p === 1 ? suffix : "");
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  const items = document.querySelectorAll(".ab-rv");
  if (!("IntersectionObserver" in window)) {
    items.forEach((el) => el.classList.add("is-on"));
    document.querySelectorAll("[data-count]").forEach(count);
  } else {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        en.target.classList.add("is-on");
        en.target.querySelectorAll("[data-count]").forEach(count);
        io.unobserve(en.target);
      });
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.12 });
    items.forEach((el) => io.observe(el));
  }

  // Desktop: pack the two sides of the timeline so no side has empty gaps,
  // while each card still starts below the one before it.
  const packTl = () => {
    const ol = document.querySelector(".ab-tl");
    if (!ol) return;
    const ms = [...ol.querySelectorAll(".ab-ms")];
    if (innerWidth <= 640) {
      ol.classList.remove("is-packed"); ol.style.height = "";
      ms.forEach((m) => { m.style.top = ""; });
      return;
    }
    ol.classList.add("is-packed");
    const bottom = [0, 0];
    let last = -Infinity;
    ms.forEach((m, i) => {
      const side = i % 2;
      const top = Math.max(last + 64, bottom[side]);
      m.style.top = top + "px";
      bottom[side] = top + m.offsetHeight;
      last = top;
    });
    ol.style.height = Math.max(...bottom) + "px";
  };
  packTl();
  addEventListener("resize", packTl);
  addEventListener("load", packTl);

  // Timeline line fills as you scroll through it.
  const tl = document.querySelector(".ab-tl");
  if (tl) {
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = tl.getBoundingClientRect();
      const mid = innerHeight * 0.6;
      const p = Math.max(0, Math.min(1, (mid - r.top) / r.height));
      tl.style.setProperty("--ab-fill", (p * 100).toFixed(1) + "%");
    };
    addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(update); }, { passive: true });
    addEventListener("resize", update);
    update();
  }
})();
