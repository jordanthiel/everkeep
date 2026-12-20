import type { VaultDatabase } from '../database/connection'
import { VaultRepository } from '../repositories/VaultRepository'
import type { DashboardAction, DashboardSummary } from '../../shared/types/dashboard'

export class DashboardService {
  constructor(private readonly db: VaultDatabase) {}

  getSummary(): DashboardSummary {
    const { peopleCount, hasContactProgress } = this.contactProgress()
    const contactsCount = peopleCount
    const { count: accountsCount } = this.db.prepare('SELECT COUNT(*) AS count FROM accounts WHERE archived_at IS NULL').get() as { count: number }
    const hasExecutor = this.hasRole('executor')
    const hasAttorney = this.hasRole('attorney')
    const hasPasswordManagerHint =
      this.hasDigitalCategory('password_manager') || this.hasEntryKind('digital', 'password_manager')
    const hasWill = this.hasEntryKind('legal', 'will')
    const hasInsurance = this.hasEntrySection('insurance')
    const hasProperty = this.hasEntrySection('property')

    const checklist: Array<Omit<DashboardAction, 'done'>> = [
      {
        id: 'add-people',
        title: 'Add the people who matter',
        description: 'Yourself, family, professionals, and anyone named in a section. Add each person once.',
        path: '/people',
        cta: 'Add contacts',
        priority: 1
      },
      {
        id: 'name-executor',
        title: 'Name an executor',
        description: 'Mark someone with the Executor role so they are easy to find later.',
        path: '/people',
        cta: 'Choose executor',
        priority: 2
      },
      {
        id: 'add-attorney',
        title: 'Add your estate attorney',
        description: 'A trusted professional contact your family can call quickly.',
        path: '/people',
        cta: 'Add attorney',
        priority: 3
      },
      {
        id: 'add-will',
        title: 'Record where your will is kept',
        description: 'Note whether a will exists and the location of the original.',
        path: '/legal',
        cta: 'Add legal record',
        priority: 4
      },
      {
        id: 'add-accounts',
        title: 'List key financial accounts',
        description: 'Checking, retirement, and brokerage accounts — discovery first, not net worth.',
        path: '/financial',
        cta: 'Add account',
        priority: 5
      },
      {
        id: 'password-manager',
        title: 'Document password manager access',
        description: 'Record how an authorized person can reach your password manager — not every password.',
        path: '/digital',
        cta: 'Open Digital Life',
        priority: 6
      },
      {
        id: 'add-insurance',
        title: 'Add insurance policies',
        description: 'Life and property coverage your family would need to find quickly.',
        path: '/insurance',
        cta: 'Add policy',
        priority: 7
      },
      {
        id: 'add-property',
        title: 'List homes and vehicles',
        description: 'Addresses, titles, keys, and access instructions.',
        path: '/property',
        cta: 'Add property',
        priority: 8
      }
    ]

    const actions: DashboardAction[] = checklist.map((item) => {
      let done = false
      if (item.id === 'add-people') done = peopleCount > 0
      if (item.id === 'name-executor') done = hasExecutor
      if (item.id === 'add-attorney') done = hasAttorney
      if (item.id === 'add-will') done = hasWill
      if (item.id === 'add-accounts') done = accountsCount > 0
      if (item.id === 'password-manager') done = hasPasswordManagerHint
      if (item.id === 'add-insurance') done = hasInsurance
      if (item.id === 'add-property') done = hasProperty
      return { ...item, done }
    })

    const completed = actions.filter((a) => a.done).length
    const overallPercent = Math.round((completed / actions.length) * 100)

    const importantPeople = [
      {
        role: 'Spouse / Partner',
        name:
          this.personNameByRelationship('spouse') ?? this.personNameByRelationship('partner')
      },
      { role: 'Executor', name: this.personNameByRole('executor') },
      { role: 'Trustee', name: this.personNameByRole('trustee') },
      { role: 'Power of Attorney', name: this.personNameByRole('power_of_attorney') },
      { role: 'Attorney', name: this.personNameByRole('attorney') },
      { role: 'Financial Advisor', name: this.personNameByRole('advisor') }
    ]

    const recentlyUpdated = this.recentUpdates()

    const topicCounts: Record<string, number> = { people: peopleCount, financial: accountsCount }
    const rows = this.db.prepare('SELECT section, COUNT(*) AS count FROM vault_entries WHERE archived_at IS NULL GROUP BY section').all() as Array<{ section: string; count: number }>
    for (const row of rows) topicCounts[row.section] = row.count
    return {
      topicCounts,
      hasContactProgress,
      overallPercent,
      peopleCount,
      contactsCount,
      accountsCount,
      hasExecutor,
      hasPasswordManagerHint,
      actions: actions.sort((a, b) => Number(a.done) - Number(b.done) || a.priority - b.priority),
      importantPeople,
      recentlyUpdated
    }
  }

