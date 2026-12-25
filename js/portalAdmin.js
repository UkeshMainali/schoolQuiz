import { loadError } from "./utilities.js";
// Student results portal settings (Admin, v3.3): "Student Result Visibility".
//
//   settings/portal   { enabled, version, categories, categoryDefault,
//                       noTabVisible, aggregates, info }
//   quizzes/{id}.portalVisibility   "show" | "hide" | missing (follow its tab)
//
// Saving raises `version`: the rules then refuse every summary published
// under the old settings, and this page publishes them again at once.
// See portalCore.js for how the portal stays private.

import { db, doc, setDoc, updateDoc, writeBatch, serverTimestamp } from "./firebase.js";
import { session } from "./roles.js";
import { teacher, appNotice, onTeacherChange } from "./teacherState.js";
import { allStudents, directory } from "./students.js";
import { printHtml } from "./print.js";
import { logActivity } from "./auth.js";
import {
  INFO_FIELDS, PORTAL_DOC, loadPortalSettings, loadAllKeys, issueCode, removeCode, formatCode, quizVisible, normalizePortal
} from "./portalCore.js";
import { publishAll } from "./portalPublish.js";
import { categoryName, updateStamp } from "./quizCategories.js";
import { escapeHtml, friendlyError, pluralize, formatDateTime, skeleton, confirmDialog, inputDialog, sectionsFor } from "./utilities.js";

export class PortalAdmin {
  constructor(container) {
    this.el = container;
    this.cls = { grade: "", section: "" };
    this.quizFilter = { search: "", grade: "" };
    this.codeSearch = "";
    this.el.addEventListener("click", (e) => this.onClick(e));
    this.el.addEventListener("change", (e) => this.onChange(e));
    this.el.addEventListener("input", (e) => {
      if (e.target.matches("[data-pq=search]")) { this.quizFilter.search = e.target.value; this.renderQuizzes(); }
      if (e.target.matches("[data-pc=search]")) { this.codeSearch = e.target.value; this.renderCodes(); }
    });
    onTeacherChange((what) => { if (this.shown && !this.dirty && (what === "quizzes" || what === "categories")) this.renderQuizzes(); });
  }

  async show() {
    this.shown = true;
    if (this.dirty || this.loading) return;
    this.loading = true;
    this.el.innerHTML = skeleton("settings", { cols: 4, rows: 4 });
    try {
      [this.saved, this.keys] = await Promise.all([loadPortalSettings(), loadAllKeys()]);
      this.draft = normalizePortal(JSON.parse(JSON.stringify(this.saved)));
      this.quizDraft = new Map(); // quizId -> "show" | "hide" | ""
      this.render();
    } catch (err) {
      console.error(err);
      loadError(this.el, `Could not load the portal settings. ${friendlyError(err)}`, () => this.show());
    } finally { this.loading = false; }
  }

  setDirty(on = true) {
    this.dirty = on;
    const bar = this.el.querySelector("[data-p=savebar]");
    if (bar) bar.hidden = !on;
  }

