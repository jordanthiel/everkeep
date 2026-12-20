import { fromBase64, toBase64 } from '../accessFile'
import { ProfileSchema, type Profile, type Box } from '../../../supabase/functions/_shared/sharing/envelope'
import type { SharingAccount } from '../sharing'

const utf8 = new TextEncoder()
const context = (fields: string[]) => utf8.encode(JSON.stringify(['everkeep-e2ee-v1', ...fields]))
const curve = { name: 'ECDH', namedCurve: 'P-256' }
export const randomKey = () => toBase64(crypto.getRandomValues(new Uint8Array(32)))
export function aes(bytes: string) {
  const raw = fromBase64(bytes)
  if (raw.length !== 32) throw new Error('Invalid encryption key.')
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt'])
}
export async function seal(key: CryptoKey, data: Uint8Array, fields: string[]) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context(fields) }, key, new Uint8Array(data))
  const output = new Uint8Array(12 + bytes.byteLength)
  output.set(iv); output.set(new Uint8Array(bytes), 12)
  return output
}
export async function open(key: CryptoKey, data: Uint8Array, fields: string[]) {
  if (data.length < 28) throw new Error('Incomplete encrypted content.')
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(data.slice(0,12)), additionalData: context(fields) }, key, new Uint8Array(data.slice(12))))
}
export async function pack(key: CryptoKey, data: unknown, fields: string[]) {
  return toBase64(await seal(key, utf8.encode(JSON.stringify(data)), fields))
}
export async function unpack<T>(key: CryptoKey, encrypted: string, fields: string[]): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await open(key, fromBase64(encrypted), fields)))
}
export const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
export const recoveryFormat = (value: string) => value.replace(/[\s-]/g, '').toLowerCase()
export function printCode(value: string) { return recoveryFormat(value).match(/.{1,8}/g)?.join('-') ?? '' }
async function recoveryKey(value: string) {
  const code = recoveryFormat(value)
  if (!/^[a-f0-9]{64}$/.test(code)) throw new Error('Enter all eight groups from your Everkeep recovery key.')
  return aes(toBase64(Uint8Array.from(code.match(/../g)!, pair => parseInt(pair,16))))
}

export interface Identity { account: SharingAccount; publicKey: string; privateKey: CryptoKey; personal: CryptoKey }
export interface Contact extends SharingAccount { publicKey: string }
export interface Device {
  load(account: SharingAccount): Promise<string | undefined>
  save(account: SharingAccount, code: string): Promise<void>
  setup(account: SharingAccount, code: string): Promise<boolean>
  recover(account: SharingAccount): Promise<{code: string; remember: boolean}>
  show(account: SharingAccount, code: string): Promise<void>
  confirm(email: string, verification: string): Promise<void>
}

export async function createProfile(account: SharingAccount) {
  const pair = await crypto.subtle.generateKey(curve, true, ['deriveBits'])
  const publicKey = toBase64(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)))
  const privateKey = toBase64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)))
  const code = hex(crypto.getRandomValues(new Uint8Array(32)).buffer)
  const backup = await pack(await recoveryKey(code), { privateKey, personal: randomKey() }, ['identity',account.id, publicKey])
  return { code, profile: { publicKey, backup } }
}

export async function restoreIdentity(account: SharingAccount, profile: Profile, code: string): Promise<Identity> {
  const { publicKey, backup } = ProfileSchema.parse(profile)
  const secret = await unpack<{privateKey:string; personal:string}>(await recoveryKey(code), backup, ['identity',account.id, publicKey])
  const privateKey = await crypto.subtle.importKey('pkcs8', fromBase64(secret.privateKey), curve, false, ['deriveBits'])
  return { account, publicKey, privateKey, personal: await crypto.subtle.importKey('raw',fromBase64(secret.personal),'HKDF',false,['deriveKey']) }
}