  private contactProgress() {
    const metadata = new VaultRepository(this.db).getMetadata()
    const owner = [metadata?.ownerPreferredName || metadata?.ownerFirstName, metadata?.ownerLastName]
      .filter(Boolean).join(' ').trim()
    // Setup creates at most one untouched contact per relationship. Include archived
    // rows in the total so replacing a setup contact still counts as activity.
    const row = this.db.prepare(`
      SELECT COUNT(*) AS total,
             COUNT(*) FILTER (WHERE archived_at IS NULL) AS active,
             COUNT(DISTINCT relationship) FILTER (
               WHERE archived_at IS NULL AND created_at = updated_at
                 AND ((relationship = 'self' AND full_name = ?) OR (relationship = 'spouse' AND full_name = ?))
             ) AS untouchedSetup
      FROM people
    `).get(owner || null, metadata?.spousePartnerName?.trim() || null) as { total: number; active: number; untouchedSetup: number }
    return { peopleCount: row.active, hasContactProgress: row.total > row.untouchedSetup }
  }

  private hasRole(role: string): boolean {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM person_roles r
         JOIN people p ON p.id = r.person_id
         WHERE r.role = ? AND p.archived_at IS NULL`
      )
      .get(role) as { count: number }
    return row.count > 0
  }

  private hasDigitalCategory(category: string): boolean {
    try {
      const row = this.db
        .prepare(
          `SELECT COUNT(*) AS count FROM digital_accounts
           WHERE category = ? AND archived_at IS NULL`
        )
        .get(category) as { count: number }
      return row.count > 0
    } catch {
      return false
    }
  }

  private hasEntryKind(section: string, kind: string): boolean {
    try {
      const row = this.db
        .prepare(
          `SELECT COUNT(*) AS count FROM vault_entries
           WHERE section = ? AND kind = ? AND archived_at IS NULL`
        )
        .get(section, kind) as { count: number }
      return row.count > 0
    } catch {
      return false
    }
  }

  private hasEntrySection(section: string): boolean {
    try {
      const row = this.db
        .prepare(
          `SELECT COUNT(*) AS count FROM vault_entries
           WHERE section = ? AND archived_at IS NULL`
        )
        .get(section) as { count: number }
      return row.count > 0
    } catch {
      return false
    }
  }

  private personNameByRelationship(relationship: string): string | null {
    const row = this.db
      .prepare(
        `SELECT full_name FROM people
         WHERE relationship = ? AND archived_at IS NULL
         ORDER BY updated_at DESC LIMIT 1`
      )
      .get(relationship) as { full_name: string } | undefined
    return row?.full_name ?? null
  }

  private personNameByRole(role: string): string | null {
    const row = this.db
      .prepare(
        `SELECT p.full_name AS full_name
         FROM people p
         JOIN person_roles r ON r.person_id = p.id
         WHERE r.role = ? AND p.archived_at IS NULL
         ORDER BY p.updated_at DESC LIMIT 1`
      )
      .get(role) as { full_name: string } | undefined
    return row?.full_name ?? null
  }

  private recentUpdates(): DashboardSummary['recentlyUpdated'] {
    const people = this.db
      .prepare(
        `SELECT full_name AS title, updated_at AS updatedAt
         FROM people WHERE archived_at IS NULL
         ORDER BY updated_at DESC LIMIT 3`
      )
      .all() as Array<{ title: string; updatedAt: string }>

    const accounts = this.db
      .prepare(
        `SELECT COALESCE(account_name, institution) AS title, updated_at AS updatedAt
         FROM accounts WHERE archived_at IS NULL
         ORDER BY updated_at DESC LIMIT 3`
      )
      .all() as Array<{ title: string; updatedAt: string }>

    let entries: Array<{ title: string; updatedAt: string; section: string }> = []
    try {
      entries = this.db
        .prepare(
          `SELECT title, updated_at AS updatedAt, section
           FROM vault_entries WHERE archived_at IS NULL
           ORDER BY updated_at DESC LIMIT 5`
        )
        .all() as Array<{ title: string; updatedAt: string; section: string }>
    } catch {
      entries = []
    }

    return [
      ...people.map((p) => ({ entity: 'Contacts', title: p.title, updatedAt: p.updatedAt, path: '/people' })),
      ...accounts.map((a) => ({
        entity: 'Financial',
        title: a.title,
        updatedAt: a.updatedAt,
        path: '/financial'
      })),
      ...entries.map((e) => ({
        entity: e.section,
        title: e.title,
        updatedAt: e.updatedAt,
        path: `/${e.section}`
      }))
    ]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 8)
  }
}
