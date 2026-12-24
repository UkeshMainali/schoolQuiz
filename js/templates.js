import {db, doc, getDoc, setDoc, serverTimestamp} from "./firebase.js";
import {PERMS, PRESETS, cleanPerms} from "./permissions.js";
import {session,isAdmin} from "./roles.js";
import {escapeHtml as esc,confirmDialog} from "./utilities.js";
import {logActivity} from "./auth.js";

// A preset is copied into the draft share. Existing grants never point at a preset.
export async function templates(people) {
  const school=doc(db,"permissionTemplates","school");
  const shared=(await getDoc(school)).data() || {};
  const admin=isAdmin(), allowed=admin || shared.managers?.includes(session.teacherId);
  const target=admin ? school : doc(db,"permissionTemplates","user-"+session.teacherId);
  const own=admin ? shared : allowed ? (await getDoc(target)).data() || {} : {};
  const base=shared.items || PRESETS;
  const items=admin ? structuredClone(base) : {...own.items};
  const choices=()=>admin ? items : {...base,...items};
  function attach(box,refresh) {
    if (!allowed) { box.remove(); return; }
    box.innerHTML=`<summary>Manage permission presets</summary>
      <p>Changes apply to future selections only. Save access separately to apply a preset to a teacher.</p>
      <div class="preset-fields"><label class="field">Preset to edit<select data-list></select></label>
      <label class="field">Preset name<input maxlength="60" data-name></label></div>
      <div class="perm-grid">${PERMS.map(p=>`<label><input type="checkbox" value="${p.key}" data-perm> ${esc(p.label)}</label>`).join("")}</div>
      ${admin ? `<details><summary>Teachers who can maintain personal presets</summary>${people.map(t=>`<label class="check"><input type="checkbox" data-manager value="${esc(t.teacherId)}" ${shared.managers?.includes(t.teacherId)?"checked":""}> ${esc(t.name)}</label>`).join("")}</details>` : ""}
      <div class="actions-row"><button type="button" class="btn btn-small btn-primary" data-op="save">Save preset</button>
      <button type="button" class="btn btn-small" data-op="copy">Duplicate</button>
      <button type="button" class="btn btn-small" data-op="delete">Delete</button>
      ${admin?'<button type="button" class="btn btn-small" data-op="delegates">Save managers</button>':""}</div>
      <p role="status"></p>`;
    const list=box.querySelector("[data-list]"),name=box.querySelector("[data-name]"),status=box.querySelector("[role=status]");
    const checks=[...box.querySelectorAll("[data-perm]")];
    const fill=()=>{
      const p=items[list.value];
      name.value=p?.label || "";
      checks.forEach(c=>{c.checked=c.value==="view" || !!p?.perms?.[c.value];c.disabled=c.value==="view";});
    };
    const paint=(id="")=>{
      list.innerHTML='<option value="">New preset</option>'+Object.entries(items).map(([k,p])=>`<option value="${esc(k)}">${esc(p.label)}</option>`).join("");
      list.value=id;fill();
    };
    paint();list.onchange=fill;
    box.onclick=async e=>{
      const op=e.target.dataset.op;
      if(!op)return;
      let id=list.value;
      if(op==="copy"){list.value="";name.value=(name.value+" copy").slice(0,60);return;}
      const next={...items};
      if(op==="delete"){
        if(!id || !await confirmDialog({title:"Delete preset?",text:"Existing shares will keep their permissions.",okText:"Delete",danger:true}))return;
        delete next[id];id="";
      } else if(op==="save"){
        if(!name.value.trim()){status.textContent="Enter a preset name.";return;}
        id ||= "preset-"+crypto.randomUUID();
        next[id]={label:name.value.trim(),perms:cleanPerms(Object.fromEntries(checks.map(c=>[c.value,c.checked])))};
      }
      const data={items:next,updatedAt:serverTimestamp(),updatedBy:session.teacherId};
      if(admin)data.managers=[...box.querySelectorAll("[data-manager]:checked")].map(el=>el.value);
      try{
        await setDoc(target,data);
        for(const k of Object.keys(items))delete items[k];
        Object.assign(items,next);paint(id);refresh();
        logActivity("permission_templates","Updated permission presets or managers",target.id);
        status.textContent="Saved. Existing permissions are unchanged.";
      }catch{status.textContent="Could not save. Check your access and connection.";}
    };
  }
  return {choices,attach};
}
