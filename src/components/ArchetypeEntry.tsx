import { FEATURES } from '../data/features'
import EntryCard from './EntryCard'

function ArchetypeEntry() {
  const f = FEATURES.archetype
  return (
    <div id="archetype-entry" className="h-full max-w-full scroll-mt-24">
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

export default ArchetypeEntry