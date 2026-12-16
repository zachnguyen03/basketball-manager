import { useFrame } from '@react-three/fiber'
import { SAMPLE_TEAMS } from '../data/sampleTeams'
import { Arena } from './Arena'
import { Court, type Quality } from './Court'
import { Hoop } from './Hoop'
import { BroadcastCamera, camFeed, type CamMode } from './camera/BroadcastCamera'

/** Static preview: court, both hoops, arena, broadcast camera panning over `camFeed.focus`. */
export function Scene({ mode = 'broadcast', quality = 'high' }: { mode?: CamMode; quality?: Quality }) {
  useFrame(({ clock }) => { camFeed.focus.x = 30 * Math.sin(clock.elapsedTime * 0.2) })
  return (
    <>
      <color attach="background" args={['#05060a']} />
      <Arena />
      <Court quality={quality} home={SAMPLE_TEAMS[0]} />
      <Hoop side={1} />
      <Hoop side={-1} />
      <BroadcastCamera mode={mode} />
    </>
  )
}