  render() {
    const d = this.draft;
    const expanded = new Set([...this.el.querySelectorAll("details[data-group][open]")].map(node=>node.dataset.group));
    const scope = (k,label,global=false) => {
      const options = global ? [] : [["","Inherit"]];
      options.push(["true","Required"],["false","Optional"]);
      const value = String(d.login?.[k] ?? (global ? false : ""));
      return `<label class="field"><span>${escapeHtml(label)}</span><select data-login="${escapeHtml(k)}">${options.map(([v,name]) => `<option value="${v}" ${value === v ? "selected" : ""}>${name}</option>`).join("")}</select></label>`;
    };
    this.el.innerHTML = `
      <details class="card policy-card" data-group="login">
        <summary>Student sign-in codes</summary>
        <section class="policy-section">
          <div class="policy-line"><div><h3>School sign-in rule</h3>
          <p>Choose when students need their personal code. Results always require one.</p></div>
          ${scope("all","School default",true)}</div>
        </section>
        <section class="policy-section">
          <h3>Tests and examinations</h3>
          <p>These exceptions apply across the school.</p>
        <label class="check"><input type="checkbox" data-test-keys ${d.requireTestKeys ? "checked":""}> Require keys for every Test</label>
        <label class="check"><input type="checkbox" data-exemption="entryOptional" ${d.entryOptional?"checked":""}> Allow exam entry without an exam code across the school</label>
        <label class="check"><input type="checkbox" data-exemption="resultOptional" ${d.resultOptional?"checked":""}> Allow published exam results with personal code alone</label>
        </section>
        <section class="policy-section">
        <h3>Grade and section overrides</h3>
        <p>Sections inherit the grade rule. Grades inherit the school default.</p>
        <div class="grade-policies">${teacher.settings.grades.map(g => `<details data-group="grade-${escapeHtml(g)}"><summary>Grade ${escapeHtml(g)}</summary><div class="portal-grid">${scope(g,"Grade default")}${sectionsFor(teacher.settings,g).map(s => scope(g+"_"+s,"Section "+s)).join("")}</div></details>`).join("")}</div>
      </section>
      </details>
      <details class="card policy-card" data-group="practice"><summary>Student Live Classroom</summary>
        <section class="policy-section policy-line"><div><h3>Student practice</h3>
          <p>Students can check answers as they practise. Only open normal quizzes are eligible.</p></div>
          <label class="switch"><input type="checkbox" data-practice="enabled" ${d.practice?.enabled?"checked":""}><span class="switch-track" aria-hidden="true"></span><span class="sr-only">Enable student practice</span></label>
        </section>
        <section class="policy-section"><h3>Class access</h3>
          <p>Select the sections that can open Live Classroom.</p>
        <div class="practice-classes">${teacher.settings.grades.map(g=>`<fieldset><legend>Grade ${escapeHtml(g)}</legend>${sectionsFor(teacher.settings,g).map(s=>`<label class="check"><input type="checkbox" data-practice="classes" value="${escapeHtml(g+"_"+s)}" ${d.practice?.classes?.includes(g+"_"+s)?"checked":""}> ${escapeHtml(s)}</label>`).join("")}</fieldset>`).join("")}</div>
        </section>
        <section class="policy-section"><h3>Quiz availability</h3>
          <p>Clear this option to choose specific quizzes.</p>
          <label class="check"><input type="checkbox" data-practice="all" ${d.practice?.all?"checked":""}> All open normal quizzes, including future ones</label>
        <details class="practice-list" data-group="banks"><summary>Choose individual quizzes</summary><div class="practice-options">
        ${[...teacher.quizzes.values()].filter(q=>!q.archived && (q.assessmentType || "normal")==="normal").map(q=>`<label class="check"><input type="checkbox" data-practice="ids" value="${escapeHtml(q.id)}" ${d.practice?.ids?.includes(q.id)?"checked":""}> ${escapeHtml(q.grade)} · ${escapeHtml(q.title)}</label>`).join("")}
        </div></details></section>
      </details>
      <div class="card portal-hero ${d.enabled ? "is-on" : ""}">
        <span class="portal-hero-icon" aria-hidden="true"><i class="fa-solid fa-${d.enabled ? "eye" : "eye-slash"}"></i></span>
        <div class="portal-hero-text">
          <h2>Student Result Portal is ${d.enabled ? "on" : "off"}</h2>
        </div>
        <label class="switch"><input type="checkbox" data-p="enabled"${d.enabled ? " checked" : ""}><span class="switch-track" aria-hidden="true"></span><span class="sr-only">Enable Student Result Portal</span></label>
      </div>

      <div class="portal-grid">
        <div class="card" data-collapse="portal:see">
          <div class="card-head"><div><h2>What students can see</h2></div></div>
          <div class="perm-list">${INFO_FIELDS.map(([k, label]) => `<label class="check"><input type="checkbox" data-pinfo="${k}"${d.info[k] ? " checked" : ""}> ${escapeHtml(label)}</label>`).join("")}</div>
          <div class="field" style="margin-top:14px"><span class="label">Totals and percentages count</span>
            <label class="check"><input type="radio" name="pagg" value="visible"${d.aggregates === "visible" ? " checked" : ""}> Only visible assessments</label>
            <label class="check"><input type="radio" name="pagg" value="all"${d.aggregates === "all" ? " checked" : ""}> All assigned assessments</label>
          </div>
        </div>

        <div class="card" data-collapse="portal:categories">
          <div class="card-head"><div><h2>Assessment categories</h2></div></div>
          <div data-p="cats"></div>
        </div>
      </div>

      <div class="card table-card" data-collapse="portal:assessments">
        <div class="card-head"><div><h2>Individual assessments</h2></div></div>
        <div class="qtoolbar">
          <label class="qsearch"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" data-pq="search" placeholder="Search" aria-label="Search quiz title" value="${escapeHtml(this.quizFilter.search)}"></label>
          <div class="qfilter"><select data-pq="grade" aria-label="Grade"><option value="">All grades</option>${teacher.settings.grades.map((g) => `<option value="${escapeHtml(g)}"${g === this.quizFilter.grade ? " selected" : ""}>Grade ${escapeHtml(g)}</option>`).join("")}</select></div>
        </div>
        <div class="table-wrap"><table class="data-table compact"><thead><tr><th>Quiz</th><th>Tab</th><th>Grade</th><th>Students see it</th><th>Setting</th></tr></thead><tbody data-p="quizzes"></tbody></table></div>
      </div>

      <div class="card table-card" data-collapse="portal:codes">
        <div class="card-head"><div><h2>Access codes</h2></div></div>
        <div class="qtoolbar">
          <label class="qsearch"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" data-pc="search" placeholder="Search" aria-label="Search students by name, roll number or code" value="${escapeHtml(this.codeSearch)}"></label>
          <div class="qfilter"><select data-pc="grade" aria-label="Grade"><option value="">Choose a grade</option>${teacher.settings.grades.map((g) => `<option value="${escapeHtml(g)}"${g === this.cls.grade ? " selected" : ""}>Grade ${escapeHtml(g)}</option>`).join("")}</select></div>
          <div class="qfilter"><select data-pc="section" aria-label="Section"><option value="">All sections</option>${(this.cls.grade ? sectionsFor(teacher.settings, this.cls.grade) : []).map((s) => `<option value="${escapeHtml(s)}"${s === this.cls.section ? " selected" : ""}>Section ${escapeHtml(s)}</option>`).join("")}</select></div>
          <div class="qtoolbar-end"><button type="button" class="btn btn-small" data-p="publish" data-icon="rotate">Publish latest results now</button></div>
        </div>
        <div data-p="keyHealth" role="status" class="small muted"></div>
        <div data-p="codes"></div>
      </div>

      <div class="savebar" data-p="savebar" hidden>
        <span><b>Unsaved changes</b></span>
        <span><button type="button" class="btn" data-p="discard">Discard</button> <button type="button" class="btn btn-primary" data-p="save" data-icon="floppy-disk">Save and publish</button></span>
      </div>`;
    this.el.querySelectorAll("details[data-group]").forEach(node=>{node.open=expanded.has(node.dataset.group)});
    const choices=this.el.querySelector(".practice-options");
    if(!choices.children.length)choices.textContent="There are no normal quizzes to select.";
    this.renderCats();
    this.renderQuizzes();
    this.renderCodes();
    this.setDirty(!!this.dirty);
  }

