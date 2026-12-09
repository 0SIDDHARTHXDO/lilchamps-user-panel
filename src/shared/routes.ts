import type { Site } from './model'

export const routes: Record<string,string> = {'/':'Home','/about':'About the school','/principal':'Principal’s message','/academics':'Early learning','/facilities':'Visiting school','/faculty':'Meet the team','/notices':'Noticeboard','/events':'Events & celebrations','/gallery/photos':'Photo gallery','/gallery/videos':'Video gallery','/achievements':'Achievements','/admissions':'Admissions','/contact':'Contact','/privacy':'Privacy notice'}
export const isEnabled = (site: Site,path:string) => ['/','/contact','/privacy','/admissions'].includes(path) || site.settings.enabledPages.some(p => (p.startsWith('/') ? p : '/'+p) === path)
const groups = {'/notices':'notice','/events':'event','/gallery/photos':'album'} as const
export function routeInfo(site: Site,path:string) {
  const page=site.items.find(i=>i.kind==='page' && ('/'+i.slug.replace(/^\//,''))===path)
  if (routes[path] && isEnabled(site,path)) return {ok:true,title:path==='/'?site.settings.name:page?.title || routes[path],description:page?.summary || site.settings.heroText}
  for (const [base,kind] of Object.entries(groups)) {
    const found=site.items.find(i=>i.kind===kind && `${base}/${i.slug}`===path)
    if (found && isEnabled(site,base)) return {ok:true,title:found.title,description:found.summary}
  }
  return {ok:false,title:'Page not found',description:'This page is not available.'}
}
export const publicHref=(href?:string)=>href && /^\/(?!\/)[\w/-]*(?:#[\w-]+)?$/.test(href) && !/^\/(?:admin|api)(?:[\/#]|$)/i.test(href) ? href : undefined
