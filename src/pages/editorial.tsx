import { useState, type ImgHTMLAttributes, type ReactNode } from 'react'
import { ArrowRight, ChevronRight, Compass, FileText, Flower2, type LucideIcon } from 'lucide-react'
import { photoSources } from '../shared/images'
import { isEnabled } from '../shared/routes'
import type { Item, Site } from '../shared/model'

// The public projection contains released media. Only display derivatives from its two public namespaces.
export function localPath(value?:string) {
  return value && /^(?:\/school-photos\/[a-z0-9]+(?:[-_][a-z0-9]+)*\/display\.webp|\/m\/[\w-]+\/(?:display|thumb|jpeg|w(?:320|640|960|1440|1920)\.(?:webp|jpg)))$/.test(value) ? value : ''
}
export function SchoolPhoto({src,site,thumbnail=false,alt='',fallback=null,...props}:Omit<ImgHTMLAttributes<HTMLImageElement>,'srcSet'|'onError'> & {site:Site;thumbnail?:boolean;fallback?:ReactNode}) {
  const url=localPath(src),[failed,setFailed]=useState('')
  const source=thumbnail?url.replace(/^(\/m\/[\w-]+)\/display$/, '$1/thumb'):url
  return !url||url===failed ? <>{fallback}</> : <img {...props} src={source} srcSet={photoSources(url,site)} alt={alt} onError={()=>setFailed(url)}/>
}
export function pageItem(site:Site, path:string) {
  const slug=path.replace(/^\//,'')
  return site.items.find(i=>i.kind==='page' && (i.slug===slug || i.slug===path || i.href===path))
}
export const active=isEnabled
export function ordered(items:Item[]) { return [...items].sort((a,b)=>(a.position??Infinity)-(b.position??Infinity) || a.title.localeCompare(b.title,'en') || a.id.localeCompare(b.id,'en')) }
export function itemLink(base:string,i:Item) { return `${base}/${encodeURIComponent(i.slug)}` }
export function niceDate(value?:string,short=false) {
  if (!value) return ''
  const dateOnly=/^\d{4}-\d{2}-\d{2}$/.test(value)
  const d=new Date(dateOnly?`${value}T00:00:00Z`:value)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-IN',{day:'numeric',month:short?'short':'long',year:'numeric',timeZone:dateOnly?'UTC':'Asia/Kolkata',...(!dateOnly && !short ? {hour:'2-digit',minute:'2-digit',timeZoneName:'short'} as const : {})}).format(d)
}
export function Paragraphs({text}:{text?:string}) {
  return text?.trim()?<div className="ip-prose">{text.trim().split(/\n\s*\n/).map((p,i)=><p key={i}>{p}</p>)}</div>:null
}
export function LinkArrow({href,children,primary=false}:{href:string;children:ReactNode;primary?:boolean}) {
  return <a className={primary?'ip-button':'ip-arrow'} href={href}>{children}<ArrowRight size={17} aria-hidden="true"/></a>
}
function Trail({current,parent}:{current:string;parent?:{title:string;href:string}}) {
  return <nav className="ip-trail" aria-label="Breadcrumb"><a href="/">Home</a><ChevronRight size={14} aria-hidden="true"/>{parent&&<><a href={parent.href}>{parent.title}</a><ChevronRight size={14} aria-hidden="true"/></>}<span aria-current="page">{current}</span></nav>
}
// A little stack of cut-paper shapes, rather than a stand-in photograph.
function Blocks(){return <svg className="ip-blocks" viewBox="0 0 284 176" fill="none" aria-hidden="true" focusable="false">
  <g transform="rotate(-5 145 129)"><rect x="33" y="115" width="102" height="36" rx="11" fill="#A7CBD7"/><path d="M46 109a39 39 0 1 1 78 0Z" fill="#E87B46"/>
  <path d="M133 151v-33a51 51 0 0 1 102 0v33h-32v-33a19 19 0 0 0-38 0v33Z" fill="#086B60"/>
  <path d="M147 151v-33a37 37 0 0 1 74 0v33" stroke="#FFF9ED" strokeWidth="3" strokeDasharray="3 7" strokeLinecap="round"/>
  <circle cx="183" cy="35" r="27" fill="#F6C65B"/><path d="M170 37q12 12 25-2" stroke="#23324D" strokeWidth="2.8" strokeLinecap="round"/></g>
  <path d="m37 63-9-3m17-9-4-8m13 6 2-8" stroke="#086B60" strokeWidth="3.5" strokeLinecap="round"/><path d="m248 69 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="#A18EBE"/>
</svg>}
export function Intro({site,label,title,summary,image,breadcrumb,parent,children,icon:Icon=Flower2}:{site:Site;label:string;title:string;summary?:string;image?:string;breadcrumb?:string;parent?:{title:string;href:string};children?:ReactNode;icon?:LucideIcon}) {
  const src=localPath(image)
  return <header className={'ip-intro'+(src?' ip-intro-illustrated':'')}><div className="ip-wrap"><Trail current={breadcrumb||title} parent={parent}/>
    <div className="ip-intro-grid"><div className="ip-intro-copy"><div className="ip-kicker ip-badge"><Icon size={16} aria-hidden="true"/>{label}</div><h1>{title}</h1>{summary&&<p>{summary}</p>}{children}</div>
    {src?<figure className="ip-intro-image"><SchoolPhoto site={site} src={src} alt="" sizes="(max-width: 680px) 92vw, 34vw" width={640} height={380} fallback={<Blocks/>}/></figure>:<Blocks/>}</div></div></header>
}
export function SectionTitle({label,title,children}:{label?:string;title:string;children?:ReactNode}) {return <div className="ip-section-heading"><div>{label&&<div className="ip-kicker">{label}</div>}<h2>{title}</h2></div>{children}</div>}
export function Empty({title,children,icon:Icon=Flower2}:{title:string;children?:ReactNode;icon?:LucideIcon}) {return <div className="ip-empty"><span className="ip-empty-icon"><Icon size={26} aria-hidden="true"/></span><div><h3>{title}</h3>{children}</div></div>}
export function Documents({item}:{item?:Item}) {
  const docs=[...new Set(item?.attachments?.map(localPath).filter(Boolean)||[])]
  return docs.length?<section className="ip-docs"><h3>Attachments</h3><ul>{docs.map((href,i)=><li key={href}><FileText size={18} aria-hidden="true"/><a href={href}>{item?.title} — attachment {i+1}</a></li>)}</ul></section>:null
}
export function Related({site,links,label='Also at Lil Champs'}:{site:Site;links:[string,string][];label?:string}) {
  const valid=links.filter(([href])=>active(site,href));if(!valid.length)return null
  return <nav className="ip-related" aria-label={label}><span className="ip-kicker">{label}</span>{valid.map(([href,title])=><LinkArrow key={href} href={href}>{title}</LinkArrow>)}</nav>
}
export function NotFound({site}:{site:Site}) {
  return <><Intro site={site} icon={Compass} label="Page not found · 404" title="Let’s find your way back" breadcrumb="Page not found" summary="This link doesn’t lead to a page on the school website. You can start again from home or get in touch with the school."/><div className="ip-wrap ip-body"><div className="ip-links"><LinkArrow href="/" primary>Back to home</LinkArrow>{active(site,'/notices')&&<LinkArrow href="/notices">School notices</LinkArrow>}<LinkArrow href="/contact">Contact the school</LinkArrow></div></div></>
}