  renderCats() {
    const d = this.draft;
    const box = this.el.querySelector("[data-p=cats]");
    const row = (id, name, owner, on) => `<div class="cat-row"><span><b>${escapeHtml(name)}</b>${owner ? ` <span class="small muted">${escapeHtml(owner)}</span>` : ""}</span>
      <label class="switch switch-sm"><input type="checkbox" data-pcat="${escapeHtml(id)}"${on ? " checked" : ""}><span class="switch-track" aria-hidden="true"></span><span class="sr-only">${escapeHtml(name)} visible</span></label></div>`;
    const cats = teacher.categories;
    box.innerHTML = `<div class="cat-list">
      ${cats.map((c) => row(c.id, c.name, c.ownerId === session.teacherId ? "" : c.ownerName || "teacher", d.categories[c.id] === undefined ? d.categoryDefault : d.categories[c.id] === true)).join("")}
      ${row("__notab", "No tab", "", d.noTabVisible)}
      </div>
      <label class="check small" style="margin-top:10px"><input type="checkbox" data-p="catdefault"${d.categoryDefault ? " checked" : ""}> New tabs are visible to students</label>`;
  }

  quizSetting(q) {
    return this.quizDraft.has(q.id) ? this.quizDraft.get(q.id) : (q.portalVisibility || "");
  }

