import { FEATURES } from '../data/features'
import EntryCard from './EntryCard'

function ReportEntry() {
  const f = FEATURES.report
  return (
    <div id="report-entry" className="h-full max-w-full scroll-mt-24">
      <EntryCard
        variant="secondary"
        title={f.entryTitle}
        description={f.entryDescription}
        to={f.path}
        art={f.art}
      />
    </div>
  )
}

export default ReportEntry