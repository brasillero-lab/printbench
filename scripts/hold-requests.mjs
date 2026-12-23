// Delay real worker calls so tests can observe a backlog or a pending export independently of machine speed.
export function holdRequests(evaluate, type = "preview") {
  return evaluate(`(() => {
    const post = Worker.prototype.postMessage
    const held = []
    Worker.prototype.postMessage = function (message, ...args) {
      if (message.type !== ${JSON.stringify(type)}) return post.call(this, message, ...args)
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
