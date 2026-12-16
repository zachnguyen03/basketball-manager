import { useEffect } from 'react'
import { pushEvents, runner } from '../loop'
import { DebugPanel } from './DebugPanel'
import { PlayByPlay } from './PlayByPlay'
import { Scorebug } from './Scorebug'
import { useUi } from './store'

/** Temporary driver until Task 14 moves `advance` into the scene's useFrame. */
function useAdvance() {
  useEffect(() => {
    let raf = 0, last = performance.now(), step = useUi.getState().stepRequest
    const loop = (now: number) => {
      pushEvents(runner.advance((now - last) / 1000).events)
      last = now
      const req = useUi.getState().stepRequest
      if (req !== step) { step = req; if (runner.paused) pushEvents(runner.stepOnce()) }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])
}

export function MatchHud() {
  useAdvance()
  useEffect(() => {
    const id = setInterval(useUi.getState().sync, 100)
    return () => clearInterval(id)
  }, [])
  return <><Scorebug /><PlayByPlay /><DebugPanel /></>
}
