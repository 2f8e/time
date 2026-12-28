// The same app in other tabs of this browser (docs/PARTS.md, "Other tabs"). For what must happen once although the file is
// open twice, such as an email that is to go out.
//
// What a page writes into localStorage reaches another tab late, or not at all when the file was opened from disk. Two
// things do hold there, because the browser itself keeps them in one place: a lock, and a message to the others.

/** `name`: whose tabs they are. `io`: { locks, Channel } for the tests. → { hold(what), tell(topic, value), hear(topic, listener) } */
export function createPeers(name, io = {}) {
  const locks = () => ('locks' in io ? io.locks : window.navigator.locks) || null
  const Channel = 'Channel' in io ? io.Channel : window.BroadcastChannel
  const heard = new Map() // topic → its listeners
  let channel
  /** Opened when it is first needed: an app that never asks has none. */
  function open() {
    if (channel === undefined) {
      try {
        channel = Channel ? new Channel(name + ':peers') : null
        if (channel) channel.onmessage = ({ data }) => (heard.get(data && data.topic) || []).forEach((listener) => listener(data.value))
      } catch (err) {
        channel = null // this page may not: it is alone, as far as it can know
      }
    }
    return channel
  }

  return {
    /**
     * Take `what` for this page, until it is given back or the page is closed.
     * → a function that gives it back, or null when another tab has it, or this page itself. Where there are no locks nobody
     *   can know, and it is given: the caller looks at what else it has noted.
     */
    hold(what) {
      const all = locks()
      if (!all) return Promise.resolve(() => {})
      return new Promise((resolve) => {
        all.request(name + ':' + what, { ifAvailable: true }, (lock) => {
          if (!lock) return resolve(null)
          return new Promise((giveBack) => {
            resolve(giveBack)
          })
        }).catch(() => resolve(() => {}))
      })
    },
    /** Tell the other tabs something: plain data. */
    tell(topic, value) {
      const to = open()
      if (to) to.postMessage({ topic, value })
    },
    /** Called with each value another tab tells. */
    hear(topic, listener) {
      open()
      heard.set(topic, (heard.get(topic) || []).concat(listener))
    },
  }
}
