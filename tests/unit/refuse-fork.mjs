// Loaded with `node --import` by the tests of the server host: `child_process.fork` fails as it
// does in the app's utility processes while the fuse `RunAsNode` is off.
import childProcess from 'node:child_process'

childProcess.fork = () => {
  throw new Error(
    'child_process.fork() is not supported when the runAsNode fuse is disabled; use utilityProcess.fork() instead',
  )
}
