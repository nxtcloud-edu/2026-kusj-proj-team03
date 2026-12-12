import { FEATURES } from '../data/features'
import EntryCard from './EntryCard'

function MissionEntry() {
  const f = FEATURES.mission
  return (
    <div id="mission-entry" className="h-full max-w-full scroll-mt-24">
      <EntryCard
        variant="core"
        title={f.entryTitle}
        description={f.entryDescription}
        to={f.path}
        art={f.art}
      />
    </div>
  )
}

export default MissionEntry