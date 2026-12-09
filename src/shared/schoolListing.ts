import type { Settings } from './model'

const patratuPlace = 'https://www.google.com/maps/place/Lil+Champs+Kid%27s+School/data=!4m2!3m1!1s0x0:0x1323f44ee6eda2b4'
export const patratuCoordinates = '23.6625517,85.3012214'

// A different school or an edited location must not inherit the Patratu pin.
export function schoolListing({ name, address }: Pick<Settings, 'name' | 'address'>) {
  return /\blil\s+champs\b/i.test(name) && /\bpatratu\b/i.test(address) && /\bsankul\s+road\b/i.test(address)
    ? patratuPlace : undefined
}
