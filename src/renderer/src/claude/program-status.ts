/**
 * OSC 7501, the Program Status Protocol, in a terminal of a Claude session. claude asks at its
 * start whether the terminal knows it, and only reports its state if the answer comes.
 */
import {
  programStatusLimit,
  programStatusOsc,
  programStatusReply,
} from '../../../shared/claude-status'
import type { TerminalExtension } from '../terminal/display'

/** `report` gets what claude says; the main process reads it. */
export function programStatusReporting(report: (data: string) => void): TerminalExtension {
  return ({ terminal, send }) => {
    terminal.parser.registerOscHandler(programStatusOsc, (data) => {
      // From inside the handler: claude seems to take it as "not supported" if the answer to a
      // later query of its own arrives first.
      if (data.startsWith('?')) send(programStatusReply)
      else report(data.slice(0, programStatusLimit))
      return true
    })
  }
}
