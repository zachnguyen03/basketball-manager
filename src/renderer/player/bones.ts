export const BONES = [
  'Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'ShoulderL', 'UpperArmL', 'ForeArmL', 'HandL', 'ShoulderR', 'UpperArmR', 'ForeArmR', 'HandR',
  'UpLegL', 'LegL', 'FootL', 'ToeL', 'UpLegR', 'LegR', 'FootR', 'ToeR',
] as const
export type BoneName = (typeof BONES)[number]
export const LOWER: readonly BoneName[] = ['Hips', 'UpLegL', 'LegL', 'FootL', 'ToeL', 'UpLegR', 'LegR', 'FootR', 'ToeR']
export const UPPER: readonly BoneName[] = BONES.filter((b) => !LOWER.includes(b))
