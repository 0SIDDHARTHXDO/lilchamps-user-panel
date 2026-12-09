import type { Site } from './model'

export function photoSources(src:string, site?:Site) {
  const widths=site?.schoolPhotoWidths?.[src]
  if (!widths?.length || !/^\/school-photos\/[\w-]+\/display\.webp$/.test(src)) return undefined
  return widths.map(w=>`${src.replace(/display\.webp$/,w+'.webp')} ${w}w`).join(', ')
}
