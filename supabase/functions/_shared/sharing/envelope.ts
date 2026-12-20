import { z } from 'zod'

export const uuid = z.string().uuid()
const b64 = z.string().min(40).regex(/^[A-Za-z0-9+/]+={0,2}$/)
export const ProfileSchema = z.object({ publicKey: b64.max(1024), backup: b64.max(12000) }).strict()
export const BoxSchema = z.object({ salt: b64.length(44), body: b64.max(20000000) }).strict()
export const CipherRecordSchema = z.object({
  id: uuid, version: z.number().int().positive(), body: b64.max(8000000),
  files: z.array(uuid).max(1000)
}).strict()
export const DocumentSchema = z.object({
  owner: BoxSchema, label: BoxSchema,
  shares: z.array(z.object({ email: z.string().email().max(200), box: BoxSchema, label: BoxSchema }).strict()).max(100),
  records: z.array(CipherRecordSchema).max(10000),
  entries: z.number().int().min(0).max(10000)
}).strict().refine(d => new Set(d.records.map(r => r.id)).size === d.records.length && new Set(d.shares.map(s => s.email)).size === d.shares.length)
export type Profile = z.infer<typeof ProfileSchema>
export type Box = z.infer<typeof BoxSchema>
export type CipherRecord = z.infer<typeof CipherRecordSchema>
export type Document = z.infer<typeof DocumentSchema>
export type Mode = 'web' | 'hosted' | 'file'
export const isSealed = (payload: string) => payload.startsWith('e2ee:')
export const isFile = (payload: string) => !payload || payload === 'e2ee:file'
