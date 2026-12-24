// Collapsible sections (v3.5), only on pages with a long stack of sections:
// Overview, Quizzes (Add quizzes), Add teacher (the form) and the
// Student results portal page.
//
//  - <div class="card" data-collapse="key">: that card, whose .card-head (or
//    first heading) gets a chevron;
//  - <div data-collapse-group="name">: every card directly inside it, keyed by
//    its heading (for cards built from data).
//
// Collapsed sections are remembered per staff account with the table layout.

import {reveal} from './disclosure.js';
import { isSectionCollapsed, setSectionCollapsed, onPrefsChange } from "./colResize.js";

const headOf = (card) => card.querySelector(":scope > .card-head") || card.querySelector(":scope > h2, :scope > h3");
const titleOf = (head) => (head.querySelector("h2, h3") || head).textContent.trim().replace(/\s+/g, " ").slice(0, 60);

function keyOf(card) {
  if (card.dataset.collapse) return card.dataset.collapse;
  const group = card.parentElement?.closest("[data-collapse-group]");
  const head = headOf(card);
  return group && head ? `${group.dataset.collapseGroup}:${titleOf(head).toLowerCase()}` : "";
}

function setState(card, collapsed, animate=false) {
  const apply=open=>card.classList.toggle("is-collapsed",!open);
  if(animate)reveal(card,!collapsed,apply);else apply(!collapsed);
  const btn = card._collapseBtn;
  if (btn) { btn.setAttribute("aria-expanded", String(!collapsed)); btn.title = collapsed ? "Expand" : "Collapse"; }
}

function enhance(card) {
  if (card._collapseReady) return;
  const head = headOf(card);
  const key = keyOf(card);
  if (!head || !key) return;
  card._collapseReady = true;
  card._collapseKey = key;
  card.classList.add("collapsible");
  head.classList.add("collapse-head");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "collapse-btn";
  btn.dataset.icon = "none";
  btn.setAttribute("aria-label", `${titleOf(head)}: show or hide`);
  btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  // The chevron goes right after the heading text.
  const h = head.matches("h2, h3") ? head : head.querySelector("h2, h3");
  (h || head).appendChild(btn);
  card._collapseBtn = btn;
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const now = btn.getAttribute('aria-expanded')==='true';
    setState(card, now,true);
    setSectionCollapsed(key, now);
  });
  setState(card, isSectionCollapsed(key));
}

function scan() {
  document.querySelectorAll(".card[data-collapse], [data-collapse-group] > .card").forEach(enhance);
}

export function initCollapse() {
  if (window.__collapse) return;
  window.__collapse = true;
  scan();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; scan(); });
  }).observe(document.body, { childList: true, subtree: true });
  onPrefsChange(() => document.querySelectorAll(".card.collapsible").forEach((c) => setState(c, isSectionCollapsed(c._collapseKey))));
}
