/** States with a Senate seat in each class (each state has two of the three). */
const SENATE_CLASS_STATES: Record<1 | 2 | 3, ReadonlySet<string>> = {
  1: new Set('AZ CA CT DE FL HI IN ME MD MA MI MN MS MO MT NE NV NJ NM NY ND OH PA RI TN TX UT VT VA WA WV WI WY'.split(' ')),
  2: new Set('AL AK AR CO DE GA ID IL IA KS KY LA ME MA MI MN MS MT NE NH NJ NM NC OK OR RI SC SD TN TX VA WV WY'.split(' ')),
  3: new Set('AL AK AZ AR CA CO CT FL GA HI ID IL IN IA KS KY LA MD MO NV NH NY NC ND OH OK OR PA SC SD UT VT WA WI'.split(' ')),
}

export function stateHasSenateClass(state: string | null | undefined, senateClass: 1 | 2 | 3): boolean {
  if (!state) return false
  return SENATE_CLASS_STATES[senateClass].has(state.trim().toUpperCase())
}