  renderQuizzes() {
    const body = this.el.querySelector("[data-p=quizzes]");
    if (!body) return;
    const term = this.quizFilter.search.trim().toLowerCase();
    const tabIds = new Set(teacher.categories.map((c) => c.id));
    const list = [...teacher.quizzes.values()].filter((q) => !q.archived)
      .filter((q) => !this.quizFilter.grade || String(q.grade) === this.quizFilter.grade)
      .filter((q) => !term || String(q.title).toLowerCase().includes(term))
      .sort((a, b) => String(a.grade).localeCompare(String(b.grade), undefined, { numeric: true }) || String(a.title).localeCompare(String(b.title), undefined, { numeric: true }));
    body.innerHTML = list.map((q) => {
      const setting = this.quizSetting(q);
      const vis = quizVisible({ ...q, portalVisibility: setting }, this.draft, tabIds);
      const tabVis = quizVisible({ ...q, portalVisibility: "" }, this.draft, tabIds);
      return `<tr><td>${escapeHtml(q.title)}${q.active ? "" : ' <span class="badge badge-muted">Closed</span>'}</td>
        <td class="small">${escapeHtml(q.categoryId && tabIds.has(q.categoryId) ? categoryName(q.categoryId, teacher.categories) : "No tab")}</td>
        <td class="small nowrap">${q.grade ? `Grade ${escapeHtml(q.grade)}` : "Any"}</td>
        <td>${vis ? '<span class="badge badge-success"><i class="fa-solid fa-eye" aria-hidden="true"></i> Visible</span>' : '<span class="badge badge-muted"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> Hidden</span>'}</td>
        <td><select data-pquiz="${escapeHtml(q.id)}" aria-label="Visibility of ${escapeHtml(q.title)}">
          <option value=""${setting === "" ? " selected" : ""}>Follow tab (${tabVis ? "visible" : "hidden"})</option>
          <option value="show"${setting === "show" ? " selected" : ""}>Always show</option>
          <option value="hide"${setting === "hide" ? " selected" : ""}>Hide (results not released)</option></select></td></tr>`;
    }).join("") || '<tr><td colspan="5" class="empty">No quizzes match.</td></tr>';
  }

  classStudents() {
    if (!this.cls.grade) return [];
    return allStudents().filter((s) => String(s.grade) === this.cls.grade && (!this.cls.section || String(s.section) === this.cls.section))
      .sort((a, b) => String(a.section).localeCompare(String(b.section)) || Number(a.rollNo) - Number(b.rollNo));
  }

  /** Students shown in the table: the chosen class, narrowed by the search (a search alone looks through every grade). */
  shownStudents() {
    const term = this.codeSearch.trim().toLowerCase();
    if (!term) return this.classStudents();
    const plain = term.replace(/[^a-z0-9]/g, "");
    const base = this.cls.grade ? this.classStudents()
      : allStudents().slice().sort((a, b) => String(a.grade).localeCompare(String(b.grade), undefined, { numeric: true }) || String(a.section).localeCompare(String(b.section)) || Number(a.rollNo) - Number(b.rollNo));
    return base.filter((s) => {
      const code = String(this.keys.get(s.id)?.code || "").toLowerCase();
      return String(s.name || "").toLowerCase().includes(term) || String(s.rollNo) === term
        || (plain.length >= 3 && code.includes(plain));
    });
  }

