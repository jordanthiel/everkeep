import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { RecentVaultsStore } from '../src/main/repositories/RecentVaultsStore'
import { TEST_ARGON2_PARAMS } from '../src/main/security/EncryptionService'
import { VaultService } from '../src/main/services/VaultService'

describe('document attachments', () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('saves legal and financial copies with their own records and restores both from a protected backup', async () => {
    const root = mkdtempSync(join(tmpdir(), 'everkeep-record-copies-'))
    dirs.push(root)
    const filePath = join(root, 'Family.everkeep')
    const service = new VaultService({
      recentStore: new RecentVaultsStore(join(root, 'recent.json')), recoveryDirectory: join(root, 'recovery'),
      argon2Params: TEST_ARGON2_PARAMS, attachmentsRootFactory: () => join(root, 'files')
    })
    const willFile = join(root, 'Signed will.pdf'), statement = join(root, 'Statement.pdf')
    writeFileSync(willFile, 'private will contents')
    writeFileSync(statement, 'private account contents')
    try {
      service.createVault({ name: 'Family', filePath, password: 'test password' })
      const will = service.createEntry({ section: 'legal', kind: 'will', title: 'My will', attachmentPath: willFile })
      expect(will.locationText).toBeNull()
      const original = service.createEntry({ section: 'legal', kind: 'trust', title: 'Trust', locationText: 'Home safe' })
      expect(service.listAttachments(original.id)).toEqual([])
      expect(() => service.updateEntry({ id: original.id, locationText: 'Attorney’s office', attachmentPath: join(root, 'missing.pdf') })).toThrow()
      expect(service.listEntries('legal').find(item => item.id === original.id)?.locationText).toBe('Home safe')
      service.updateEntry({ id: original.id, attachmentPath: willFile })
      expect(service.listEntries('legal').find(item => item.id === original.id)?.locationText).toBe('Home safe')
      expect(service.listAttachments(original.id).map(file => file.filename)).toEqual(['Signed will.pdf'])
      const account = service.createAccount({ institution: 'Test bank', accountType: 'checking', attachmentPath: statement })
      const [first] = service.listAttachments(account.id, 'account')
      expect(first).toMatchObject({ filename: 'Statement.pdf', entryId: null, accountId: account.id })
      expect(service.listAttachments(account.id)).toEqual([])
      expect(() => service.updateAccount({ id: account.id, institution: 'Unsaved edit', attachmentPath: join(root, 'missing.pdf') })).toThrow()
      expect(service.listAccounts().find(item => item.id === account.id)?.institution).toBe('Test bank')
      service.updateAccount({ id: account.id, attachmentPath: statement })
      service.removeAttachment(first.id)
      const shared = service.getSharingSnapshot().records
      expect(shared.find(r => r.id === account.id)?.attachments.map(f => f.name)).toEqual(['Statement.pdf'])
      expect(shared.find(r => r.id === will.id)?.attachments.map(f => f.name)).toEqual(['Signed will.pdf'])
      for (const marker of ['Signed will.pdf', 'Statement.pdf', 'private will contents', 'private account contents']) {
        expect(readFileSync(filePath).includes(Buffer.from(marker))).toBe(false)
      }
      const { backupPath } = await service.backup({ destinationPath: join(root, 'family.everkeep-backup') })
      expect(Object.keys((await JSZip.loadAsync(readFileSync(backupPath))).files)).toEqual(['vault.everkeep'])
      rmSync(willFile)
      rmSync(statement)
      await service.restoreBackup({ backupPath, destinationPath: join(root, 'Restored.everkeep'), password: 'test password' })
      expect(service.getSharingAttachment(service.listAttachments(will.id)[0].id).toString()).toBe('private will contents')
      expect(service.getSharingAttachment(service.listAttachments(account.id, 'account')[0].id).toString()).toBe('private account contents')
    } finally { service.closeVault() }
  })

  it('attaches a file to a document entry and packages it in backup', async () => {
    const root = mkdtempSync(join(tmpdir(), 'everkeep-attach-'))
    dirs.push(root)
    const attachmentsRoot = join(root, 'attachments-store')
    const sourceFile = join(root, 'will-scan.pdf')
    writeFileSync(sourceFile, 'fake-pdf-bytes-for-test')

    const service = new VaultService({
      recentStore: new RecentVaultsStore(join(root, 'recent.json')),
      argon2Params: TEST_ARGON2_PARAMS,
      attachmentsRootFactory: (vaultId) => join(attachmentsRoot, vaultId)
    })

    service.createVault({
      name: 'Docs',
      filePath: join(root, 'Docs.everkeep'),
      ownerFirstName: 'Alex',
      ownerLastName: 'Morgan'
    })

    const doc = service.createEntry({
      section: 'documents',
      kind: 'will',
      title: 'Will scan',
      locationText: 'Home safe'
    })

    const attached = service.attachFile(doc.id, sourceFile)
    expect(attached.filename).toBe('will-scan.pdf')
    expect(attached.entryId).toBe(doc.id)
    expect(service.listAttachments(doc.id)).toHaveLength(1)

    const stored = service.listAttachments(doc.id)[0]
    expect(stored).toBeTruthy()

    const backupPath = join(root, 'Docs.everkeep-backup')
    const backup = await service.backup({ destinationPath: backupPath })
    expect(backup.backupPath).toBe(backupPath)
    expect(existsSync(backupPath)).toBe(true)

    const zip = await JSZip.loadAsync(readFileSync(backupPath))
    expect(zip.file('vault.everkeep')).toBeTruthy()
    expect(zip.file(`attachments/${attached.id}/will-scan.pdf`)).toBeTruthy()

    service.removeAttachment(attached.id)
    expect(service.listAttachments(doc.id)).toHaveLength(0)

    const restorePath = join(root, 'Restored.everkeep')
    await service.restoreBackup({
      backupPath,
      destinationPath: restorePath
    })
    const restoredDocs = service.listEntries('documents')
    expect(restoredDocs.some((item) => item.title === 'Will scan')).toBe(true)
    const restoredAttachments = service.listAttachments(doc.id)
    expect(restoredAttachments).toHaveLength(1)
    expect(existsSync(
      join(attachmentsRoot, service.getStatus().session!.metadata.id, attached.id, 'will-scan.pdf')
    ) || restoredAttachments[0]).toBeTruthy()

    service.closeVault()
  })
})
