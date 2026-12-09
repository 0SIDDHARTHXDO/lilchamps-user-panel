import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Camera, Expand, Images, Play, Video as VideoIcon, X } from 'lucide-react'
import type { Item, Site } from '../shared/model'
import { active, Documents, Empty, Intro, LinkArrow, localPath, niceDate, Paragraphs, SchoolPhoto, SectionTitle } from './editorial'

type Picture=NonNullable<Item['images']>[number]
export function albumPictures(item:Item) {return (item.images||[]).filter(im=>!!localPath(im.src))}
export function GalleryNav({site,selected}:{site:Site;selected:'album'|'video'}) {return <nav aria-label="Gallery sections" className="ip-gallery-nav">{active(site,'/gallery/photos')&&<a href="/gallery/photos" aria-current={selected==='album'?'page':undefined}><Images size={17} aria-hidden="true"/>Photo albums</a>}{active(site,'/gallery/videos')&&<a href="/gallery/videos" aria-current={selected==='video'?'page':undefined}><VideoIcon size={17} aria-hidden="true"/>Videos</a>}</nav>}
function pictureAlt(p:Picture) {return p.alt || p.caption || 'School album photo'}
function Lightbox({site,pictures,index,setIndex,close,title}:{site:Site;pictures:Picture[];index:number;setIndex:(n:number)=>void;close:()=>void;title:string}) {
  const dialog=useRef<HTMLDialogElement>(null), closeButton=useRef<HTMLButtonElement>(null), trigger=useRef<HTMLElement|null>(null), x=useRef<number|null>(null),id=useId()
  useEffect(()=>{
    const el=dialog.current;if(!el)return
    trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    el.showModal();closeButton.current?.focus();const old=document.body.style.overflow;document.body.style.overflow='hidden'
    return ()=>{el.close();document.body.style.overflow=old;trigger.current?.focus({preventScroll:true})}
  },[])
  const p=pictures[index];if(!p)return null
  const step=(n:number)=>setIndex((index+n+pictures.length)%pictures.length)
  return <dialog className="ip-lightbox" ref={dialog} aria-labelledby={id} onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===e.currentTarget)close()}} onKeyDown={e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();step(e.key==='ArrowRight'?1:-1)}}}>
    <div className="ip-lightbox-panel"><div className="ip-lightbox-top"><span id={id}>{title}</span><button type="button" ref={closeButton} aria-label="Close photo viewer" onClick={close}><X size={22}/></button></div>
    <figure onTouchStart={e=>{x.current=e.touches[0]?.clientX??null}} onTouchEnd={e=>{const start=x.current;x.current=null;if(start!==null&&e.changedTouches.length){const delta=e.changedTouches[0].clientX-start;if(Math.abs(delta)>60)step(delta<0?1:-1)}}}><SchoolPhoto site={site} src={p.src} alt={pictureAlt(p)} sizes="(max-width: 960px) 95vw, 930px" fallback={<p className="ip-photo-unavailable">This photo couldn’t be loaded.</p>}/><figcaption aria-live="polite"><span>{p.caption||p.alt||'School photo'}</span><span>{index+1} / {pictures.length}</span></figcaption></figure>
    {pictures.length>1&&<div className="ip-lightbox-controls"><button type="button" onClick={()=>step(-1)}><ArrowLeft size={17}/>Previous photo</button><button type="button" onClick={()=>step(1)}>Next photo<ArrowRight size={17}/></button></div>}</div>
  </dialog>
}
export function AlbumDetail({site,item}:{site:Site;item:Item}) {
  const images=albumPictures(item), [shown,setShown]=useState(24), [index,setIndex]=useState<number|null>(null),date=niceDate(item.date)
  return <><Intro site={site} icon={Images} label={item.category||'School photo album'} title={item.title} summary={item.summary} parent={{title:'Photo albums',href:'/gallery/photos'}}><p className="ip-meta">{date&&<><time dateTime={item.date}>{date}</time> · </>}{images.length} {images.length===1?'photo':'photos'}</p></Intro>
    <div className="ip-wrap ip-body"><GalleryNav site={site} selected="album"/>{item.body!==item.summary&&<Paragraphs text={item.body}/>}<SectionTitle title="Inside the album"/>
    {images.length?<div className="ip-photos">{images.slice(0,shown).map((p,i)=><button type="button" className="ip-photo" key={p.src+'-'+i} onClick={()=>setIndex(i)} aria-label={`Open photo ${i+1}: ${p.caption||p.alt||item.title}`}><span className="ip-photo-image"><SchoolPhoto site={site} src={p.src} thumbnail sizes="(max-width:560px) 94vw, (max-width:900px) 46vw, 32vw" alt={pictureAlt(p)} loading={i>2?'lazy':undefined} width={640} height={450} fallback={<small>This photo couldn’t be loaded.</small>}/><span><Expand size={16} aria-hidden="true"/></span></span><span className="ip-photo-caption"><span>{String(i+1).padStart(2,'0')}</span>{p.caption||p.alt||'School photo'}</span></button>)}</div>:<Empty icon={Camera} title="No photos are published in this album."><p>You can go back to the photo albums to see what else the school has shared.</p></Empty>}
    {images.length>shown&&<button className="ip-outline" type="button" onClick={()=>setShown(s=>s+24)}>Show more photos</button>}<Documents item={item}/><div className="ip-back"><LinkArrow href="/gallery/photos">All photo albums</LinkArrow></div></div>
    {index!==null&&index<images.length&&<Lightbox site={site} pictures={images} index={index} setIndex={setIndex} close={()=>setIndex(null)} title={item.title}/>}</>
}
export function Video({site,item}:{site:Site;item:Item}) {
  const [load,setLoad]=useState(false),videoId=/^[\w-]{11}$/.test(item.videoId||'')?item.videoId:''
  return <article className="ip-video"><div className="ip-player">{load&&videoId?<iframe title={item.title} src={`https://www.youtube-nocookie.com/embed/${videoId}`} referrerPolicy="strict-origin-when-cross-origin" allow="fullscreen; picture-in-picture" allowFullScreen/>:<><SchoolPhoto site={site} src={item.image} alt="" loading="lazy" sizes="(max-width:720px) 92vw, 45vw"/>{videoId?<button type="button" onClick={()=>setLoad(true)}><Play size={17}/>Load YouTube video</button>:<VideoIcon size={40} aria-hidden="true"/>}</>}</div><div className="ip-video-copy"><div className="ip-kicker">{item.category||'School video'}{niceDate(item.date,true)&&` · ${niceDate(item.date,true)}`}</div><h3>{item.title}</h3>{item.summary&&<p>{item.summary}</p>}{videoId?<p className="ip-fine">{load?<><button type="button" className="ip-text-button" onClick={()=>setLoad(false)}>Close player</button> · <a href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noopener noreferrer">Open on YouTube</a></>:'YouTube receives connection information only when you open the player.'}</p>:<p className="ip-fine">This video isn’t available to play.</p>}{item.body&&item.body!==item.summary&&<details><summary>Video notes & transcript</summary><Paragraphs text={item.body}/></details>}<Documents item={item}/></div></article>
}
