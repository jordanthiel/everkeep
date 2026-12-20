import { Navigate, Route } from 'react-router-dom'
import { SectionHomePage } from '@renderer/pages/SectionHomePage'
import { TopicIntroPage } from '@renderer/pages/TopicIntroPage'
import { DashboardPage } from '@renderer/pages/DashboardPage'
import { PeoplePage } from '@renderer/pages/PeoplePage'
import { FinancialPage } from '@renderer/pages/FinancialPage'
import { EntriesSectionPage } from '@renderer/pages/EntriesSectionPage'
import { ExportPage } from '@renderer/pages/ExportPage'
import { HandoffPage } from '@renderer/pages/HandoffPage'
import { ReviewPage } from '@renderer/pages/ReviewPage'
import type { VaultSectionId } from '@shared/types/entry'

function SectionRoute({ id }: { id: VaultSectionId }) {
  return <EntriesSectionPage key={id} sectionId={id} />
}

export function planRoutes() {
  return <>
    <Route path="/" element={<DashboardPage />} />
    <Route path="/sections/:groupId" element={<SectionHomePage />} />
    <Route path="/guide/:topicId" element={<TopicIntroPage />} />
    <Route path="/start-here" element={<HandoffPage />} />
    <Route path="/people" element={<PeoplePage />} />
    <Route path="/contacts" element={<Navigate to="/people" replace />} />
    <Route path="/dependents" element={<SectionRoute id="dependents" />} />
    <Route path="/debts" element={<SectionRoute id="debts" />} />
    <Route path="/identity" element={<SectionRoute id="identity" />} />
    <Route path="/legal" element={<SectionRoute id="legal" />} />
    <Route path="/financial" element={<FinancialPage />} />
    <Route path="/insurance" element={<SectionRoute id="insurance" />} />
    <Route path="/property" element={<SectionRoute id="property" />} />
    <Route path="/income" element={<SectionRoute id="income" />} />
    <Route path="/taxes" element={<SectionRoute id="taxes" />} />
    <Route path="/healthcare" element={<SectionRoute id="healthcare" />} />
    <Route path="/digital" element={<SectionRoute id="digital" />} />
    <Route path="/household" element={<SectionRoute id="household" />} />
    <Route path="/personal-property" element={<SectionRoute id="personal-property" />} />
    <Route path="/final-wishes" element={<SectionRoute id="final-wishes" />} />
    <Route path="/letters" element={<SectionRoute id="letters" />} />
    <Route path="/documents" element={<SectionRoute id="documents" />} />
    <Route path="/check" element={<ReviewPage />} />
    <Route path="/export" element={<ExportPage />} />
  </>
}
