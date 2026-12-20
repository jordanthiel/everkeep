import type { RecordLoginInput } from './types/recordLogin'
import type { PickedAttachment } from './types/attachment'
import type { Account, AccountType, BeneficiaryDesignationType } from '@shared/types/account'
export interface BeneficiaryForm { personId: string; designationType: BeneficiaryDesignationType; percentage: number; perStirpes: boolean; notes: string }
export function emptyAccountForm() {
  return { pendingFile: null as PickedAttachment | null, login: null as RecordLoginInput | null, institution: '', accountName: '', accountType: '' as AccountType, lastFour: '', fullAccountNumber: '', ownerPersonIds: [] as string[], beneficiaries: [] as BeneficiaryForm[], notes: '' }
}
export function accountToForm(account: Account): ReturnType<typeof emptyAccountForm> {
  return { pendingFile: null, login: account.login ?? null, institution: account.institution, accountName: account.accountName ?? '', accountType: account.accountType, lastFour: account.lastFour ?? '', fullAccountNumber: account.fullAccountNumber ?? '', ownerPersonIds: [...account.ownerPersonIds], notes: account.notes ?? '', beneficiaries: account.beneficiaries.map((b) => ({ personId: b.personId, designationType: b.designationType, percentage: b.percentage, perStirpes: b.perStirpes, notes: b.notes ?? '' })) }
}
