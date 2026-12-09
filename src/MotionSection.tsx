import {useEffect,useRef,type ReactNode} from 'react'

const presets=new Set(['fade','slide','zoom','reveal','parallax'])
export function MotionSection({preset='slide',children}:{preset?:string;children:ReactNode}) {
  const ref=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const el=ref.current
    if(!el||!presets.has(preset)||typeof IntersectionObserver==='undefined'||!el.animate)return
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
    if(reduced.matches)return
    const running:Animation[]=[]
    const stop=()=>{for(const animation of running)animation.cancel()}
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(e=>e.isIntersecting))return
      observer.disconnect()
      if(reduced.matches||document.hidden)return
      // Animate small child groups once. Large sections and their accessible text are never hidden.
      const targets=Array.from(el.querySelectorAll<HTMLElement>('[data-motion-part]')).slice(0,4)
      for(const [i,node] of (targets.length?targets:[el]).entries()){
        const transform=preset==='fade'?'none':preset==='zoom'?'scale(.986)':preset==='parallax'?'translateY(-8px)':'translateY(9px)'
        running.push(node.animate([{opacity:.83,transform},{opacity:1,transform:'none'}],{duration:320,delay:i*45,easing:'cubic-bezier(.2,.72,.2,1)'}))
      }
    },{threshold:0.08})
    const preference=()=>{if(reduced.matches){observer.disconnect();stop()}}
    observer.observe(el);reduced.addEventListener('change',preference)
    return ()=>{observer.disconnect();stop();reduced.removeEventListener('change',preference)}
  },[preset])
  return <div ref={ref}>{children}</div>
}
