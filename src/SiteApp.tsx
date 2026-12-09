import { useEffect,useState } from 'react'
import type { Site } from './shared/model'
import { routeInfo } from './shared/routes'
import { Header,Footer } from './Shell'
import { Home } from './Home'
import PublicPage from './pages/PublicPage'
import './site.css'
import './typography.css'

export default function SiteApp({initial,path}:{initial:Site;path:string}) {
  const [site,setSite]=useState(initial)
  useEffect(()=>{const c=new AbortController();const refresh=()=>{if(document.visibilityState==='visible')fetch('/api/v1/public/site',{cache:'no-store',signal:c.signal}).then(r=>r.ok?r.json():null).then(v=>{if(v?.settings&&Array.isArray(v.items))setSite(v)}).catch(()=>{})};const id=setInterval(refresh,60000);document.addEventListener('visibilitychange',refresh);return()=>{clearInterval(id);c.abort();document.removeEventListener('visibilitychange',refresh)}},[])
  return <><Header site={site} path={path}/><main id="main" tabIndex={-1}>{path==='/'?<Home site={site}/>:<PublicPage site={site} path={routeInfo(site,path).ok?path:'/not-found'}/>}</main><Footer site={site}/></>
}
