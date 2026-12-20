import { app, dialog, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Device } from '../../shared/e2ee/identity'
import type { SharingAccount } from '../../shared/sharing'

const pathFor = (account: SharingAccount) => join(app.getPath('userData'), 'vault-device-' + account.id + '.bin')
const supported = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
async function saveRecovery(account: SharingAccount, code: string) {
  const result = await dialog.showSaveDialog({ title:'Save the recovery key for ' + account.email, defaultPath:'Everkeep recovery key.txt',filters:[{name:'Recovery key',extensions:['txt']}] })
  if (result.canceled || !result.filePath) throw new Error('Recovery key setup cancelled.')
  writeFileSync(result.filePath,code + '\n',{ mode:0o600 })
}
export const desktopDevice: Device = {
  async load(account) {
    if (supported() && existsSync(pathFor(account))) {
      try { return safeStorage.decryptString(readFileSync(pathFor(account))) } catch { return undefined }
    }
    return undefined
  },
  async save(account,code) {
    if (supported()) writeFileSync(pathFor(account),safeStorage.encryptString(code),{ mode:0o600 })
  },
  async setup(account,code) {
    const result = await dialog.showMessageBox({
      type:'info',message:'Save your Everkeep recovery key',detail:'You need this key to unlock encrypted vaults on another device. Keep it separate from your vault and your email. Everkeep cannot reset it. ' + (supported() ? 'Your operating system will protect a copy on this device.' : 'You will need the recovery file each time you sign in.'),
      buttons:['Save recovery key','Cancel'],cancelId:1
    })
    if (result.response !== 0) throw new Error('Recovery key setup cancelled.')
    await saveRecovery(account,code)
    return supported()
  },
  async recover(account) {
    const result = await dialog.showOpenDialog({ title:'Choose the Everkeep recovery key for ' + account.email,properties:['openFile'],filters:[{name:'Everkeep recovery key',extensions:['txt']}] })
    if (result.canceled || !result.filePaths[0]) throw new Error('Recovery cancelled. Use your trusted device to save another copy of the recovery key.')
    return { code:readFileSync(result.filePaths[0],'utf8').trim(),remember:supported() }
  },
  show:saveRecovery,
  async confirm(email,verification) {
    const result = await dialog.showMessageBox({ type:'question',message:'Verify ' + email,detail:'Compare this safety code with them by phone or in person. Approve only if all groups match.\n\n' + verification, buttons:['Cancel','Codes match, approve access'],cancelId:0,defaultId:0 })
    if (result.response !== 1) throw new Error('Access was not approved.')
  }
}
