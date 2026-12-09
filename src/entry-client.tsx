import {hydrateRoot} from 'react-dom/client'
import SiteApp from './SiteApp'
import type { Site } from './shared/model'
import { schoolFirebase } from './shared/firebase'

schoolFirebase('school-public')

const payload=JSON.parse(document.getElementById('school-data')!.textContent!) as {site:Site;path:string}
hydrateRoot(document.getElementById('root')!,<SiteApp initial={payload.site} path={payload.path}/>)
