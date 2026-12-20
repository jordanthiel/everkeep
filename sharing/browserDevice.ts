import { pack, unpack, type Device } from '../src/shared/e2ee/identity'
import type { SharingAccount } from '../src/shared/sharing'

type Cached = { key: CryptoKey; wrapped: string }
async function localStore<T>(fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('everkeep-trusted-device',1)
    request.onupgradeneeded = () => request.result.createObjectStore('identities')
    request.onerror = () => reject(new Error('Device storage unavailable.'))
    request.onsuccess = () => {
      const db = request.result
      const transaction = db.transaction('identities','readwrite')
      const op = fn(transaction.objectStore('identities'))
      transaction.oncomplete = () => { db.close(); resolve(op.result) }
      transaction.onabort = () => { db.close(); reject(new Error('Could not save your device. Keep your recovery key.')) }
    }
  })
}
function download(code: string) {
  const url = URL.createObjectURL(new Blob([code + '\n'],{type:'text/plain'}))
  const link = document.createElement('a')
  link.href = url; link.download = 'Everkeep recovery key.txt'; link.click()
  setTimeout(() => URL.revokeObjectURL(url),1000)
}
function promptKey(action: 'setup' | 'recover' | 'show' | 'verify', email: string, value = '') {
  return new Promise<{code:string;remember:boolean}>((resolve,reject) => {
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-labelledby','ek-key-title')
    dialog.className = 'ek-key-dialog'
    const verify = action === 'verify', recover = action === 'recover', setup = action === 'setup'
    const title = verify ? 'Verify their safety code' : recover ? 'Unlock on this device' : setup ? 'Save your recovery key' : 'Your recovery key'
    const help = verify ? 'Call this person or meet in person. Compare all eight groups with the code on their screen before sharing any records.'
      : recover ? 'Enter the key you saved when you set up encryption. You can also find it under Recovery key on a trusted device.'
      : 'This key unlocks your encrypted vaults on another device. Keep a copy somewhere safe, separate from your email. Everkeep cannot reset it for you.'
    // Static markup only. All account data and secrets are inserted as text.
    dialog.innerHTML = `<form autocomplete="off">
      <small>EVERKEEP &nbsp; / &nbsp; END-TO-END ENCRYPTION</small>
      <h2 id="ek-key-title">${title}</h2><strong></strong>
      <p>${help}</p>
      ${recover ? '<label>Recovery key<input required aria-label="Recovery key" type="password" autocomplete="off" spellcheck="false" placeholder="8 groups of 8 characters"></label><label>Or open your recovery file<input type="file" accept=".txt,text/plain"></label>' : '<code></code>'}
      ${!recover && !verify ? '<button type="button" data-download>Save recovery file</button> <button type="button" data-print>Print</button>' : ''}
      ${setup || verify ? '<label><input type="checkbox" required data-confirm> ' + (verify ? 'We compared the codes and they match' : 'I saved my recovery key somewhere safe') + '</label>' : ''}
      ${setup || recover ? '<label><input type="checkbox" data-remember> Trust this device for future sign-ins</label><p class="hint">Only choose this on a private device. Anyone with this browser profile and access to your email could unlock your vaults.</p>' : ''}
      <footer>${action === 'show' ? '' : '<button type="button" data-cancel>Cancel</button>'}<button type="submit">${verify ? 'Approve access' : setup ? 'Enable encryption' : recover ? 'Unlock' : 'Done'}</button></footer>
    </form>`
    dialog.querySelector('strong')!.textContent = email
    const code = dialog.querySelector('code')
    if (code) code.textContent = value
    const input = dialog.querySelector<HTMLInputElement>('input[type=password]')
    const file = dialog.querySelector<HTMLInputElement>('input[type=file]')
    if (file && input) file.onchange = async () => {
      const selected = file.files?.[0]
      if (selected && selected.size < 512) input.value = (await selected.text()).trim()
    }
    dialog.querySelector('[data-download]')?.addEventListener('click',() => download(value))
    dialog.querySelector('[data-print]')?.addEventListener('click',() => {
      const frame = document.createElement('iframe')
      frame.hidden = true
      document.body.appendChild(frame)
      const page = frame.contentDocument!
      page.title = 'Everkeep recovery key'
      page.body.textContent = 'Everkeep recovery key for ' + email + '\n\n' + value + '\n\nStore this sheet somewhere safe. Never share this key.'
      page.body.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;font:18px/1.7 monospace;padding:32px'
      frame.contentWindow!.print()
      setTimeout(() => frame.remove(),60000)
    })
    const close = () => { dialog.close(); dialog.remove(); window.removeEventListener('everkeep-session-ended',cancel) }
    const cancel = () => { close(); reject(new Error('Encryption setup cancelled. No keys were shared.')) }
    window.addEventListener('everkeep-session-ended',cancel)
    dialog.oncancel = event => { event.preventDefault(); cancel() }
    dialog.querySelector('[data-cancel]')?.addEventListener('click',cancel)
    dialog.querySelector('form')!.onsubmit = event => {
      event.preventDefault()
      const remember = !!dialog.querySelector<HTMLInputElement>('[data-remember]')?.checked
      const result = { code:input?.value ?? value,remember }
      close(); resolve(result)
    }
    document.body.appendChild(dialog)
    dialog.showModal()
  })
}
const deviceId = (account: SharingAccount) => account.id
export const browserDevice: Device = {
  async load(account) {
    const cached = await localStore<Cached | undefined>(s => s.get(deviceId(account))).catch(() => undefined)
    if (cached) return unpack<string>(cached.key,cached.wrapped,['device',account.id])
    return undefined
  },
  async save(account, code) {
    const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const wrapped = await pack(key,code,['device',account.id])
    await localStore(s => s.put({key,wrapped},deviceId(account)))
  },
  setup: async (account,code) => (await promptKey('setup',account.email,code)).remember,
  recover: account => promptKey('recover',account.email),
  show: async (account,code) => { await promptKey('show',account.email,code) },
  confirm: async (email,code) => { await promptKey('verify',email,code) }
}
export async function forgetBrowser(account: SharingAccount) {
  await localStore(s => s.delete(deviceId(account)))
}
