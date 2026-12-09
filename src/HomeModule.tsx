import { ArrowRight } from 'lucide-react'
import type { Item,Site } from './shared/model'
import { PublicForm } from './pages/PublicForm'
import { isEnabled } from './shared/routes'

const feeds:Record<string,{kind:Item['kind'];path:string}>={notices:{kind:'notice',path:'/notices'},events:{kind:'event',path:'/events'},albums:{kind:'album',path:'/gallery/photos'},videos:{kind:'video',path:'/gallery/videos'},achievements:{kind:'achievement',path:'/achievements'},faculty:{kind:'faculty',path:'/faculty'},testimonials:{kind:'testimonial',path:'/'}}
export const hasModule = (name:string)=>Object.hasOwn(feeds,name)||['enquiry-form','contact-info','principal-message'].includes(name)
export function HomeModule({block,site}:{block:Item;site:Site}) {
  const category=block.category,feed=feeds[category],settings=site.settings
  const head=<div className="section-heading"><div><div className="kicker"><span/> {category.replaceAll('-',' ')}</div><h2>{block.title}</h2></div>{block.summary&&<p>{block.summary}</p>}</div>
  if(category==='enquiry-form')return <section className="frame home-module">{head}<PublicForm site={site} kind="admissions"/></section>
  if(category==='contact-info')return <section className="frame home-module">{head}<address>{[settings.address,settings.hours,settings.phone,settings.email].filter(Boolean).map(t=><p key={t}>{t}</p>)}</address><a href="/contact" className="text-link">Contact the school <ArrowRight size={15}/></a></section>
  if(category==='principal-message'){const p=site.items.find(i=>i.kind==='page'&&i.slug==='principal');return p&&isEnabled(site,'/principal')?<section className="frame home-module">{head}<p>{p.summary}</p><a href="/principal" className="text-link">Read the message <ArrowRight size={15}/></a></section>:null}
  if(!feed||!isEnabled(site,feed.path))return null
  const entries=site.items.filter(i=>i.kind===feed.kind).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,3);if(!entries.length)return null
  return <section className="frame home-module">{head}<div className="story-grid">{entries.map(i=>{const contents=<>{i.image&&<div className="story-image"><img src={i.image} alt="" width="640" height="420" loading="lazy"/></div>}<span className="story-kicker">{i.category||feed.kind}</span><h3>{i.title}</h3><p>{i.summary||i.body}</p></>;return feed.kind==='testimonial'?<blockquote className="story" key={i.id}>{contents}</blockquote>:<a className="story" key={i.id} href={['album','notice','event'].includes(feed.kind)?`${feed.path}/${i.slug}`:feed.path}>{contents}</a>})}</div></section>
}
