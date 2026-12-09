import { Fragment, useState, type ReactNode } from 'react'
import { ArrowUpRight, BookOpen, Clock3, Footprints, HeartHandshake, House, Mail, MapPin, MapPinned, MessageCircle, Phone, ShieldCheck, Signpost, Sprout, type LucideIcon } from 'lucide-react'
import reviewedAbout from '../../config/patratu.about.json'
import { patratuCoordinates, schoolListing } from '../shared/schoolListing'
import type { Site } from '../shared/model'
import { active, Documents, Empty, Intro, LinkArrow, niceDate, NotFound, pageItem, Paragraphs, Related, SectionTitle } from './editorial'
import { Collection, StoryDetail } from './collections'
import { AlbumDetail } from './media'
import { PublicForm } from './PublicForm'
import './interior.css'
export {PublicForm}

type Props={path:string;site:Site}
type NarrativeInfo={label:string;title:string;summary:string;section:string;empty:string;icon:LucideIcon;links:[string,string][]}
const narrative:Record<string,NarrativeInfo>={
  '/about':{label:'Hello, families',title:'About our school',summary:'Get to know Lil Champs Kids School in Patratu and find a starting point for your family’s questions.',section:'A little introduction',empty:'More about our school',icon:House,links:[['/academics','Early learning'],['/facilities','Plan a school visit'],['/contact','Find us in Patratu']]},
  '/principal':{label:'Our school',title:'A note from the principal',summary:'A space for the principal to speak directly to families.',section:'For our families',empty:'There isn’t a note from the principal just yet.',icon:MessageCircle,links:[['/about','About our school'],['/faculty','Meet the team']]},
  '/academics':{label:'Growing together',title:'Early learning',summary:'Wondering what a preschool day might look like for your child? Start here with learning information for families.',section:'Learning at Lil Champs',empty:'Learning details haven’t been shared yet.',icon:Sprout,links:[['/admissions','Admission enquiries'],['/faculty','Meet the team'],['/contact','Speak with us']]},
  '/facilities':{label:'Come say hello',title:'Visiting the school',summary:'Planning your first visit with your little one? Find school information here and get in touch before setting out.',section:'Before your visit',empty:'Planning your first visit?',icon:Footprints,links:[['/contact','Address & directions'],['/gallery/photos','School photo albums'],['/about','About our school']]},
}
const blocksOf=(body='')=>body.replace(/\r\n?/g,'\n').trim().split(/\n\s*\n/).filter(Boolean)
function narrativePart(p:string) {
  const [line,...rest]=p.split('\n')
  return rest.length&&line.length<=110?{heading:line,body:rest.join('\n')}:{heading:'',body:p}
}
// The review covers the five adjacent activities, not the school's introduction,
// later CMS replacements, or the whole site. The credit itself is removable CMS text.
const reviewed=blocksOf(reviewedAbout.body), activities=reviewed.slice(1,-1), credit=reviewed[reviewed.length-1]
const [sourceNote,sourceLabel,sourceUrl]=credit.split('\n')
function AboutBody({blocks}:{blocks:string[]}) {
  return <div className="ip-prose">{blocks.map((p,i)=>{
    if(p===credit) return activities.every((b,j)=>blocks[i-activities.length+j]===b)
      ? <p key={i} className="ip-fine">{sourceNote} <a href={sourceUrl} rel="external noreferrer">{sourceLabel}</a></p> : null
    const {heading,body}=narrativePart(p)
    return <Fragment key={i}>{heading&&<h3>{heading}</h3>}<p>{body}</p></Fragment>
  })}</div>
}
function Narrative({site,path}:Props) {
  const meta=narrative[path],page=pageItem(site,path),grouped=path==='/academics'||path==='/facilities'
  const blocks=blocksOf(page?.body),parts=blocks.map(narrativePart)
  return <><Intro site={site} icon={meta.icon} label={meta.label} title={page?.title||meta.title} summary={page?.summary||meta.summary} image={page?.image} breadcrumb={meta.title}/>
    <div className="ip-body ip-wrap ip-reading-grid"><section className="ip-reading"><SectionTitle title={meta.section}/>
      {parts.length?(grouped?<div className="ip-chapters">{parts.map((b,i)=><section key={i} id={'chapter-'+(i+1)}><span className="ip-number" aria-hidden="true">{i+1}</span><div>{b.heading&&<h3>{b.heading}</h3>}<Paragraphs text={b.body}/></div></section>)}</div>:path==='/about'?<AboutBody blocks={blocks}/>:<Paragraphs text={page?.body}/>):path==='/academics'&&site.settings.classes.length?<ClassList classes={site.settings.classes}/>:<Empty title={meta.empty} icon={meta.icon}><p>{path==='/about'?'You can find our address and phone number on the contact page.':path==='/facilities'?'Call before you travel to agree on a time and ask about any access needs.':'If you have a question about your child starting school, you’re welcome to get in touch.'}</p><LinkArrow href="/contact">Contact the school</LinkArrow></Empty>}
      <Documents item={page}/></section><div className="ip-side">{grouped&&parts.some(b=>b.heading)&&<nav className="ip-related" aria-label="On this page"><span className="ip-kicker">On this page</span>{parts.map((b,i)=>b.heading&&<a href={'#chapter-'+(i+1)} key={i}>{b.heading}</a>)}</nav>}<Related site={site} links={meta.links}/></div></div></>
}
function ClassList({classes}:{classes:string[]}) {return <ul className="ip-classes">{classes.map(c=><li key={c}><Sprout size={16} aria-hidden="true"/>{c}</li>)}</ul>}
function Office({site}:{site:Site}) {
  const {phone,email,address,hours}=site.settings,pin=schoolListing(site.settings),[open,setOpen]=useState(false)
  return <section className="ip-office" aria-label="Contact and location">
    {phone&&<section className="ip-office-card ip-call"><span className="ip-contact-icon"><Phone size={21} aria-hidden="true"/></span><h2>Call the school</h2><p>Have a question about starting preschool or coming for a visit?</p><a className="ip-phone-link" href={'tel:'+phone.replace(/[^\d+]/g,'')}>{phone}</a></section>}
    {address&&<section className="ip-office-card ip-location" id="school-location"><span className="ip-contact-icon"><MapPin size={22} aria-hidden="true"/></span><h2>Find our school</h2><address>{site.settings.name}<br/>{address}</address>{pin&&<><a className="ip-button" href={pin} rel="external noreferrer"><Signpost size={17} aria-hidden="true"/>Directions on Google Maps<ArrowUpRight size={15} aria-hidden="true"/></a>
      <div className="ip-map-option"><button className="ip-text-button" type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><MapPinned size={16} aria-hidden="true"/>{open?'Close the map':'Show map on this page'}</button>{open?<iframe src={`https://www.google.com/maps?q=${patratuCoordinates}&z=17&output=embed`} title="Map showing Lil Champs Kids School in Patratu" className="ip-map" referrerPolicy="no-referrer"/>:<p className="ip-fine">The map connects to Google only when you open it.</p>}</div></>}</section>}
    {(email||hours)&&<section className="ip-office-card ip-office-extra"><h2>Office details</h2>{email&&<div><Mail aria-hidden="true" size={18}/><a href={'mailto:'+email}>{email}</a></div>}{hours&&<div><Clock3 aria-hidden="true" size={18}/><p><strong>Office hours</strong>{hours}</p></div>}</section>}
    {!phone&&!email&&!address&&!hours&&<Empty title="Getting in touch" icon={MessageCircle}><p>School contact details haven’t been shared here yet.</p></Empty>}
  </section>
}
function FormPage({path,site}:Props) {
  const admission=path==='/admissions',page=pageItem(site,path),{admissionState,classes}=site.settings,status=admissionState==='open'?'Enquiries open':admissionState==='closed'?'Enquiries closed':'Enquiries coming soon'
  return <><Intro site={site} icon={admission?HeartHandshake:MapPin} label={admission?'For new families':'Say hello'} title={page?.title||(admission?'Starting at Lil Champs':'Contact & directions')} breadcrumb={admission?'Admissions':'Contact'} summary={page?.summary||(admission?'Choosing a first school brings plenty of questions. Tell us what you’d like to know about starting preschool.':'Call us, find your way to the school in Patratu, or leave a question for the school office.')} image={page?.image}>{admission&&<span className="ip-state">{status}</span>}</Intro>
    <div className="ip-wrap ip-body ip-form-layout"><div className="ip-side">{admission?<><div className="ip-admission-guide"><span className="ip-contact-icon"><BookOpen size={22} aria-hidden="true"/></span><SectionTitle title="Before you enquire"/>{page?.body?<Paragraphs text={page.body}/>:<p>Think about what matters to your family. You might ask how to arrange a visit, which class to enquire about, or what to bring on a first visit.</p>}{classes.length>0&&<><h3>Enquiry options</h3><ClassList classes={classes}/></>}</div><Related site={site} label="Useful for families" links={[["/contact","Contact & directions"],["/privacy","Your privacy"]]}/></>:<><Office site={site}/>{page?.body!==page?.summary&&<Paragraphs text={page?.body}/>}</>}<Documents item={page}/></div><PublicForm site={site} kind={admission?'admissions':'contact'}/></div></>
}
function Privacy({site}:{site:Site}){const p=pageItem(site,'/privacy');return <><Intro site={site} icon={ShieldCheck} label="For families" title={p?.title||'Your privacy'} summary={p?.summary||'How information shared through the school website is handled.'} breadcrumb="Privacy"/><div className="ip-wrap ip-body ip-reading-grid"><section className="ip-reading"><SectionTitle title="Privacy notice"/>{site.settings.privacyVersion&&<p className="ip-version">Version: {site.settings.privacyVersion}{niceDate(p?.date)&&<> · <time dateTime={p?.date}>{niceDate(p?.date)}</time></>}</p>}{p?.body?<Paragraphs text={p.body}/>:<Empty title="No privacy notice is published yet." icon={ShieldCheck}><p>Please check here before sharing personal details online.</p></Empty>}<Documents item={p}/></section><Related site={site} label="Privacy questions" links={[["/contact","Contact the school"]]}/></div></>}
const collectionRoutes:Record<string,'notice'|'event'|'faculty'|'achievement'|'album'|'video'>={'/notices':'notice','/events':'event','/faculty':'faculty','/achievements':'achievement','/gallery/photos':'album','/gallery/videos':'video'}
export default function PublicPage({path,site}:Props) {
  const clean=path.split(/[?#]/)[0].replace(/\/+$/,'')||'/'
  let content:ReactNode
  if(Object.hasOwn(narrative,clean)&&active(site,clean))content=<Narrative site={site} path={clean}/>
  else if(clean==='/admissions'||clean==='/contact')content=<FormPage site={site} path={clean}/>
  else if(clean==='/privacy')content=<Privacy site={site}/>
  else if(Object.hasOwn(collectionRoutes,clean)&&active(site,clean))content=<Collection key={clean} site={site} path={clean} kind={collectionRoutes[clean]}/>
  else {
    const match=/^(\/notices|\/events|\/gallery\/photos)\/([^/]+)$/.exec(clean)
    let slug=match?.[2]||'';try{slug=decodeURIComponent(slug)}catch{slug=''}
    const item=match&&active(site,match[1])&&site.items.find(i=>i.kind===collectionRoutes[match[1]]&&i.slug===slug)
    content=item&&match?(item.kind==='album'?<AlbumDetail site={site} item={item}/>:<StoryDetail site={site} item={item} path={match[1]}/>):<NotFound site={site}/>
  }
  return <div className="interior" data-page={clean.split('/')[1]||'home'} key={clean}>{content}</div>
}
