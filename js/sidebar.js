import {reveal} from './disclosure.js';
const app=document.querySelector("#appView");
const toggle=app.querySelector("#navToggle"), nav=app.querySelector(".side-nav");
const small=matchMedia("(max-width:960px)");
let compact=false;
try {compact=localStorage.getItem("ees.compact")==="1";}catch{}
for (const el of nav.querySelectorAll(".tab")) {
  el.title=el.textContent.trim();
  el.setAttribute("aria-label",el.title);
}
function show(expanded) {
  app.classList.toggle("compact",!small.matches&&!expanded);
  if(small.matches && toggle.hasAttribute('aria-expanded'))reveal(nav,expanded,value=>{nav.hidden=!value;});
  else nav.hidden=small.matches&&!expanded;
  toggle.setAttribute("aria-expanded",String(expanded));
  toggle.title=expanded?"Collapse navigation":"Expand navigation";
  toggle.setAttribute("aria-label",toggle.title);
}
function reset(){show(!small.matches&&!compact);}
toggle.onclick=()=>{
  const expanded=toggle.getAttribute("aria-expanded")!=="true";
  if(!small.matches){
    compact=!expanded;
    try{localStorage.setItem("ees.compact",compact?"1":"0");}catch{}
  }
  show(expanded);
};
nav.addEventListener("click",e=>{if(small.matches&&e.target.closest(".tab"))show(false);});
app.addEventListener("keydown",e=>{if(small.matches&&e.key==="Escape"&&!nav.hidden){show(false);toggle.focus();}});
small.addEventListener("change",reset);
reset();
