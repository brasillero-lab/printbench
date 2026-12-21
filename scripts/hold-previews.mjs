// Delay real worker calls so tests can reproduce a backlog independently of machine speed.
export function holdPreviews(evaluate) {
  return evaluate(`(() => {
    const post = Worker.prototype.postMessage
    const held = []
    Worker.prototype.postMessage = function (message, ...args) {
      if (message.type !== "preview") return post.call(this, message, ...args)
      held.push({ message, send: () => post.call(this, message, ...args) })
    }
    window.backlog = {
      held,
      send: () => held.shift().send(),
      resume: () => {
        Worker.prototype.postMessage = post
        for (const job of held.splice(0)) job.send()
      }
    }
  })()`)
}
