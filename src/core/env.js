// The only place in src/core that reads the real clock or real randomness.
// Everything else in src/core takes `now` and `rand` as arguments.
export const realNow = () => Date.now()
export const realRand = () => Math.random()
