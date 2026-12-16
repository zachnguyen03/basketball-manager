import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { Arena } from './Arena'
import { Court, type Quality } from './Court'
import { Hoop } from './Hoop'

/** Static parts: court, both hoops, arena. */
export function Scene({ quality = 'high' }: { quality?: Quality }) {
  return (
    <>
      <color attach="background" args={['#05060a']} />
      <Arena />
      <Court quality={quality} home={SAMPLE_TEAMS[0]} />
      <Hoop side={1} />
      <Hoop side={-1} />
    </>
  )
}
