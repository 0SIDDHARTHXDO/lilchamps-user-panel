export type Role = 'super' | 'content' | 'media' | 'admission'
export type Kind = 'page' | 'notice' | 'event' | 'album' | 'video' | 'achievement' | 'faculty' | 'testimonial' | 'section'
export type Item = {
  id: string; kind: Kind; slug: string; title: string; summary: string; body: string;
  category: string; image: string; date: string; endDate?: string; priority?: 'normal' | 'important' | 'urgent'; pinned?: boolean;
  surfaces?: string[]; attachments?: string[]; images?: {src:string; alt:string; caption?:string}[]; videoId?: string;
  position?: number; href?: string; motion?: string; expiresAt?:string; publishAt?:string;
}
export type Settings = {
  name: string; shortName: string; strapline: string; email: string; phone: string; address: string; hours: string;
  admissionState: 'open' | 'closed' | 'coming-soon'; classes: string[]; privacyVersion: string; preview: boolean;
  heroTitle: string; heroAccent: string; heroText: string; heroImage: string; heroEyebrow: string;
  enabledPages: string[]; primaryColor: string; logo?: string; footerText?: string;
}
export type Site = {settings: Settings; items: Item[]; schoolPhotoWidths?:Record<string,number[]>}
export type Staff = {uid: string; name: string; role: Role}
export type Session = {staff: Staff; csrf: string}
export type Draft = Item & {rev: number; state: string; liveRev?:number; updatedAt?:string}
export type InboxSummary = {id:string; kind:'admissions'|'contact'; reference:string; receivedAt:string; status:string; read:boolean; rev:number}
export type InboxRecord = InboxSummary & {name:string; email?:string; phone?:string; classCode?:string; subject?:string; message?:string; consent?:boolean; consentVersion?:string; consentAt?:string; notes:{text:string;at:string;author:string}[]}