  renderCodes() {
    const box = this.el.querySelector("[data-p=codes]");
    const health=this.el.querySelector("[data-p=keyHealth]");
    if(directory.loaded){
      const missing=allStudents().filter(s=>!this.keys.has(s.id));
      const unmatched=[...this.keys.keys()].filter(id=>!directory.byId.has(id));
      health.replaceChildren();
      if(missing.length||unmatched.length){
        const details=document.createElement("details"), heading=document.createElement("summary");
        heading.textContent=missing.length+" students without a code · "+unmatched.length+" unmatched codes";
        details.append(heading);
        const explain=document.createElement("p");
        explain.textContent="Confirm missing students by grade and roll before issuing a new code. Unmatched codes cannot be reassigned automatically.";
        details.append(explain);
        const list=document.createElement("ul");
        for(const student of missing){
          const li=document.createElement("li");
          li.textContent="Missing code · Grade "+student.grade+" "+student.section+" · Roll "+student.rollNo;
          list.append(li);
        }
        for(const id of unmatched){
          const li=document.createElement("li");
          li.textContent="Unmatched code · Verify former student ID "+id+" against the school archive.";
          list.append(li);
        }
        details.append(list);health.append(details);
      }
    }
    const searching = !!this.codeSearch.trim();
    if (!this.cls.grade && !searching) { box.innerHTML = ''; return; }
    const classList = this.cls.grade ? this.classStudents() : [];
    const list = this.shownStudents();
    const missing = classList.filter((s) => !this.keys.has(s.id)).length;
    box.innerHTML = `${!this.cls.grade ? "" : `<div class="actions-row">
        <button type="button" class="btn btn-primary" data-p="issue-missing" data-icon="key"${missing ? "" : " disabled"}>Create codes for ${pluralize(missing, "student")} without one</button>
        <button type="button" class="btn" data-p="print" data-icon="print"${classList.some((s) => this.keys.has(s.id)) ? "" : " disabled"}>Print code slips</button>
      </div>`}
      <div class="table-wrap"><table class="data-table compact"><thead><tr><th>Student</th><th>Class</th><th class="num">Roll</th><th>Access code</th><th class="actions-col">Actions</th></tr></thead>
      <tbody>${list.map((s) => {
        const k = this.keys.get(s.id);
        return `<tr><td>${escapeHtml(s.name)}</td><td class="nowrap">Grade ${escapeHtml(s.grade)} ${escapeHtml(s.section)}</td><td class="num">${escapeHtml(s.rollNo)}</td>
          <td>${k ? `<code class="code-pill">${escapeHtml(formatCode(k.code))}</code>` : '<span class="muted small">No code</span>'}</td>
          <td class="actions-cell"><button type="button" class="btn btn-small" data-pcode="${escapeHtml(s.id)}">${k ? "New code" : "Create code"}</button>
          ${k ? `<button type="button" class="btn btn-small" data-toggle-code="${escapeHtml(s.id)}">${k.disabled ? "Enable" : "Disable"}</button> <button type="button" class="btn btn-small" data-expiry="${escapeHtml(s.id)}">${k.expiresAt ? "Expires "+escapeHtml(formatDateTime(k.expiresAt)) : "Set expiry"}</button> <button type="button" class="btn btn-small btn-danger" data-prm="${escapeHtml(s.id)}">Remove</button>` : ""}</td></tr>`;
      }).join("") || `<tr><td colspan="5" class="empty">${searching ? "No students match." : "No registered students in this class."}</td></tr>`}</tbody></table></div>`;
  }

