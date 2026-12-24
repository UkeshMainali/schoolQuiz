// Measure the natural endpoints once. A reversal starts at the current painted height.
const moving=new WeakMap();
export function reveal(element,open,apply) {
  const start=element.getBoundingClientRect().height;
  const previous=moving.get(element);
  previous?.animation.cancel();
  moving.delete(element);
  apply(open);
  if(!element.animate || matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  const end=element.getBoundingClientRect().height;
  if(Math.abs(start-end)<1)return;
  if(!open)apply(true);
  const animation=element.animate(
    [{height:start+"px",overflow:"clip"},{height:end+"px",overflow:"clip"}],
    {duration:185,easing:"cubic-bezier(.2,.7,.25,1)"});
  moving.set(element,{animation,open});
  animation.onfinish=()=>{
    if(moving.get(element)?.animation!==animation)return;
    moving.delete(element);
    apply(open);
  };
}
document.addEventListener("click",event=>{
  const summary=event.target.closest("summary");
  const details=summary?.parentElement;
  if(event.defaultPrevented || !details?.matches("details:not(.menu)") ||
     event.target.closest("button,a,input,select,textarea"))return;
  event.preventDefault();
  const open=!(moving.get(details)?.open??details.open);
  reveal(details,open,value=>{details.open=value;});
});
