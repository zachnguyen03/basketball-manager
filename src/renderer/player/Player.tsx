import { useEffect, useImperativeHandle, useMemo, type Ref } from 'react'
import * as THREE from 'three'
import type { Game } from '../../engine/types'
import { DT, holder } from '../../engine/game'
import { runner, type Snap } from '../../loop'
import { useUi } from '../../ui/store'
import { yawOf } from '../coords'
import { Animator, type AnimInput } from './animator'
import { buildLibrary } from './clips'
import { buildRig } from './rig'

/** What MatchScene / Ball need from a player each frame. */
export interface PlayerHandle {
  animator: Animator
  /** Root transform, then animator. `ball` = interpolated engine ball (three coords). dt = sim seconds already × speed. */
  update(g: Game, s: Snap, ball: THREE.Vector3, dt: number, alpha: number): void
}

const IK_FWD = 0.32 // held-ball target: chest height, this many H in front of the root
const IK_UP = 0.64
const IK_SPREAD = 0.3 // ft each hand's socket target sits from the ball centre
const IK_RAMP = 0.12 // s to fade the held-ball IK in/out
const CLIP_DRIVEN = new Set(['shoot', 'layup', 'dunk', 'pass']) // actions whose clip animates the arms: no held-ball IK

const _fwd = new THREE.Vector3(), _left = new THREE.Vector3(), _base = new THREE.Vector3()

export function Player({ idx, ref }: { idx: number; ref?: Ref<PlayerHandle> }) {
  const select = useUi((u) => u.select)
  const skeleton = useUi((u) => u.overlays.skeleton)
  const { rig, animator, input, st, id } = useMemo(() => {
    const p = runner.game.players[idx], t = runner.game.cfg.teams[p.team]
    const rig = buildRig(p.info, { primary: t.primary, secondary: t.secondary })
    const input: AnimInput = {
      dt: 0, now: 0, velLocal: { fwd: 0, side: 0 }, action: p.action, upper: 'armSwing',
      dribble: { phase: 0, hand: 'R', period: 0.5 }, lookAt: new THREE.Vector3(), ik: { weight: 0 },
    }
    const st = { ikW: 0, vl: new THREE.Vector3(), vr: new THREE.Vector3() }
    return { rig, animator: new Animator(rig, buildLibrary(rig.H)), input, st, id: p.id }
  }, [idx])
  useEffect(() => () => rig.dispose(), [rig])
  const skel = useMemo(() => {
    const h = new THREE.SkeletonHelper(rig.root)
    ;(h.material as THREE.LineBasicMaterial).depthTest = false
    h.renderOrder = 10
    return h
  }, [rig])

  useImperativeHandle(ref, () => ({
    animator,
    update(g, s, ball, dt, alpha) {
      const p = g.players[idx], b = g.ball
      const th = s.facing[idx], c = Math.cos(th), sn = Math.sin(th)
      rig.root.position.set(s.pos[idx].x, s.z[idx], -s.pos[idx].y)
      rig.root.rotation.y = yawOf(th)
      const vx = s.vel[idx].x, vy = s.vel[idx].y
      input.velLocal.fwd = vx * c + vy * sn
      input.velLocal.side = -vx * sn + vy * c
      input.dt = dt
      input.now = g.t - (1 - alpha) * DT
      input.action = p.action
      input.lookAt!.copy(ball)

      const hold = holder(g)
      const mine = hold === p
      const dribbling = mine && b.mode === 'dribble'
      const held = mine && b.mode === 'held'
      if (dribbling) {
        input.upper = 'dribble'
        const d = input.dribble!
        d.hand = b.hand; d.period = b.period
        d.phase = (((b.phase - (1 - alpha) * DT / b.period) % 1) + 1) % 1
      } else if (held) input.upper = 'hold'
      else if (
        g.phase === 'live' && p.team !== g.possession &&
        (p.guarding === hold?.id || Math.hypot(s.pos[idx].x - s.ball.x, s.pos[idx].y - s.ball.y) < 15)
      ) input.upper = 'defense'
      else input.upper = 'armSwing'

      // Hands to the ball: both when held (fading out over IK_RAMP); just the catching hand as the pass arrives.
      const ik = input.ik!
      ik.L = ik.R = undefined
      if (held && !CLIP_DRIVEN.has(p.action.kind)) { // shots/passes: the clip drives the hands, the ball rides the sockets
        _fwd.set(c, 0, -sn); _left.set(-sn, 0, -c)
        _base.set(s.pos[idx].x, s.z[idx] + IK_UP * rig.H, -s.pos[idx].y).addScaledVector(_fwd, IK_FWD * rig.H)
        st.vl.copy(_base).addScaledVector(_left, IK_SPREAD)
        st.vr.copy(_base).addScaledVector(_left, -IK_SPREAD)
        st.ikW = Math.min(1, st.ikW + dt / IK_RAMP)
      } else st.ikW = Math.max(0, st.ikW - dt / IK_RAMP)
      ik.weight = st.ikW
      if (st.ikW > 0) { ik.L = st.vl; ik.R = st.vr }
      else if (p.action.kind === 'catch' && p.action.keys.arrive !== undefined) {
        const k = Math.min(1, Math.max(0, (input.now - (p.action.keys.arrive - 0.2)) / 0.2)) // 0 → 1 over the 0.2 s before arrival
        const v = p.action.hand === 'L' ? st.vl : st.vr
        v.copy(ball)
        if (k > 0) { ik[p.action.hand] = v; ik.weight = k }
      }
      animator.update(input)
    },
  }), [rig, animator, input, st, idx])

  return (
    <>
      <primitive object={rig.root} onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); select(id) }} />
      {skeleton && <primitive object={skel} />}
    </>
  )
}
