/** Markers in the file tree and the editor (IDE-32). Channel names are `git:<concern>-<name>`. */
export const gitMarkersChannels = {
  committedText: 'git:markers-committed-text',
} as const

export interface GitMarkersApi {
  /**
   * The text that the editor compares a file with: the file as the last commit has it, with
   * "\n" between lines as the editor holds it. Empty for a file that git does not have yet, so
   * that all of its lines are new. `originalPath` is where a renamed file was.
   *
   * Null if there is nothing to compare with: no repository, an ignored file, a link, a file in
   * another repository, or one that the editor would not open (binary, not UTF-8, too large).
   */
  committedText(projectId: string, path: string, originalPath: string | null): Promise<string | null>
}
