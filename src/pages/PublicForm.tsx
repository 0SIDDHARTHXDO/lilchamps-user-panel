import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, CircleCheck, ShieldCheck } from 'lucide-react'
import type { Site } from '../shared/model'
import { publicAttestationHeaders } from '../shared/attestation'
import './form.css'

type FormKind='admissions'|'contact'
type Errors=Record<string,string>
export function PublicForm({kind,site}:{kind:FormKind;site:Site}) {
  const admission=kind==='admissions', settings=site.settings, uid=useId()
  const [pending,setPending]=useState(false), [receipt,setReceipt]=useState(''), [errors,setErrors]=useState<Errors>({}), [error,setError]=useState('')
  const feedback=useRef<HTMLDivElement>(null), sending=useRef(false), attempt=useRef<{body:string;key:string}|null>(null)
  useEffect(()=>{if(receipt||error||Object.keys(errors).length)feedback.current?.focus()},[receipt,error,errors])
  if(admission && (settings.admissionState!=='open'||!settings.classes.length)) return <div className="public-form pf-unavailable"><h3>{settings.admissionState==='coming-soon'?'Enquiries are coming soon':settings.admissionState==='closed'?'Admission enquiries are closed':'No topics are currently listed for admission enquiries'}</h3><a href="/contact">Contact the school office</a></div>
  if(!settings.privacyVersion) return <div className="public-form pf-unavailable"><h3>This form is not available yet.</h3><p>A current privacy notice is required before a message can be sent.</p></div>
  const title=admission?'Admission enquiry':'Send a message', nameField=admission?'guardianName':'name'
  const id=(key:string)=>`${uid}-${key}`
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(sending.current)return
    const data=new FormData(e.currentTarget),get=(k:string)=>String(data.get(k)||'').normalize('NFC').trim()
    const issues:Errors={}, n=get(nameField), raw=get('phone'), prefix=get('prefix'), email=get('email'), message=get('message'), subject=get('subject'), classCode=get('classCode')
    let phone=raw.replace(/[\s().-]/g,'')
    if(admission){
      const mobile=raw.replace(/(\d)[\p{Zs}-]+(?=\d)/gu,'$1')
      if(/^(?:\+91|0091|0)?[6-9]\d{9}$/.test(mobile))phone='+91'+mobile.slice(-10)
      else issues.phone='Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.'
    } else if(raw){
      if(prefix!=='international'&&!phone.startsWith('+'))phone=prefix+phone.replace(/^0/,'')
      if(!/^\+[1-9]\d{6,14}$/.test(phone))issues.phone='Enter a valid phone number, including its country code.'
    }
    if(!n||n.length>100)issues[nameField]='Enter a name of up to 100 characters.'
    if(!admission&&!raw&&!email)issues.email='Enter at least one contact method: an email address or a phone number.'
    if(email && (email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)))issues.email='Enter a valid email address.'
    if(admission&&!settings.classes.includes(classCode))issues.classCode='Choose one of the listed enquiry topics.'
    if(!admission&&(!subject||subject.length>120))issues.subject='Enter a subject of up to 120 characters.'
    if((!admission&&!message)||message.length>(admission?1500:2000))issues.message=admission?'Keep your message within 1,500 characters.':'Enter a message of up to 2,000 characters.'
    if(!data.has('consent'))issues.consent='Read the privacy notice and tick the consent box before sending.'
    setErrors(issues);setError('');if(Object.keys(issues).length)return
    const body=JSON.stringify({[nameField]:n,...(phone?{phone}:{}),...(email?{email}:{}),...(admission?{classCode}:{subject}),...(message?{message}:{}),consent:true,consentVersion:settings.privacyVersion})
    sending.current=true;setPending(true)
    try {
      if(attempt.current?.body!==body)attempt.current={body,key:Array.from(crypto.getRandomValues(new Uint8Array(20)),v=>v.toString(16).padStart(2,'0')).join('')}
      const attestation=await publicAttestationHeaders()
      const res=await fetch(`/api/v1/forms/${kind}`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','Idempotency-Key':attempt.current.key,...attestation},body})
      const payload=await res.json().catch(()=>null)
      if(!res.ok){
        const fields:Errors={};for(const [field,reason] of Object.entries(payload?.fieldErrors||{})){const key=admission&&field==='name'?'guardianName':field;if([nameField,'email','phone','classCode','message','subject','consent'].includes(key)&&typeof reason==='string')fields[key]=reason}
        setErrors(fields)
        setError(res.status===429?'Too many attempts. Please wait before trying again.':res.status===409?'The form has changed or is no longer open. Check the current details before sending again.':(res.status===422||res.status===400)?'The form could not be accepted. Check the details below.':'We could not confirm delivery. Keep your details here and try again.');return
      }
      if(typeof payload?.reference!=='string'||!payload.reference.trim())throw new Error('Missing receipt')
      setReceipt(payload.reference);attempt.current=null
    } catch {setError('We could not confirm delivery. Check your connection and retry with the same details.')} finally{sending.current=false;setPending(false)}
  }
  const props=(key:string)=>({id:id(key),name:key,'aria-invalid':!!errors[key], 'aria-describedby':[errors[key]?id(key+'-error'):'',key==='message'?id('message-help'):'',key==='phone'?id('phone-help'):''].filter(Boolean).join(' ')||undefined})
  const field=(key:string,label:string,node:ReactNode,optional=false)=><div className="pf-field"><label htmlFor={id(key)}>{label}{optional&&<span> (optional)</span>}</label>{node}{errors[key]&&<small id={id(key+'-error')} className="pf-field-error">{errors[key]}</small>}</div>
  if(receipt)return <div className="public-form pf-receipt" ref={feedback} tabIndex={-1} role="status">
    <CircleCheck size={32} aria-hidden="true"/><h2>{admission?'Enquiry received':'Message received'}</h2>
    {settings.preview&&<p>Saved to this school workspace.</p>}
    <p>Keep this reference and quote it when you contact the school.</p><strong className="pf-reference">{receipt}</strong>
    {admission&&<p>The school office can use your mobile number to follow up. This enquiry does not reserve or confirm a place.</p>}
    <button type="button" onClick={()=>setReceipt('')}>Send another {admission?'enquiry':'message'}</button>
  </div>
  return <form className="public-form" action={`/api/v1/forms/${kind}`} method="post" onSubmit={submit} noValidate aria-labelledby={id('title')}>
    <div className="pf-heading"><span className="pf-label"><span/>{admission?'For families':'Correspondence'}</span><h2 id={id('title')}>{title}</h2><p>{admission?'Please give your own contact details as a parent or guardian. You do not need to give any details about your child.':'Leave your question and a phone number or email address so the office can respond.'}</p></div>
    {settings.preview&&<p className="pf-preview"><ShieldCheck size={18} aria-hidden="true"/>This form saves your {admission?'enquiry':'message'} in this school workspace, without sending an email.</p>}
    <noscript><p>Enable JavaScript to send this form or use the published office contact details.</p></noscript>
    {(error||Object.keys(errors).length>0)&&<div className="pf-errors" ref={feedback} tabIndex={-1} role="alert"><strong>{error||'Please check the following fields.'}</strong>{Object.keys(errors).length>0&&<ul>{Object.entries(errors).map(([k,m])=><li key={k}><a href={'#'+id(k)}>{m}</a></li>)}</ul>}</div>}
    <fieldset disabled={pending}>
      {field(nameField,admission?'Parent or guardian name':'Your name',<input {...props(nameField)} autoComplete="name" maxLength={100} required/>)}
      {admission&&field('classCode','Enquiry topic or class',<select {...props('classCode')} required defaultValue={settings.classes.length===1?settings.classes[0]:''}><option value="" disabled>Select an enquiry topic</option>{settings.classes.map(c=><option key={c} value={c}>{c}</option>)}</select>)}
      {admission?field('phone','Parent or guardian’s Indian mobile number',<>
        <div className="pf-mobile"><span aria-hidden="true">+91</span><input {...props('phone')} type="tel" inputMode="tel" autoComplete="tel-national" maxLength={32} required/></div>
        <small id={id('phone-help')}>India (+91). Enter 10 digits starting with 6, 7, 8 or 9.</small>
      </>):field('phone','Phone number',<><div className="pf-phone"><select aria-label="Phone country code" name="prefix" defaultValue="international"><option value="international">International (+)</option><option value="+91">India (+91)</option><option value="+1">US / Canada (+1)</option><option value="+44">UK (+44)</option><option value="+61">Australia (+61)</option><option value="+971">UAE (+971)</option></select><input {...props('phone')} type="tel" inputMode="tel" autoComplete="tel" maxLength={32}/></div><small id={id('phone-help')}>Choose a country code or enter the full number starting with +.</small></>,true)}
      {field('email','Email address',<input {...props('email')} type="email" autoComplete="email" maxLength={254}/>,true)}
      {!admission&&field('subject','Subject',<input {...props('subject')} maxLength={120} required/>)}
      {field('message','Message',<><textarea {...props('message')} rows={5} maxLength={admission?1500:2000} required={!admission}/><small id={id('message-help')}>Up to {admission?'1,500':'2,000'} characters. Do not include sensitive details about a child or family.</small></>,admission)}
      <div className="pf-consent"><input key={settings.privacyVersion} {...props('consent')} type="checkbox" required/><label htmlFor={id('consent')}>I have read the <a href="/privacy" target="_blank" rel="noopener noreferrer">privacy notice<span className="pf-sr"> (opens in a new tab)</span></a> and agree to the use of these details to respond to my {admission?'enquiry':'message'}.</label></div>{errors.consent&&<small className="pf-field-error" id={id('consent-error')}>{errors.consent}</small>}
      <button type="submit" className="pf-submit" disabled={pending}>{pending?'Sending…':admission?'Send enquiry':'Send message'}<ArrowRight size={18} aria-hidden="true"/></button>
    </fieldset><span className="pf-sr" role="status">{pending?'Sending your form.':''}</span>
  </form>
}
