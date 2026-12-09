import { renderToString } from 'react-dom/server'
import SiteApp from './SiteApp'
import { routeInfo,routes,isEnabled } from './shared/routes'
import type { Site } from './shared/model'

export function render(site:Site,path:string){return {...routeInfo(site,path),html:renderToString(<SiteApp initial={site} path={path}/>)}}
export function sitemap(site:Site){const links=Object.keys(routes).filter(p=>isEnabled(site,p));for(const i of site.items){const base={album:'/gallery/photos',event:'/events',notice:'/notices'}[i.kind as 'album'|'event'|'notice'];if(base&&isEnabled(site,base))links.push(`${base}/${i.slug}`)}return [...new Set(links)]}
