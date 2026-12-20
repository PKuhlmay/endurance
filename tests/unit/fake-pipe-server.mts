// A stand-in for what a language server does in a utility process, started with Node by the tests
// of `utility-process.ts` in the place of `server-host.js`: it connects to the pipe it was given
// (`--pipe=`), answers every line with the same line in capitals, and ends with the line `quit`.
// It also says where the pipe is on its error output, and writes to its standard output.
import { createConnection } from 'node:net'

const pipe = process.argv.find((arg) => arg.startsWith('--pipe='))?.slice('--pipe='.length)
if (pipe === undefined) {
  console.error('no pipe')
  process.exit(2)
}

console.error(`pipe=${pipe}`)
console.log('hello from the standard output')
console.error(`arguments=${JSON.stringify(process.argv.slice(2).filter((arg) => !arg.startsWith('--pipe=')))}`)

const socket = createConnection(pipe)
let received = ''
socket.on('data', (chunk) => {
  received += chunk.toString()
  for (let end = received.indexOf('\n'); end >= 0; end = received.indexOf('\n')) {
    const line = received.slice(0, end)
    received = received.slice(end + 1)
    if (line === 'quit') process.exit(4)
    socket.write(`${line.toUpperCase()}\n`)
  }
})
// Stays up until it is told to end, or killed.
setInterval(() => undefined, 1000)
