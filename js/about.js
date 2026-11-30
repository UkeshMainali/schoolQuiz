// About page: scroll reveals, counters, packed timeline, and the creative layer
// (custom cursor, dot field, X-ray portrait, magnetic letters/buttons, tilt, bursts).
(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const fmt = (n) => n.toLocaleString("en-US");
  const lerp = (a, b, t) => a + (b - a) * t;
  const mouse = { x: -9999, y: -9999, active: false, overPortrait: false };

  /* ---------------- Counters + reveals ---------------- */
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

  /* ---------------- Timeline: pack sides + fill line ---------------- */
  const tl = document.querySelector(".ab-tl");
  const packTl = () => {
    if (!tl) return;
    const ms = [...tl.querySelectorAll(".ab-ms")];
    if (innerWidth <= 640) {
      tl.classList.remove("is-packed"); tl.style.height = "";
      ms.forEach((m) => { m.style.top = ""; });
      return;
    }
    tl.classList.add("is-packed");
    const bottom = [0, 0];
    let last = -Infinity;
    ms.forEach((m, i) => {
      const side = i % 2;
      const top = Math.max(last + 64, bottom[side]);
      m.style.top = top + "px";
      bottom[side] = top + m.offsetHeight;
      last = top;
    });
    tl.style.height = Math.max(...bottom) + "px";
  };
  const fillTl = () => {
    if (!tl) return;
    const r = tl.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (innerHeight * 0.6 - r.top) / r.height));
    tl.style.setProperty("--ab-fill", (p * 100).toFixed(1) + "%");
  };
  packTl(); fillTl();
  addEventListener("resize", () => { packTl(); fillTl(); });
  addEventListener("load", () => { packTl(); fillTl(); });
  let sraf = 0;
  addEventListener("scroll", () => { if (!sraf) sraf = requestAnimationFrame(() => { sraf = 0; fillTl(); }); }, { passive: true });

  /* ---------------- Magnetic name letters ---------------- */
  const name = document.querySelector(".ab-name");
  const letters = [];
  if (name) {
    name.setAttribute("aria-label", name.textContent.replace(/\s+/g, " ").trim());
    name.querySelectorAll(":scope > span").forEach((word) => {
      [...word.childNodes].forEach((node) => {
        if (node.nodeType !== 3) return;
        const frag = document.createDocumentFragment();
        [...node.textContent].forEach((c) => {
          const s = document.createElement("span");
          s.className = "ab-ch"; s.textContent = c; s.setAttribute("aria-hidden", "true");
          frag.appendChild(s); letters.push(s);
        });
        node.replaceWith(frag);
      });
    });
  }

  /* ---------------- X-ray portrait ---------------- */
  const portrait = document.querySelector(".ab-portrait");
  const xray = document.querySelector(".ab-xray");
  const xr = { r: 0, target: 0, x: 50, y: 40, tx: 50, ty: 40 };
  function setXray() {
    xray.style.setProperty("--r", xr.r.toFixed(1) + "px");
    xray.style.setProperty("--mx", xr.x.toFixed(2) + "%");
    xray.style.setProperty("--my", xr.y.toFixed(2) + "%");
  }
  // Sweep: the lens opens over the whole face, then closes (on load and on tap).
  function sweep() {
    if (!xray || reduce) return;
    xr.tx = 50; xr.ty = 40; xr.x = 50; xr.y = 40;
    xr.target = xray.getBoundingClientRect().width * 0.95;
    setTimeout(() => { if (!mouse.overPortrait) xr.target = 0; }, 1400);
  }
  if (portrait && xray) {
    portrait.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = xray.getBoundingClientRect();
      xr.tx = ((e.clientX - r.left) / r.width) * 100;
      xr.ty = ((e.clientY - r.top) / r.height) * 100;
      xr.target = Math.max(70, r.width * 0.22);
      mouse.overPortrait = true;
    });
    portrait.addEventListener("pointerleave", () => { mouse.overPortrait = false; xr.target = 0; });
    portrait.addEventListener("click", (e) => { if (e.pointerType !== "mouse") sweep(); });
    setTimeout(sweep, 1500);
  }

  /* ---------------- Dot field ---------------- */
  const hero = document.querySelector(".ab-hero");
  const canvas = document.querySelector(".ab-field");
  let ctx = null, dots = [], cw = 0, ch = 0, heroVisible = true;
  function buildField() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    cw = hero.clientWidth; ch = hero.clientHeight;
    canvas.width = cw * dpr; canvas.height = ch * dpr;
    ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gap = innerWidth < 640 ? 22 : 26;
    dots = [];
    for (let y = gap / 2; y < ch; y += gap) for (let x = gap / 2; x < cw; x += gap) dots.push({ x, y, ox: 0, oy: 0, h: 0 });
    hero.classList.add("has-field");
  }
  function drawField(t) {
    if (!ctx || !heroVisible) return;
    ctx.clearRect(0, 0, cw, ch);
    const hr = hero.getBoundingClientRect();
    const mx = mouse.x - hr.left, my = mouse.y - hr.top;
    const R = 150;
    for (const d of dots) {
      let tx = 0, ty = 0, heat = 0;
      const dx = d.x - mx, dy = d.y - my;
      const dist = Math.hypot(dx, dy);
      if (dist < R) {
        const f = 1 - dist / R;
        heat = f;
        tx = (dx / (dist || 1)) * f * 18;
        ty = (dy / (dist || 1)) * f * 18;
      }
      if (!reduce) ty += Math.sin(t / 900 + d.x / 120 + d.y / 160) * 1.4;
      d.ox = lerp(d.ox, tx, 0.15); d.oy = lerp(d.oy, ty, 0.15); d.h = lerp(d.h, heat, 0.15);
      ctx.fillStyle = `rgba(26,115,232,${0.16 + d.h * 0.7})`;
      ctx.beginPath(); ctx.arc(d.x + d.ox, d.y + d.oy, 1.1 + d.h * 2.4, 0, 6.283); ctx.fill();
    }
  }
  if (canvas && hero) {
    buildField();
    addEventListener("resize", buildField);
    if ("IntersectionObserver" in window) new IntersectionObserver(([en]) => { heroVisible = en.isIntersecting; }).observe(hero);
  }

  /* ---------------- Custom cursor ---------------- */
  const cur = document.querySelector(".ab-cursor");
  const useCursor = !!(finePointer && !reduce && cur);
  const dot = cur && cur.querySelector(".ab-cursor-dot");
  const ring = cur && cur.querySelector(".ab-cursor-ring");
  const label = cur && cur.querySelector(".ab-cursor-label");
  const ringPos = { x: -100, y: -100 };
  if (useCursor) document.documentElement.classList.add("ab-has-cursor");

  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    mouse.x = e.clientX; mouse.y = e.clientY;
    if (!mouse.active) { mouse.active = true; ringPos.x = e.clientX; ringPos.y = e.clientY; }
    if (!useCursor) return;
    cur.classList.remove("is-hidden");
    const tgt = e.target.closest ? e.target.closest("[data-cursor], a, button") : null;
    const text = !tgt ? "" : tgt.hasAttribute("data-cursor") ? tgt.dataset.cursor : tgt.matches("a, button") ? "Open" : "";
    const isX = text === "X-ray";
    cur.classList.toggle("is-xray", isX);
    cur.classList.toggle("is-dark", !!(e.target.closest && e.target.closest(".ab-numbers, .ab-close-inner")));
    cur.classList.toggle("is-label", !!text && !isX);
    if (text && !isX && label.textContent !== text) label.textContent = text;
  }, { passive: true });
  document.addEventListener("pointerleave", () => { mouse.x = mouse.y = -9999; if (useCursor) cur.classList.add("is-hidden"); });
  addEventListener("pointerdown", () => { if (useCursor) cur.classList.add("is-down"); });
  addEventListener("pointerup", () => { if (useCursor) cur.classList.remove("is-down"); });

  /* ---------------- Click burst: ticks and marks ---------------- */
  const marks = ["✓", "✓", "+1", "A+", "✓", "★", "100%", "✓"];
  const colors = ["#1A73E8", "#1e9e5a", "#f5a300", "#5b9dff"];
  addEventListener("click", (e) => {
    if (reduce || e.detail === 0 || e.target.closest("a, .ab-q-opt")) return;
    burst(e.clientX, e.clientY);
  });
  function burst(x, y, n = 9) {
    if (reduce) return;
    for (let i = 0; i < n; i++) {
      const s = document.createElement("span");
      s.className = "ab-burst";
      s.textContent = marks[(Math.random() * marks.length) | 0];
      s.style.color = colors[i % colors.length];
      document.body.appendChild(s);
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.6;
      const d = 50 + Math.random() * 60;
      const rot = (Math.random() - 0.5) * 120;
      s.animate([
        { transform: `translate(${x}px, ${y}px) translate(-50%,-50%) scale(.4)`, opacity: 1 },
        { transform: `translate(${x + Math.cos(a) * d}px, ${y + Math.sin(a) * d}px) translate(-50%,-50%) rotate(${rot}deg)`, opacity: 1, offset: 0.6 },
        { transform: `translate(${x + Math.cos(a) * d * 1.2}px, ${y + Math.sin(a) * d * 1.2 + 30}px) translate(-50%,-50%) scale(.8) rotate(${rot * 1.4}deg)`, opacity: 0 },
      ], { duration: 900 + Math.random() * 300, easing: "cubic-bezier(.2,.7,.2,1)" }).onfinish = () => s.remove();
    }
  }

  /* ---------------- Pop quiz ---------------- */
  const quiz = document.querySelector("[data-quiz]");
  if (quiz) {
    const res = quiz.querySelector(".ab-q-result");
    let tries = 0;
    quiz.querySelectorAll(".ab-q-opt").forEach((opt) => {
      opt.addEventListener("click", () => {
        if (quiz.classList.contains("is-done") || opt.classList.contains("is-wrong")) return;
        tries++;
        if (opt.hasAttribute("data-ok")) {
          quiz.classList.add("is-done");
          opt.classList.add("is-right");
          quiz.querySelectorAll(".ab-q-opt:not(.is-right)").forEach((o) => o.classList.add("is-out"));
          const score = tries === 1 ? "100%" : tries === 2 ? "67%" : "33%";
          res.className = "ab-q-result is-on";
          res.innerHTML = '<i class="fa-solid fa-circle-check" aria-hidden="true"></i>Correct. Built by Ukesh Mainali.<span class="ab-q-score">' + score + "</span>";
          const r = opt.getBoundingClientRect();
          burst(r.left + r.width / 2, r.top + r.height / 2, 16);
        } else {
          opt.classList.add("is-wrong");
          res.className = "ab-q-result is-on is-try";
          res.innerHTML = '<i class="fa-solid fa-rotate-left" aria-hidden="true"></i>Try again';
        }
      });
    });
  }

  /* ---------------- Magnetic buttons ---------------- */
  if (finePointer && !reduce) {
    document.querySelectorAll("[data-magnet]").forEach((m) => {
      m.addEventListener("pointermove", (e) => {
        const r = m.getBoundingClientRect();
        m.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.3}px, ${(e.clientY - r.top - r.height / 2) * 0.4}px)`;
      });
      m.addEventListener("pointerleave", () => { m.style.transform = ""; });
    });

    /* Tilt cards */
    document.querySelectorAll(".ab-ms-card, .ab-step").forEach((c) => {
      c.addEventListener("pointermove", (e) => {
        const r = c.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        c.style.setProperty("--ry", ((px - 0.5) * 8).toFixed(2) + "deg");
        c.style.setProperty("--rx", ((0.5 - py) * 8).toFixed(2) + "deg");
        c.style.setProperty("--gx", (px * 100).toFixed(1) + "%");
        c.style.setProperty("--gy", (py * 100).toFixed(1) + "%");
        c.classList.add("is-tilting");
      });
      c.addEventListener("pointerleave", () => c.classList.remove("is-tilting"));
    });
  }

  /* ---------------- One animation loop ---------------- */
  function frame(t) {
    if (useCursor && mouse.active) {
      ringPos.x = lerp(ringPos.x, mouse.x, 0.18); ringPos.y = lerp(ringPos.y, mouse.y, 0.18);
      dot.style.transform = `translate(${mouse.x}px, ${mouse.y}px)`;
      ring.style.transform = `translate(${ringPos.x}px, ${ringPos.y}px)`;
    }
    if (xray) {
      xr.r = lerp(xr.r, xr.target, 0.12);
      xr.x = lerp(xr.x, xr.tx, 0.25); xr.y = lerp(xr.y, xr.ty, 0.25);
      if (xr.r < 0.5 && xr.target === 0) xr.r = 0;
      setXray();
    }
    if (letters.length && finePointer && !reduce && mouse.active) {
      for (const l of letters) {
        const r = l.getBoundingClientRect();
        const dx = mouse.x - (r.left + r.width / 2 - (l._x || 0)), dy = mouse.y - (r.top + r.height / 2 - (l._y || 0));
        const f = Math.max(0, 1 - Math.hypot(dx, dy) / 220);
        l._x = dx * f * 0.12; l._y = dy * f * 0.12 - f * 10;
        l.style.transform = f ? `translate(${l._x}px, ${l._y}px) rotate(${dx * f * 0.04}deg)` : "";
        l.classList.toggle("is-hot", f > 0.55);
      }
    }
    drawField(t);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