  onChange(e) {
    const t = e.target;
    const d = this.draft;
    if (t.dataset.exemption) { d[t.dataset.exemption]=t.checked; this.setDirty(); return; }
    if (t.matches("[data-test-keys]")) { d.requireTestKeys=t.checked; this.setDirty(); return; }
    if (t.dataset.practice) {
      const k=t.dataset.practice;
      d.practice ||= {};
      if (["classes","ids"].includes(k)) d.practice[k]=[...this.el.querySelectorAll('[data-practice="'+k+'"]:checked')].map(el=>el.value);
      else d.practice[k]=t.checked;
      this.setDirty(); return;
    }
    if (t.matches("[data-login]")) {
      d.login ||= {};
      if (t.value === "") delete d.login[t.dataset.login];
      else d.login[t.dataset.login] = t.value === "true";
      this.setDirty(); return;
    }
    if (t.matches("[data-p=enabled]")) { d.enabled = t.checked; this.setDirty(); this.render(); return; }
    if (t.dataset.pinfo) { d.info[t.dataset.pinfo] = t.checked; this.setDirty(); return; }
    if (t.name === "pagg") { d.aggregates = t.value; this.setDirty(); return; }
    if (t.dataset.pcat) {
      if (t.dataset.pcat === "__notab") d.noTabVisible = t.checked; else d.categories[t.dataset.pcat] = t.checked;
      this.setDirty(); this.renderQuizzes(); return;
    }
    if (t.matches("[data-p=catdefault]")) { d.categoryDefault = t.checked; this.setDirty(); this.renderCats(); this.renderQuizzes(); return; }
    if (t.dataset.pquiz) {
      const q = teacher.quizzes.get(t.dataset.pquiz);
      if (q && this.quizSetting(q) === t.value) return; // no real change (e.g. the styled select starting up)
      this.quizDraft.set(t.dataset.pquiz, t.value); this.setDirty(); this.renderQuizzes(); return;
    }
    if (t.matches("[data-pq=grade]")) { this.quizFilter.grade = t.value; this.renderQuizzes(); return; }
    if (t.matches("[data-pc=grade]")) { this.cls = { grade: t.value, section: "" }; this.render(); return; }
    if (t.matches("[data-pc=section]")) { this.cls.section = t.value; this.renderCodes(); }
  }

  async onClick(e) {
    const t = e.target.closest("button");
    if (!t || t.disabled) return;
    const run = async (fn) => { try { await fn(); } catch (err) { console.error(err); appNotice(friendlyError(err), "error"); } };
    if (t.dataset.expiry) return run(async () => {
      const id=t.dataset.expiry;
      const days=await inputDialog({title:"Personal code expiry",text:"Enter 0 to remove expiry. This also ends verified sessions.",field:{label:"Days from now",maxLength:4},validate:v=>/^\d{1,4}$/.test(v)?"":"Enter a whole number of days."});
      if (days===null || days===undefined) return;
      const expiresAt=Number(days) ? new Date(Date.now()+Number(days)*86400000) : null;
      await updateDoc(doc(db,"portalKeys",id),{expiresAt,issuedAt:serverTimestamp()});
      this.keys.get(id).expiresAt=expiresAt;
      logActivity("portal_codes","Changed personal code expiry",id);
      this.renderCodes();
    });
    if (t.matches("[data-toggle-code]")) return run(async () => {
      const id = t.dataset.toggleCode, key = this.keys.get(id);
      const disabled = !key.disabled;
      await updateDoc(doc(db, "portalKeys", id), {disabled, issuedAt:serverTimestamp()});
      key.disabled = disabled;
      logActivity("portal_codes", (disabled ? "Disabled" : "Enabled") + " personal code", id);
      this.renderCodes();
    });
    if (t.matches("[data-p=save]")) return run(() => this.save(t));
    if (t.matches("[data-p=discard]")) { this.dirty = false; return this.show(); }
    if (t.matches("[data-p=publish]")) return run(() => this.publish(t));
    if (t.matches("[data-p=issue-missing]")) return run(() => this.issueMany(this.classStudents().filter((s) => !this.keys.has(s.id))));
    if (t.matches("[data-p=print]")) return this.printSlips();
    if (t.dataset.pcode) {
      const s = directory.byId.get(t.dataset.pcode);
      if (!s) return undefined;
      if (this.keys.has(s.id)) {
        const ok = await confirmDialog({ title: `New access code for ${s.name}?`, text: "The old code stops working at once. Give the student the new slip.", okText: "Create new code" });
        if (!ok) return undefined;
      }
      return run(() => this.issueMany([s]));
    }
    if (t.dataset.prm) {
      const s = directory.byId.get(t.dataset.prm);
      const ok = await confirmDialog({ title: `Remove ${s?.name || "this student"}'s access code?`, text: "They can no longer open their results until you create a new code.", okText: "Remove code", danger: true });
      if (!ok) return undefined;
      return run(async () => { await removeCode(t.dataset.prm, this.keys.get(t.dataset.prm)); this.keys.delete(t.dataset.prm); logActivity("portal_codes","Revoked personal code",t.dataset.prm); this.renderCodes(); appNotice("Access code removed.", "success"); });
    }
    return undefined;
  }