export async function verificationCode(id: string, owner: Contact, recipient: Contact) {
  const input = context(['verify',id,owner.id,owner.publicKey,recipient.id,recipient.publicKey])
  return hex(await crypto.subtle.digest('SHA-256', input)).slice(0,32).match(/..../g)!.join(' ')
}

// The long-lived identities authenticate each other after the safety code is checked.
// Every envelope uses a fresh HKDF salt and is bound to both parties and the vault.
async function wrappingKey(me: Identity, other: string | undefined, salt: string, fields: string[]) {
  let base = me.personal
  if (other !== undefined) {
    const publicKey = await crypto.subtle.importKey('spki', fromBase64(other), curve, false, [])
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, me.privateKey, 256)
    base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  }
  return crypto.subtle.deriveKey({ name: 'HKDF', salt: fromBase64(salt), info: context(fields), hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt','decrypt'])
}
export async function wrap(me: Identity, vault: string, recipient: Contact | null, value: unknown, purpose = 'keys'): Promise<Box> {
  const salt = randomKey()
  const fields = [purpose,vault,me.account.id,recipient?.id ?? 'owner',salt]
  const key = await wrappingKey(me, recipient?.publicKey, salt, fields)
  return { salt, body: await pack(key, value, fields) }
}
export async function unwrap<T>(me: Identity, vault: string, owner: Contact, box: Box, purpose = 'keys'): Promise<T> {
  const self = me.account.id === owner.id
  const fields = [purpose,vault,owner.id,self ? 'owner' : me.account.id,box.salt]
  const key = await wrappingKey(me,self ? undefined : owner.publicKey,box.salt,fields)
  return unpack<T>(key,box.body,fields)
}

export class Keyring {
  private active?: { id: string; opening: Promise<{identity: Identity; code: string}> }
  constructor(private device: Device, private api: <T>(path: string, method?: string, input?: unknown) => Promise<T>, private account: () => SharingAccount | undefined) {}
  lock() { this.active = undefined }
  async available() {
    const account = this.account()
    return !!account && (this.active?.id === account.id || !!(await this.device.load(account).catch(() => undefined)))
  }
  async unlock() {
    const account = this.account()
    if (!account) throw new Error('Sign in to open encrypted vaults.')
    if (this.active?.id !== account.id) this.active = { id: account.id, opening: this.start(account) }
    const active = this.active
    try {
      const current = await active.opening
      if (active !== this.active || this.account()?.id !== account.id) throw new Error('Sign in again.')
      return current.identity
    } catch (error) {
      if (this.active === active) this.lock()
      throw error
    }
  }
  async show() {
    const me = await this.unlock()
    const current = await this.active!.opening
    await this.device.show(me.account, printCode(current.code))
  }
  private async start(account: SharingAccount) {
    const path = '/e2ee/profile'
    let profile = await this.api<Profile | null>(path)
    const cached = await this.device.load(account).catch(() => undefined)
    if (this.account()?.id !== account.id) throw new Error('Sign in again.')
    let code: string, remember: boolean
    if (!profile) {
      if (cached) throw new Error('The existing encryption profile is missing. Your trusted device was left unchanged.')
      const created = await createProfile(account)
      code = created.code
      profile = created.profile
      remember = await this.device.setup(account, printCode(code))
      if (this.account()?.id !== account.id) throw new Error('Sign in again.')
      await this.api(path,'POST',profile)
    } else {
      // A stale device copy must never block recovery with the original key.
      if (cached) {
        try { return { identity: await restoreIdentity(account, profile, cached), code: cached } }
        catch { /* Keep the device copy until the replacement is verified. */ }
      }
      if (this.account()?.id !== account.id) throw new Error('Sign in again.')
      const input = await this.device.recover(account)
      code = recoveryFormat(input.code)
      remember = input.remember
    }
    let identity: Identity
    try { identity = await restoreIdentity(account,profile,code) } catch { throw new Error('This recovery key does not match the account. Check the key and try again.') }
    if (this.account()?.id !== account.id) throw new Error('Sign in again.')
    if (remember) await this.device.save(account,code)
    return { identity, code }
  }
}
