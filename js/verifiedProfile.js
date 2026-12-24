import {studentAccess} from "./firebase.js";
const el = id => document.getElementById(id);

export function restorePersonalInput(id) {
  el(id).required=true;
  el(id).closest(".field").hidden=false;
}

// This only suppresses a redundant prompt. The result callable independently
// verifies the active UID, student record, policy and key on every lookup.
export async function applyVerifiedProfile(profile,prefix,id) {
  const {grade,section,roll}=profile;
  if (!grade || !section || !roll) return;
  const fields=["Grade","Section","Roll"].map(key=>el(prefix+key));
  const same=()=>fields.every((field,i)=>field.value===[grade,section,roll][i]);
  const status=await studentAccess({action:"identity",grade,section,roll}).catch(()=>null);
  if(status?.state!=="verified" || !same())return;
  el(id).required=false;
  el(id).closest(".field").hidden=true;
  for(const field of fields)field.addEventListener("input",()=>restorePersonalInput(id),{once:true});
}