  async save(btn) {
    btn.disabled = true;
    const next = { ...this.draft, version: (this.saved.version || 1) + 1, updatedAt: serverTimestamp(), updatedBy: session.teacherId };
    try {
      // Quiz settings first, then the new version (which hides the old summaries), then publish.
      const changes = [...this.quizDraft.entries()].filter(([id, v]) => (teacher.quizzes.get(id)?.portalVisibility || "") !== v);
      for (let i = 0; i < changes.length; i += 400) {
        const batch = writeBatch(db);
        changes.slice(i, i + 400).forEach(([id, v]) => batch.update(doc(db, "quizzes", id), { portalVisibility: v, ...updateStamp() }));
        await batch.commit();
        changes.slice(i, i + 400).forEach(([id, v]) => { const q = teacher.quizzes.get(id); if (q) q.portalVisibility = v; });
      }
      await setDoc(doc(db, ...PORTAL_DOC), next);
      this.saved = normalizePortal({ ...next, updatedAt: null });
      this.dirty = false;
      logActivity("portal_settings", `Changed the Student Result Portal settings (portal ${next.enabled ? "on" : "off"}${changes.length ? `, ${changes.length} quiz visibility changes` : ""})`);
      appNotice("Saved. Publishing results with the new settings…", "info");
      const n = next.enabled ? await publishAll((m) => appNotice(m, "info"), this.saved) : 0;
      appNotice(next.enabled ? `Saved. ${pluralize(n, "student's results", "students' results")} published with the new settings.` : "Saved. The portal is off: students cannot open their results.", "success");
      await this.show();
    } finally {
      btn.disabled = false;
    }
  }

  async publish(btn) {
    if (this.dirty) { appNotice("Save or discard your changes first.", "warning"); return; }
    if (!this.saved.enabled) { appNotice("The portal is off. Switch it on and save first.", "info"); return; }
    btn.disabled = true;
    try {
      const n = await publishAll((m) => appNotice(m, "info"), this.saved);
      appNotice(`Published the latest results of ${pluralize(n, "student")}.`, "success");
    } finally { btn.disabled = false; }
  }

  async issueMany(list) {
    if (!list.length) return;
    let n = 0;
    for (const s of list) {
      this.keys.set(s.id, await issueCode(s, this.keys.get(s.id)));
      n++;
      if (list.length > 5 && n % 5 === 0) appNotice(`Creating codes… ${n} of ${list.length}`, "info");
    }
    logActivity("portal_codes", `Created student portal access codes for ${n} students`);
    this.renderCodes();
    if (this.saved.enabled) {
      const { publishClasses } = await import("./portalPublish.js");
      const pairs = [...new Set(list.map((s) => `${s.grade}|${s.section}`))].map((k) => { const [grade, section] = k.split("|"); return { grade, section }; });
      await publishClasses(pairs, this.saved);
    }
    appNotice(`Created ${pluralize(n, "access code")}. Print the slips and hand them out privately.${this.saved.enabled ? "" : " The portal is still off."}`, "success");
  }

  printSlips() {
    const list = this.classStudents().filter((s) => this.keys.has(s.id));
    const site = location.href.replace(/dashboard\.html.*$/, "my-results.html");
    printHtml(`<div class="slips">${list.map((s) => `<div class="slip">
      <div class="slip-title">Check My Results</div>
      <div><b>${escapeHtml(s.name)}</b></div>
      <div>Grade ${escapeHtml(s.grade)} · Section ${escapeHtml(s.section)} · Roll ${escapeHtml(s.rollNo)}</div>
      <div class="slip-code">${escapeHtml(formatCode(this.keys.get(s.id).code))}</div>
      <div class="slip-foot">Open ${escapeHtml(site)} (or the student homepage) and enter these details. Keep this code private.</div>
    </div>`).join("")}</div>`, `Access codes · Grade ${this.cls.grade}${this.cls.section ? ` ${this.cls.section}` : ""}`);
  }
}

export { formatDateTime };
