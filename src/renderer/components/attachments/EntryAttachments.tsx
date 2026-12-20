import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { FileUp, FolderOpen, Trash2, ExternalLink, Paperclip, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { AttachmentRecordType, PickedAttachment } from '@shared/types/attachment'
import { isFreemiumLimitError, PaywallSheet } from '@renderer/components/license/PaywallSheet'
import { Button } from '@renderer/components/ui/Button'
import { getEverkeepApi, unwrap } from '@renderer/lib/api'
import { useVaultStore } from '@renderer/state/vaultStore'

function formatBytes(size: number | null): string {
  if (!size || size <= 0) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function useRecordFiles(recordId: string | undefined, type: AttachmentRecordType) {
  return useQuery({
    queryKey: ['attachments', recordId, type],
    enabled: Boolean(recordId),
    queryFn: () => unwrap(getEverkeepApi().attachments.list(recordId!, type))
  })
}

function FileProtection() {
  const web = document.documentElement.dataset.platform === 'web'
  const protectedVault = useVaultStore(state => state.session?.metadata.isPasswordProtected)
  if (web) return <>Your device encrypts the file and its name before upload.</>
  if (protectedVault) return <>The copy is stored inside your encrypted vault on this device.</>
  return <>This desktop vault stores local copies unencrypted. You can enable password protection in <Link to="/settings" className="underline">Settings</Link>.</>
}

interface CopyFieldProps {
  hint: string
  recordId?: string
  recordType?: AttachmentRecordType
  value: PickedAttachment | null
  onChange: (file: PickedAttachment | null) => void
}

export function DocumentCopyField({ hint, recordId, recordType = 'entry', value, onChange }: CopyFieldProps) {
  const files = useRecordFiles(recordId, recordType)
  const web = document.documentElement.dataset.platform === 'web'
  const active = useRef(true)
  const picker = useMutation({
    mutationFn: () => unwrap(getEverkeepApi().attachments.pickFile()),
    onSuccess: file => {
      if (!file) return
      if (active.current) onChange(file)
      else getEverkeepApi().attachments.discardPickedFile?.(file.path)
    }
  })
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const path = value?.path
  useEffect(() => {
    const api = getEverkeepApi().attachments
    return () => { if (path) api.discardPickedFile?.(path) }
  }, [path])

  return <fieldset className="min-w-0 rounded-lg border border-warm-200 px-4 pb-4 pt-2 md:col-span-2">
    <legend className="px-1 text-sm font-medium text-charcoal-800">Document copy <span className="font-normal text-warm-500">(optional)</span></legend>
    <p className="text-sm text-warm-500">{hint} Up to {web ? 10 : 50} MB per file.</p>
    {files.data && files.data.length > 0 && <ul aria-label="Saved files" className="mt-2 space-y-1 text-sm">
      {files.data.map(file => <li className="flex items-center gap-2" key={file.id}><Paperclip aria-hidden="true" className="h-4 w-4 shrink-0" /><span className="break-all">{file.filename}</span></li>)}
    </ul>}
    {files.isError && <p role="alert" className="mt-2 text-sm text-red-800">Couldn’t load the saved files. <button type="button" className="underline" onClick={() => void files.refetch()}>Try again</button></p>}
    <div className="my-2 flex flex-wrap items-center gap-2">
      {value && <span role="status" className="min-w-0 break-all text-sm font-medium">{value.filename} · Ready to save</span>}
      <Button type="button" size="sm" variant="secondary" disabled={picker.isPending} onClick={() => picker.mutate()}>
        <FileUp aria-hidden="true" className="h-4 w-4" />{value ? 'Change file' : 'Choose a document copy'}
      </Button>
      {value && <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} aria-label="Remove selected file"><X aria-hidden="true" className="h-4 w-4" /></Button>}
    </div>
    <p className="text-xs leading-relaxed text-warm-500"><FileProtection /> Anyone you share this record with can download its files.</p>
    {picker.isError && <p role="alert" className="mt-2 text-sm text-red-800">{picker.error.message}</p>}
  </fieldset>
}

export function EntryAttachments({ recordId, recordType = 'entry' }: { recordId: string; recordType?: AttachmentRecordType }) {
  const web = document.documentElement.dataset.platform === 'web'
  const protectedVault = useVaultStore(state => state.session?.metadata.isPasswordProtected)
  const queryClient = useQueryClient()
  const setSaveStatus = useVaultStore((s) => s.setSaveStatus)
  const uploadButton = useRef<HTMLButtonElement>(null)
  const [paywallOpen, setPaywallOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const attachmentsQuery = useRecordFiles(recordId, recordType)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['attachments', recordId, recordType] })

  const attachMutation = useMutation({
    mutationFn: () => unwrap(getEverkeepApi().attachments.pickAndAttach(recordId, recordType)),
    onMutate: () => {
      setError(null)
      setSaveStatus('saving')
    },
    onSuccess: async (attachment) => {
      if (!attachment) {
        setSaveStatus('idle')
        return
      }
      setSaveStatus('saved')
      await refresh()
      window.setTimeout(() => setSaveStatus('idle'), 1500)
    },
    onError: (err) => {
      setSaveStatus('error')
      if (isFreemiumLimitError(err)) {
        setPaywallOpen(true)
        return
      }
      setError(err instanceof Error ? err.message : 'Unable to attach file.')
    }
  })

  return (
    <div className="mt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-warm-400">
          Attached files{attachmentsQuery.data && ` · ${attachmentsQuery.data.length}`}
        </p>
        <Button
          size="sm"
          variant="secondary"
          ref={uploadButton}
          disabled={attachMutation.isPending}
          title={`Attach a file up to ${web ? 10 : 50} MB. People with access to this record can download it.`}
          onClick={() => attachMutation.mutate()}
        >
          <FileUp className="h-3.5 w-3.5" />
          {web || protectedVault ? 'Attach file' : 'Attach unencrypted local copy'}
        </Button>
      </div>

      {attachmentsQuery.isError && <p role="alert" className="text-sm text-red-800">Couldn’t load the files. <button type="button" className="underline" onClick={() => void attachmentsQuery.refetch()}>Try again</button></p>}
      {Boolean(attachmentsQuery.data?.length) && (
        <ul className="space-y-2">
          {(attachmentsQuery.data ?? []).map((attachment) => (
            <li
              key={attachment.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warm-200 px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-charcoal-900">
                  {attachment.filename}
                </p>
                <p className="text-xs text-warm-400">{formatBytes(attachment.sizeBytes)}</p>
              </div>
              <div className="flex gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  title={web ? 'Download' : 'Open'}
                  aria-label={`${web ? 'Download' : 'Open'} ${attachment.filename}`}
                  onClick={() => void unwrap(getEverkeepApi().attachments.open(attachment.id)).catch(err => setError(err.message))}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
                {!web && <Button
                  size="sm"
                  variant="ghost"
                  title="Show in folder"
                  aria-label={`Show ${attachment.filename} in folder`}
                  onClick={() => void unwrap(getEverkeepApi().attachments.reveal(attachment.id)).catch(err => setError(err.message))}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </Button>}
                <Button
                  size="sm"
                  variant="ghost"
                  title="Remove"
                  aria-label={`Remove ${attachment.filename}`}
                  onClick={() =>
                    void unwrap(getEverkeepApi().attachments.remove(attachment.id)).then(refresh).catch(err => setError(err.message))
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}
      <PaywallSheet returnFocus={uploadButton} open={paywallOpen} onClose={() => { setPaywallOpen(false); setSaveStatus('idle') }} />
    </div>
  )
}
