import { useEffect } from 'react'
import { DebugPanel } from './DebugPanel'
import { PlayByPlay } from './PlayByPlay'
import { Scorebug } from './Scorebug'
import { useUi } from './store'

export function MatchHud() {
  useEffect(() => {
    const id = setInterval(useUi.getState().sync, 100)
    return () => clearInterval(id)
  }, [])
  return <><Scorebug /><PlayByPlay /><DebugPanel /></>
}
