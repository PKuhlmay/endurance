/** German texts of the area "git". Keys start with "git.". */
export const git = {
  // --- Shared words -------------------------------------------------------------------------
  'git.andMore': '{list} und {count} weitere',
  'git.cancel': 'Abbrechen',
  'git.menuLabel': 'Aktionen für {name}',
  'git.quoted': '„{text}“',
  'git.retry': 'Erneut versuchen',

  // --- State of the repository --------------------------------------------------------------
  'git.status.loading': 'Der Stand wird geladen …',
  'git.status.noRepository': 'Kein Git-Repository.',
  'git.status.noRepositoryNext':
    'Leg im Terminal eines an („git init“), dann erscheinen hier Änderungen und Verlauf.',
  'git.status.gitMissing': 'git wurde nicht gefunden.',
  'git.status.error': 'Git konnte den Stand nicht lesen.',
  'git.status.unreadable': 'Der Stand des Repositorys konnte nicht gelesen werden.',

  // --- What a change is ---------------------------------------------------------------------
  'git.change.modified': 'geändert',
  'git.change.added': 'neu',
  'git.change.deleted': 'gelöscht',
  'git.change.renamed': 'umbenannt',
  'git.change.conflicted': 'Konflikt',
  'git.change.nested': 'eigenes Repository',
  'git.change.submodule': 'Untermodul, {word}',
  'git.change.partlyStaged': 'teilweise vorgemerkt',
  'git.change.partlyStagedMark': '◐',
  'git.change.letter.modified': 'M',
  'git.change.letter.added': 'N',
  'git.change.letter.deleted': 'D',
  'git.change.letter.renamed': 'R',
  'git.change.letter.conflicted': 'K',
  'git.change.renamedFrom': 'vorher {path}',

  // --- The list of changes ------------------------------------------------------------------
  'git.changes.title': 'Änderungen',
  'git.changes.selectAll': 'Alle Änderungen auswählen',
  'git.changes.treeLabel': 'Geänderte Dateien',
  'git.changes.empty': 'Keine Änderungen.',
  'git.changes.none': 'Keine Änderungen',
  'git.changes.count': { one: '{count} Änderung', other: '{count} Änderungen' },
  'git.changes.fileCount': { one: '{count} Änderung', other: '{count} Änderungen' },
  'git.changes.selected': {
    one: '{checked} von {count} Änderung',
    other: '{checked} von {count} Änderungen',
  },
  'git.changes.folderLabel': {
    one: 'Ordner {name}, {count} Änderung',
    other: 'Ordner {name}, {count} Änderungen',
  },
  'git.changes.truncated': 'Nur die ersten {count} werden angezeigt.',
  'git.changes.discard': 'Verwerfen …',
  'git.changes.ignore': 'Zu .gitignore hinzufügen',

  // --- Discarding a change ------------------------------------------------------------------
  'git.discard.gone': '„{name}“ hat keine Änderungen mehr.',
  'git.discard.changed': '„{name}“ hat sich inzwischen geändert. Nichts wurde verworfen.',
  'git.discard.inTheWay':
    '„{name}“ wurde nicht verworfen: Das würde auch eine andere Änderung überschreiben, etwa eine neue Datei unter dem alten Namen. Verwirf zuerst diese.',
  'git.discard.notPossible': '„{name}“ lässt sich hier nicht verwerfen.',
  'git.discard.busy': 'Es läuft noch eine andere Rückfrage zum Verwerfen.',
  'git.discard.failed': '„{name}“ konnte nicht verworfen werden.',
  'git.discard.folder': 'Alles in diesem Ordner verwerfen …',
  'git.discard.selected': 'Ausgewählte verwerfen …',
  'git.discard.selection': 'Auswahl',
  'git.discard.manyNothing': 'In „{name}“ gibt es nichts, was sich verwerfen ließe.',
  'git.discard.manyChanged':
    'Etwas hat sich inzwischen geändert. Nichts wurde verworfen.',
  'git.discard.manyFailed': {
    one: 'Verworfen wurde {count} Datei, dann ging es nicht weiter. Der Rest ist unverändert.',
    other: 'Verworfen wurden {count} Dateien, dann ging es nicht weiter. Der Rest ist unverändert.',
  },
  'git.discard.manySkipped': {
    one: '{count} Datei wurde ausgelassen: sie hat keine Änderung mehr oder lässt sich hier nicht verwerfen.',
    other:
      '{count} Dateien wurden ausgelassen: sie haben keine Änderung mehr oder lassen sich hier nicht verwerfen.',
  },
  'git.discard.trashed': 'Die Datei liegt im Papierkorb.',

  // --- .gitignore ---------------------------------------------------------------------------
  'git.ignore.notUntracked':
    '„{name}“ lässt sich nicht eintragen: Git verfolgt es oder ignoriert es schon.',
  'git.ignore.unusableName':
    '„{name}“ enthält einen Zeilenumbruch und lässt sich nicht in die .gitignore eintragen.',
  'git.ignore.failed': 'Die .gitignore konnte nicht geändert werden.',
  'git.ignore.unsaved':
    'In der .gitignore stehen ungespeicherte Änderungen. „{name}“ wurde nicht eingetragen. Speichere die Datei zuerst.',
  'git.ignore.already': '„{name}“ steht schon in der .gitignore.',

  // --- The branch in the status bar ---------------------------------------------------------
  'git.branchName.detached': 'Kein Zweig ausgecheckt, Stand von Commit {commit}',
  'git.branchName.noCommit': 'Zweig {branch}, noch ohne Commit',
  'git.branchName.noUpstream': 'Zweig {branch}, ohne Gegenstück auf dem Server',
  'git.branchName.upstreamGone': 'Zweig {branch}, {upstream} gibt es nicht mehr',
  'git.branchName.apart': 'Zweig {branch}: {ahead} voraus, {behind} zurück gegenüber {upstream}',

  // --- Switching and creating branches ------------------------------------------------------
  'git.branch.dialog': 'Zweig wechseln oder anlegen',
  'git.branch.search': 'Zweig suchen',
  'git.branch.list': 'Zweige',
  'git.branch.loading': 'Zweige werden geladen …',
  'git.branch.none': 'Keine Zweige.',
  'git.branch.noMatch': 'Kein passender Zweig.',
  'git.branch.more': '{shown} von {total} Zweigen. Tippe mehr, um einzugrenzen.',
  'git.branch.checkedOut': 'ausgecheckt',
  'git.branch.checkedOutIn': 'in „{folder}“ ausgecheckt',
  'git.branch.createsLocal': 'legt lokalen Zweig an',
  'git.branch.serverOnly': 'nur auf dem Server',
  'git.branch.new': 'Neuer Zweig',
  'git.branch.newName': 'Name des neuen Zweigs',
  'git.branch.create': 'Zweig anlegen',
  'git.branch.startsAtCommit': 'Startet beim aktuellen Commit.',
  'git.branch.startsAtBranch': 'Startet bei „{branch}“, so wie es jetzt ist.',
  'git.branch.working': 'git arbeitet …',
  'git.branch.exists': 'Den Zweig „{name}“ gibt es schon.',
  'git.branch.gone': 'Den Zweig „{target}“ gibt es nicht mehr, oder er hat jetzt einen lokalen Zweig.',
  'git.branch.elsewhere':
    '„{target}“ ist in einer anderen Kopie ausgecheckt ({folder}) und lässt sich hier nicht wechseln.',
  'git.branch.cancelled': 'Das Wechseln wurde abgebrochen.',
  'git.branch.switchedButGit': 'Zu „{target}“ ist gewechselt, aber git meldet:\n{detail}',
  'git.branch.switchFailed':
    'Zu „{target}“ wurde nicht gewechselt. Meist stehen Änderungen im Weg: committe oder verwirf sie, dann versuch es noch einmal.\n\ngit meldet:\n{detail}',
  'git.branch.createFailed':
    'Der Zweig „{target}“ wurde nicht angelegt. Prüfe den Namen, oder committe oder verwirf Änderungen, die im Weg stehen, und versuch es noch einmal.\n\ngit meldet:\n{detail}',
  'git.branches.unreadable': 'Die Zweige konnten nicht gelesen werden.',
  'git.branches.requestFailed': 'Die Anfrage an git ist fehlgeschlagen.',

  // --- The question before a switch ---------------------------------------------------------
  'git.branchQuestion.title': 'Zu „{branch}“ wechseln?',
  'git.branchQuestion.unsavedLead': 'Ungespeicherter Text im Editor:',
  'git.branchQuestion.unsaved':
    '{files}. Der Text bleibt erhalten. Ändert der Zweig eine dieser Dateien, fragt der Editor danach, welche Fassung gilt.',
  'git.branchQuestion.uncommittedLead': 'Nicht committete Änderungen:',
  'git.branchQuestion.uncommitted': {
    one: '{count} Änderung. git nimmt sie mit, solange der Zweig dieselben Dateien nicht ändert. Sonst bricht git ab und lässt alles, wie es ist.',
    other:
      '{count} Änderungen. git nimmt sie mit, solange der Zweig dieselben Dateien nicht ändert. Sonst bricht git ab und lässt alles, wie es ist.',
  },
  'git.branchQuestion.uncommittedUnknown':
    'git konnte nicht sagen, ob es welche gibt. git nimmt sie mit, solange der Zweig dieselben Dateien nicht ändert. Sonst bricht git ab und lässt alles, wie es ist.',
  'git.branchQuestion.confirm': 'Trotzdem wechseln',

  // --- The commit form ----------------------------------------------------------------------
  'git.commitForm.template': 'Vorlage [TYP] TICKET - Nachricht voranstellen',
  'git.commitForm.type': 'Commit-Typ',
  'git.commitForm.ticket': 'Ticket',
  'git.commitForm.messageLabel': 'Commit-Nachricht',
  'git.commitForm.message': 'Nachricht',
  'git.commitForm.detached': 'Kein Zweig ausgecheckt: Der Commit gehört zu keinem Zweig.',
  'git.commitForm.hintCommitting': 'Der Commit läuft …',
  'git.commitForm.hintSyncing': 'Ein Push oder Pull läuft noch.',
  'git.commitForm.hintNoFiles': 'Wähle mindestens eine Datei aus.',
  'git.commitForm.hintNoMessage': 'Schreib eine Nachricht.',
  'git.commitForm.hintNothingToPush': 'Kein Zweig ausgecheckt: Es gibt nichts zu pushen.',
  'git.commitForm.hintCreates': 'Committet und legt den Zweig danach auf dem Server an.',
  'git.commitForm.creating': 'Wird angelegt …',
  'git.commitForm.pushing': 'Push läuft …',
  'git.commitForm.committing': 'Commit läuft …',
  'git.commitForm.commit': 'Commit',
  'git.commitForm.commitSelected': 'Commit ({checked} von {count})',
  'git.commitForm.partlyStaged': {
    one: '{list} ist teilweise vorgemerkt: Committet wird nur der vorgemerkte Stand, der Rest bleibt in der Datei.',
    other:
      '{list} sind teilweise vorgemerkt: Committet wird nur der vorgemerkte Stand, der Rest bleibt in den Dateien.',
  },
  'git.commitForm.commitAndCreate': 'Commit und auf dem Server anlegen',
  'git.commitForm.commitAndPush': 'Commit und Push',

  // --- The result of a commit ---------------------------------------------------------------
  'git.commit.activity.merge':
    'Gerade läuft ein Merge. Dabei lassen sich keine einzelnen Dateien committen. Löse die Konflikte und markiere die Dateien im Menü der Änderungsliste als gelöst, dann schließt „git commit“ im Terminal den Merge ab. Oder brich ihn mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.commit.activity.rebase':
    'Gerade läuft ein Rebase. Löse die Konflikte, markiere die Dateien im Menü der Änderungsliste als gelöst und führe ihn im Terminal mit „git rebase --continue“ zu Ende. Oder brich ihn mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.commit.activity.cherryPick':
    'Gerade läuft ein Cherry-Pick. Löse die Konflikte, markiere die Dateien im Menü der Änderungsliste als gelöst und führe ihn im Terminal mit „git cherry-pick --continue“ zu Ende. Oder brich ihn mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.commit.activity.revert':
    'Gerade läuft ein Revert. Löse die Konflikte, markiere die Dateien im Menü der Änderungsliste als gelöst und führe ihn im Terminal mit „git revert --continue“ zu Ende. Oder brich ihn mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.commit.activity.am':
    'Gerade läuft „git am“. Löse die Konflikte, markiere die Dateien im Menü der Änderungsliste als gelöst und führe es im Terminal mit „git am --continue“ zu Ende. Oder brich es mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.commit.emptyMessage': 'Schreib zuerst eine Nachricht für den Commit.',
  'git.commit.nothingChecked': 'Wähle mindestens eine Datei für den Commit aus.',
  'git.commit.nothingToCommit':
    'Die ausgewählten Dateien unterscheiden sich nicht vom letzten Commit. Es wurde nichts committet.',
  'git.commit.conflicts':
    'Es gibt noch ungelöste Konflikte. Löse sie in den Dateien und markiere jede im Menü der Änderungsliste als gelöst, dann lässt sich committen.',
  'git.commit.headMoved':
    'Der Zweig hat sich inzwischen geändert. Es wurde nichts committet. Sieh dir den Stand an und committe dann erneut.',
  'git.commit.cancelled': 'Der Commit wurde abgebrochen. Deine Nachricht bleibt erhalten.',
  'git.commit.unavailable':
    'Das Repository ist gerade nicht erreichbar. Es wurde nichts committet.',
  'git.commit.changed': {
    one: '{list} hat sich inzwischen geändert. Es wurde nichts committet. Prüfe die Auswahl und committe dann erneut.',
    other:
      '{list} haben sich inzwischen geändert. Es wurde nichts committet. Prüfe die Auswahl und committe dann erneut.',
  },
  'git.commit.locked':
    'Ein anderer Git-Vorgang hält dieses Repository gerade gesperrt. Läuft keiner mehr, lösche die Datei {file} und versuche es erneut.',
  'git.commit.failed': 'Der Commit ist nicht zustande gekommen. Deine Nachricht bleibt erhalten.',
  'git.commit.failedSilent':
    'Der Commit ist nicht zustande gekommen, und git hat dazu nichts gesagt. Meist hat ein Hook ihn abgelehnt. Deine Nachricht bleibt erhalten.',
  'git.commit.created': 'Commit {id} erstellt.',
  'git.commit.createdPlain': 'Commit erstellt.',
  'git.commit.keptOnDisk': {
    one: '{list} ist jetzt aus dem Repository entfernt, liegt aber weiter im Ordner.',
    other: '{list} sind jetzt aus dem Repository entfernt, liegen aber weiter im Ordner.',
  },
  'git.commit.partlyStaged': {
    one: '{list} war teilweise vorgemerkt: Im Commit ist nur der vorgemerkte Stand, der Rest steht weiter als Änderung in der Datei.',
    other:
      '{list} waren teilweise vorgemerkt: Im Commit ist nur der vorgemerkte Stand, der Rest steht weiter als Änderung in den Dateien.',
  },
  'git.commit.addedByHooks': 'Ein Hook hat zusätzlich in den Commit genommen: {list}.',
  'git.commit.indexProblem':
    'Der Commit ist da, aber der Index konnte nicht nachgezogen werden. Sieh im Terminal nach.\n{problem}',

  // --- Conflicts ----------------------------------------------------------------------------
  'git.conflicts.banner': '„{what}“ ist noch nicht abgeschlossen.',
  'git.conflicts.markResolved': 'Als gelöst markieren',
  'git.conflicts.gone': '„{name}“ hat keine Änderungen mehr.',
  'git.conflicts.notConflicted': '„{name}“ hat keinen Konflikt mehr.',
  'git.conflicts.unavailable': 'Das Repository ist gerade nicht erreichbar. Nichts wurde geändert.',
  'git.conflicts.resolveFailed': '„{name}“ ließ sich nicht als gelöst markieren.',
  'git.conflicts.nothing': 'Es läuft nichts, was sich abbrechen ließe.',
  'git.conflicts.changed': 'Es läuft jetzt „{what}“, nicht mehr das, was du gesehen hast. Nichts wurde abgebrochen.',
  'git.conflicts.abortFailed': 'Das Abbrechen hat nicht geklappt. Alles ist noch, wie es war.',

  // --- Push and pull ------------------------------------------------------------------------
  'git.sync.runningAnnounce': '{name} läuft.',
  'git.sync.push': 'Push',
  'git.sync.pull': 'Pull',
  'git.sync.group': 'Pull und Push',
  'git.sync.activity.merge':
    'Ein Merge ist noch nicht abgeschlossen. Schließe ihn im Terminal ab („git commit“) oder brich ihn mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.sync.activity.rebase':
    'Ein Rebase ist noch nicht abgeschlossen. Führe ihn im Terminal mit „git rebase --continue“ zu Ende oder brich ihn mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.sync.activity.cherryPick':
    'Ein Cherry-Pick ist noch nicht abgeschlossen. Führe ihn im Terminal mit „git cherry-pick --continue“ zu Ende oder brich ihn mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.sync.activity.revert':
    'Ein Revert ist noch nicht abgeschlossen. Führe ihn im Terminal mit „git revert --continue“ zu Ende oder brich ihn mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.sync.activity.am':
    '„git am“ ist noch nicht abgeschlossen. Führe es im Terminal mit „git am --continue“ zu Ende oder brich es mit dem Knopf im Bereich „Änderungen“ ab.',
  'git.sync.branchThis': 'Dieser Zweig',
  'git.sync.branchNamed': 'Der Zweig „{branch}“',
  'git.sync.branchPlaceholder': '<Zweig>',
  'git.sync.notice.created': 'Der Zweig ist jetzt auf dem Server.',
  'git.sync.notice.pushed': 'Push abgeschlossen.',
  'git.sync.notice.nothingToPush': 'Es gab nichts zu pushen.',
  'git.sync.notice.pulled': 'Pull abgeschlossen.',
  'git.sync.notice.upToDate': 'Schon auf dem neuesten Stand.',
  'git.sync.cancelled': '{name} wurde abgebrochen.',
  'git.sync.cancelledHalfway': '{name} wurde abgebrochen, nachdem er schon begonnen hatte, die Dateien zu ändern.',
  'git.sync.left.rebase': 'Der Rebase',
  'git.sync.left.merge': 'Der Merge',
  'git.sync.left.other': 'Der Vorgang',
  'git.sync.left.undone':
    '{what} wurde zurückgenommen: Der Zweig und deine Dateien sind wie vorher.',
  'git.sync.left.open':
    '{what} läuft noch und konnte nicht zurückgenommen werden. „Abbrechen“ im Bereich „Änderungen“ versucht es noch einmal und bringt deine Änderungen zurück.',
  'git.sync.left.stash':
    'Deine Änderungen, die der Pull geparkt hat, liegen noch im Stash. Im Terminal holt „git stash pop“ sie zurück.',
  'git.sync.cancel': 'Abbrechen',
  'git.sync.cancelLabel': 'Abbrechen: {name}',
  'git.sync.lastSync': 'Zuletzt abgeglichen um {time}.',
  'git.sync.neverSynced': 'Seit dem Start noch nicht abgeglichen.',
  'git.sync.fetchFailed':
    'Der letzte Abgleich mit dem Server ist fehlgeschlagen. Ob noch etwas zu holen ist, weiß Endurance nicht.',
  'git.sync.clickPulls': 'Ein Klick holt neue Commits.',
  'git.sync.unavailable': 'Das Repository ist gerade nicht erreichbar. {name} wurde nicht gestartet.',
  'git.sync.headMoved':
    'Der Zweig hat sich inzwischen geändert. {name} wurde nicht gestartet. Sieh dir den Stand an und versuche es dann erneut.',
  'git.sync.detachedPush':
    'Es ist kein Zweig ausgecheckt, darum gibt es nichts zu pushen. Wechsle zuerst auf einen Zweig.',
  'git.sync.detachedPull':
    'Es ist kein Zweig ausgecheckt, darum gibt es nichts zu pullen. Wechsle zuerst auf einen Zweig.',
  'git.sync.rejected':
    'Der Server hat den Push abgelehnt: Dort liegen Commits, die dir fehlen. Hole sie zuerst mit „Pull“ und pushe danach erneut.',
  'git.sync.rejectedCreated':
    'Auf dem Server gibt es schon einen Zweig mit anderem Inhalt als deinem. Hole ihn im Terminal zu dir (zum Beispiel mit „git pull --rebase origin {target}“) oder gib deinem Zweig einen anderen Namen.',
  'git.sync.rejectedCreatedNamed':
    'Auf dem Server gibt es schon einen Zweig „{branch}“ mit anderem Inhalt als deinem. Hole ihn im Terminal zu dir (zum Beispiel mit „git pull --rebase origin {target}“) oder gib deinem Zweig einen anderen Namen.',
  'git.sync.refused':
    'Der Server hat den Push abgelehnt, zum Beispiel wegen einer Regel für diesen Zweig oder eines Hooks auf dem Server. Was er dazu sagt, steht unten.',
  'git.sync.noUpstream':
    '{subject} hat noch kein Gegenstück auf dem Server. Lege es mit „Auf dem Server anlegen“ an.',
  'git.sync.noRemote':
    'Dieses Projekt kennt noch keinen Server, auf den der Zweig gehen könnte. Richte einen im Terminal ein, zum Beispiel mit „git remote add origin <Adresse>“.',
  'git.sync.conflict':
    'Beim Pull ist ein Konflikt entstanden. Die Dateien mit Konflikt stehen im Bereich „Änderungen“. {how}',
  'git.sync.conflictSolve':
    'Löse sie dort und markiere sie im Menü der Änderungsliste als gelöst.',
  'git.sync.stashConflict':
    'Der Pull ist durch, aber deine nicht committeten Änderungen passen nicht auf den neuen Stand. Sie liegen sicher im Stash, und die betroffenen Dateien enthalten jetzt Konfliktmarkierungen. Löse sie im Terminal; der Stash bleibt, bis du ihn mit „git stash drop“ löschst.',
  'git.sync.authentication':
    'Der Server verlangt eine Anmeldung, und Endurance kann sie nicht abfragen. Melde dich einmal im Terminal an (zum Beispiel mit „git fetch“) oder hinterlege den Schlüssel im ssh-agent beziehungsweise das Passwort im {store}. Danach klappt es hier.',
  'git.sync.network':
    'Der Server ist nicht erreichbar. Prüfe die Verbindung und versuche {name} dann erneut.',
  'git.sync.otherSilent': '{name} ist fehlgeschlagen, und git hat dazu nichts gesagt.',
  'git.sync.other': '{name} ist fehlgeschlagen.',
  'git.sync.pushFailedAfterCommit': 'Der Commit ist da, aber der Push hat nicht geklappt. {text}',
  'git.sync.pushFailedAfterCommitId':
    'Der Commit {id} ist da, aber der Push hat nicht geklappt. {text}',
  'git.sync.pullNoUpstream': 'Pull: Dieser Zweig hat kein Gegenstück auf dem Server',
  'git.sync.pullGone': 'Pull: {upstream} gibt es nicht mehr',
  'git.sync.pullNothing': 'Pull: nichts von {upstream} zu holen',
  'git.sync.pullCommits': {
    one: 'Pull: {count} Commit von {upstream} zu holen',
    other: 'Pull: {count} Commits von {upstream} zu holen',
  },
  'git.sync.pushNoUpstream':
    'Dieser Zweig hat noch kein Gegenstück auf dem Server. Ein Klick pusht ihn dorthin, danach folgt er dem Zweig auf dem Server',
  'git.sync.pushGone': 'Push: {upstream} gibt es nicht mehr',
  'git.sync.pushNothing': 'Push: nichts nach {upstream} zu senden',
  'git.sync.pushCommits': {
    one: 'Push: {count} Commit nach {upstream} zu senden',
    other: 'Push: {count} Commits nach {upstream} zu senden',
  },

  // --- The chips of the status bar ----------------------------------------------------------
  'git.chip.pulling': 'Pull …',
  'git.chip.behind': '{count} zum Holen',
  'git.chip.pushing': 'Push …',
  'git.chip.creating': 'Wird angelegt …',
  'git.chip.create': 'Auf dem Server anlegen',
  'git.chip.push': 'Push',
  'git.chip.ahead': '{count} zum Senden',
  'git.chip.synced': 'Synchron',
  'git.chip.unsure': 'Stand unklar',

  // --- The comparison -----------------------------------------------------------------------
  'git.diff.label': 'Vergleich',
  'git.diff.open': 'Datei öffnen',
  'git.diff.openHint': 'Die Datei im Editor öffnen',
  'git.diff.openHintMissing': 'Diese Datei gibt es nicht auf der Platte',
  'git.diff.unsaved':
    'Im Editor gibt es ungespeicherte Änderungen an dieser Datei. Verglichen wird nur, was gespeichert ist.',
  'git.diff.coarse':
    'Es unterscheiden sich so viele einzelne Stellen, dass sie als ein Block markiert sind.',
  'git.diff.before': 'Vorher',
  'git.diff.after': 'Nachher',
  'git.diff.unchangedLines': '$ unveränderte Zeilen',
  'git.diff.sideLabel': '{side}: {version}',
  'git.diff.expand': 'Alle Zeilen zeigen',
  'git.diff.expandHint': 'Auch die unveränderten Zeilen zeigen',
  'git.diff.next': 'Nächste Änderung',
  'git.diff.nextHint': 'Zur nächsten Änderung springen ({shortcut})',
  'git.diff.previous': 'Vorige Änderung',
  'git.diff.previousHint': 'Zur vorigen Änderung springen ({shortcut})',
  'git.diff.lineOne': 'Zeile {line}',
  'git.diff.lineRange': 'Zeilen {from}–{to}',
  'git.diff.announce.changed': 'Änderung {index} von {total}: {lines} geändert',
  'git.diff.announce.added': 'Änderung {index} von {total}: {lines} hinzugefügt',
  'git.diff.announce.removed': 'Änderung {index} von {total}: {lines} entfernt, nur im Vorher',
  'git.diff.unreadable': 'Der Vergleich konnte nicht gelesen werden.',
  'git.diff.lastCommit': 'Letzter Commit',
  'git.diff.onDisk': 'Auf der Platte',
  'git.diff.inEditor': 'Im Editor',
  'git.diff.unsavedClosed': 'Die Datei ist im Editor nicht mehr geöffnet.',
  'git.diff.beforeCommit': 'Vor Commit {commit}',
  'git.diff.atCommit': 'Commit {commit}',
  'git.diff.sideMissing': '{title}: gibt es nicht',
  'git.diff.sideDeleted': '{title}: gelöscht',
  'git.diff.loading': 'Vergleich wird geladen …',
  'git.diff.unchangedByCommit': 'Dieser Commit hat die Datei nicht geändert.',
  'git.diff.unchangedNow':
    'Hier gibt es keine Änderung mehr, zum Beispiel nach einem Commit oder Verwerfen.',
  'git.diff.failed': 'Der Vergleich ist nicht möglich.\n{detail}',
  'git.diff.neither': 'Diese Datei gibt es weder im letzten Commit noch auf der Platte.',
  'git.diff.sameRenamed': 'Kein Unterschied im Inhalt. Die Datei wurde umbenannt.',
  'git.diff.same': 'Kein Unterschied im Inhalt.',
  'git.diff.empty': 'Die Datei ist leer.',
  'git.diff.refusal.binary': 'Das ist eine Binärdatei. Endurance vergleicht nur Text.',
  'git.diff.refusal.notUtf8':
    'Eine der beiden Fassungen ist nicht in UTF-8 gespeichert. Endurance zeigt sie nicht, damit nichts verfälscht erscheint.',
  'git.diff.refusal.tooLarge':
    'Diese Datei ist zu groß für den Vergleich: Eine Fassung hat mehr als {megabytes} MB oder mehr als {lines} Zeilen.',
  'git.diff.refusal.lfs': 'Diese Datei liegt in Git LFS. Endurance vergleicht ihren Inhalt nicht.',
  'git.diff.refusal.submodule':
    'Das ist ein Untermodul. Endurance vergleicht seinen Inhalt nicht.',
  'git.diff.refusal.nested':
    'Dieser Ordner ist ein eigenes Git-Repository. Sein Inhalt wird hier nicht verglichen.',
  'git.diff.refusal.notAFile': 'Das ist keine normale Datei.',
  'git.diff.refusal.noAccess':
    'Kein Zugriff auf diese Datei: Sie ist nicht lesbar oder liegt außerhalb des Projekts.',
  'git.diff.lineEnding.mixed': 'gemischt',
  'git.diff.note.conflict':
    'Ungelöster Konflikt. Links steht der letzte Commit, rechts die Datei, wie sie jetzt auf der Platte liegt.',
  'git.diff.note.lineEndings': 'Zeilenenden: vorher {before}, nachher {after}.',
  'git.diff.note.bomAdded':
    'Am Anfang der Datei steht jetzt eine Byte-Reihenfolge-Markierung (BOM).',
  'git.diff.note.bomRemoved': 'Die Byte-Reihenfolge-Markierung (BOM) am Anfang der Datei ist weg.',
  'git.diff.note.executable': 'Die Datei ist jetzt ausführbar.',
  'git.diff.note.notExecutable': 'Die Datei ist nicht mehr ausführbar.',
  'git.diff.note.link': 'Symbolischer Verweis: Verglichen wird, wohin er zeigt.',
  'git.diff.note.merge': 'Merge-Commit: verglichen mit seinem ersten Vorgänger.',
  'git.diff.note.firstCommit': 'Der erste Commit: Davor gab es nichts.',

  // --- The history --------------------------------------------------------------------------
  'git.log.title': 'Git-Verlauf',
  'git.log.noProject': 'Noch kein Projekt.',
  'git.log.noBranch': 'Kein Zweig',
  'git.log.headerEmpty': '{branch} · noch ohne Commit',
  'git.log.failed': 'Der Verlauf konnte nicht gelesen werden.',
  'git.log.noCommits': 'Noch keine Commits.',
  'git.log.noCommitsOnBranch': 'Auf „{branch}“ gibt es noch keine Commits.',
  'git.log.loadingMore': 'Weitere Commits werden gelesen …',
  'git.log.moreFailed': 'Weitere Commits konnten nicht gelesen werden.',
  'git.log.commits': 'Commits',
  'git.log.merge': 'Merge',
  'git.log.unreadable': 'Der Verlauf konnte nicht gelesen werden.',
  'git.log.movedOn': 'Der Verlauf hat sich inzwischen geändert.',
  'git.log.commitUnreadable': 'Der Commit konnte nicht gelesen werden.',
  'git.log.justNow': 'gerade eben',
  'git.log.noSubject': '(ohne Beschreibung)',
  'git.log.notPushed': 'noch nicht gepusht',
  'git.log.pushed': 'gepusht',
  'git.log.mergeCommit': 'Merge-Commit',
  'git.log.headerDetached': 'Kein Zweig · {id}',
  'git.log.headerNoUpstream': '{branch} · ohne Gegenstück',
  'git.log.headerUpstreamGone': '{branch} · {upstream} fehlt',
  'git.log.headerNothingAhead': '{branch} · nichts voraus',
  'git.log.headerAhead': '{branch} · {ahead} voraus',
  'git.log.pushedUnknown': 'Ob Commits gepusht sind, lässt sich nicht sagen.',
  'git.log.noteDetached': 'Kein Zweig ausgecheckt. {unknown}',
  'git.log.noteNoUpstream': 'Dieser Zweig hat kein Gegenstück auf dem Server. {unknown}',
  'git.log.noteUpstreamGone': '{upstream} gibt es nicht mehr. {unknown}',
  'git.log.noteFilledDots': 'Gefüllte Punkte sind noch nicht gepusht.',
  'git.log.noteTooMany':
    'So viele Commits sind noch nicht gepusht, dass sie nicht einzeln markiert werden.',
  'git.ref.tag': 'Tag {name}',
  'git.ref.remote': 'Zweig {name} auf dem Server',
  'git.ref.detached': 'HEAD ohne Zweig',
  'git.ref.currentBranch': 'Aktueller Zweig {name}',
  'git.ref.branch': 'Zweig {name}',

  // --- The files of a commit ----------------------------------------------------------------
  'git.logDetail.label': 'Änderungen des Commits',
  'git.logDetail.refs': 'Refs des Commits',
  'git.logDetail.message': 'Commit-Nachricht',
  'git.logDetail.files': 'Geänderte Dateien des Commits',
  'git.logDetail.copy': 'Kopieren',
  'git.logDetail.copyId': 'Commit-ID {id} kopieren',
  'git.logDetail.copied': 'Commit-ID {id} kopiert.',
  'git.logDetail.copyFailed': 'Die Commit-ID konnte nicht kopiert werden.',
  'git.logDetail.close':'Änderungen des Commits schließen',
  'git.logDetail.missing': 'Diesen Commit gibt es nicht mehr.',
  'git.logDetail.failed': 'Der Commit konnte nicht gelesen werden.',
  'git.logDetail.noFiles': 'Dieser Commit ändert keine Dateien.',
  'git.logDetail.noFilesHere': 'Dieser Commit ändert keine Dateien in diesem Projekt.',
  'git.logDetail.first': 'Erster Commit.',
  'git.logDetail.merge': 'Merge-Commit: Die Dateien sind gegenüber dem ersten Vorgänger verglichen.',
  'git.logDetail.parentMissing':
    'Der Vorgänger dieses Commits fehlt in diesem Repository, etwa in einem flachen Klon. Die Dateien lassen sich nicht auflisten.',
  'git.logDetail.outside': {
    one: 'Eine Datei liegt außerhalb dieses Projektordners und wird nicht gezeigt.',
    other: '{count} Dateien liegen außerhalb dieses Projektordners und wird nicht gezeigt.',
  },
  'git.logDetail.truncated': 'Nur die ersten {count} Dateien werden angezeigt.',

  // --- Blame --------------------------------------------------------------------------------
  'git.blame.show': 'Blame anzeigen',
  'git.blame.hide': 'Blame ausblenden',
  'git.blame.label': 'Blame: {author}, {time}, Commit {id}: {summary}',

  // --- The window "Zweige und Kopien" -------------------------------------------------------
  'git.worktree.title': 'Zweige und Kopien',
  'git.worktree.heading': 'Kopien (Worktrees)',
  'git.worktree.branches': 'Zweige',
  'git.worktree.loading': 'Kopien werden geladen …',
  'git.worktree.listFailed': 'Die Kopien konnten nicht gelesen werden.',
  'git.worktree.subtitle': '{copies} · {total}',
  'git.worktree.noCopies': 'keine weiteren Kopien',
  'git.worktree.copies': { one: '{count} Kopie', other: '{count} Kopien' },
  'git.worktree.moreCopies': '{count} weitere Kopien',
  'git.worktree.groupClaude': '{count} Kopien von Claude Code',
  'git.worktree.groupOther': '{count} weitere Kopien in {folder}',
  'git.worktree.changesUnknown': 'Änderungen unbekannt',
  'git.worktree.noChanges': 'keine Änderungen',
  'git.worktree.changes': { one: '{count} Änderung', other: '{count} Änderungen' },
  'git.worktree.blockedMissing': 'Der Ordner ist nicht mehr da.',
  'git.worktree.blockedLocked': 'Die Kopie ist gesperrt (git worktree lock).',
  'git.worktree.blockedOpen': 'Sie ist noch als Projekt-Tab offen.',
  'git.worktree.blockedSession': 'Eine Claude-Sitzung arbeitet noch darin.',
  'git.worktree.projectFolder': 'Projektordner',
  'git.worktree.mainFolder': 'Hauptordner',
  'git.worktree.noBranch': 'auf keinem Zweig',
  'git.worktree.here': 'hier geöffnet',
  'git.worktree.locked': 'gesperrt',
  'git.worktree.lockedCount': '{count} gesperrt',
  'git.worktree.folderMissing': 'Ordner fehlt',
  'git.worktree.foreign': 'nicht von Endurance angelegt',
  'git.worktree.foreignGroup': '{where} · nicht von Endurance angelegt',
  'git.worktree.collapse': 'Zusammenfassen',
  'git.worktree.expand': 'Einzeln zeigen',
  'git.worktree.actions': 'Aktionen',
  'git.worktree.openAsProject': 'Als Projekt öffnen',
  'git.worktree.reveal': 'Im {fileManager} zeigen',
  'git.worktree.remove': 'Entfernen …',
  'git.worktree.unmeasured': ', ohne {count} nicht gemessene',
  'git.worktree.inMain': 'im Hauptordner',
  'git.worktree.inCopy': 'in Kopie „{name}“',
  'git.worktree.onlyCopies': 'Nur Kopien, die Endurance angelegt hat, lassen sich hier entfernen.',
  'git.worktree.newBranch': 'Neuer Zweig …',
  'git.worktree.newCopy': 'Neue Claude-Sitzung in Kopie …',
  'git.worktree.remeasure': 'Neu messen',
  'git.worktree.measuredAt': 'Größen gemessen {age}',
  'git.worktree.openFailed': 'Die Kopie konnte nicht als Projekt geöffnet werden.',
  'git.worktree.revealFailed': 'Der Ordner konnte nicht im {fileManager} gezeigt werden.',
  'git.worktree.removeFailed': 'Die Kopie konnte nicht entfernt werden.',
  // What a removal says: the folder is in the Trash, and what became of the branch (IDE-194).
  'git.worktree.removed': 'Kopie „{name}“ liegt im Papierkorb.',
  'git.worktree.removedBranchDeleted':
    'Kopie „{name}“ liegt im Papierkorb. Zweig {branch} ist gelöscht.',
  'git.worktree.removedBranchStays': 'Kopie „{name}“ liegt im Papierkorb. Zweig {branch} bleibt.',

  // --- Disk space ---------------------------------------------------------------------------
  'git.size.pending': 'wird gemessen …',
  'git.size.missing': 'nicht gefunden',
  'git.size.timeout': 'zu langsam',
  'git.size.unavailable': 'du fehlt',
  'git.size.unverified': 'nicht geprüft',
  'git.size.total': '{size} belegt',
  'git.size.totalWithout': {
    one: '{size} belegt (ohne {count} Kopie)',
    other: '{size} belegt (ohne {count} Kopien)',
  },
  'git.size.ageJustNow': 'gerade eben',
  'git.size.ageMinutes': 'vor {count} Min.',
  'git.size.ageHours': 'vor {count} Std.',
  'git.size.ageDays': 'vor {count} Tg.',

  // --- Main process: what git did not say itself ---------------------------------------------
  'git.main.noRepository': 'Hier gibt es kein Git-Repository.',
  'git.main.timeout': 'git hat nicht rechtzeitig geantwortet.',
  'git.main.tooLarge': 'git hat mehr ausgegeben, als Endurance verarbeitet.',
  'git.main.exited': 'git ist mit einem Fehler beendet worden.',
  'git.main.killed': 'git wurde von außen beendet, etwa weil dem System der Speicher ausging.',
  'git.main.folderMismatch': 'Das Arbeitsverzeichnis des Repositorys passt nicht zum Projektordner.',
  'git.main.projectUnreachable': 'Der Projektordner ist nicht erreichbar.',
  'git.main.headUnreadable': 'HEAD konnte nicht gelesen werden.',
  'git.main.discardCancelled': 'Der Vorgang wurde abgebrochen.',
  'git.main.indexCancelled': 'Der Vorgang wurde abgebrochen, bevor der Index nachgezogen war.',
  'git.main.indexNotReplaced': 'Der Index konnte nicht ersetzt werden.',
  'git.main.gitignoreNotFile': 'Die .gitignore ist keine normale Datei.',
  'git.main.commitMissing': 'Diesen Commit gibt es nicht.',
  'git.main.commitGone': 'Dieser Commit ist nicht mehr da.',
  'git.main.objectMissing': 'Git hat ein Objekt dieses Commits nicht, etwa in einem Teil-Klon.',
  'git.main.commitTooBig': 'Dieser Commit hat zu viele Änderungen, um sie aufzulisten.',
  'git.main.parentMissing':
    'Der Vorgänger dieses Commits fehlt in diesem Repository, etwa in einem flachen Klon.',

  // The name of a new branch.
  'git.main.branch.empty': 'Bitte gib einen Namen ein.',
  'git.main.branch.dash': 'Zweignamen dürfen nicht mit „-“ beginnen.',
  'git.main.branch.control': 'Der Name enthält Zeichen, die nicht erlaubt sind.',
  'git.main.branch.impossible': 'Dieser Name ist nicht möglich.',
  'git.main.branch.unchecked': 'git konnte den Namen nicht prüfen.',
  'git.main.branch.invalid':
    'Das ist kein gültiger Zweigname. Nicht erlaubt sind unter anderem Leerzeichen, „..“, „~“, „^“, „:“, „?“, „*“, „[“, „\\“ und ein Punkt oder „.lock“ am Ende.',

  // The copies (worktrees) of a repository.
  'git.main.worktree.noRepository': 'Das Projekt hat kein Git-Repository.',
  'git.main.worktree.notListed': 'Diese Kopie gehört nicht (mehr) zum Repository des Projekts.',
  'git.main.worktree.alreadyOpen': 'In dieser Kopie ist das Projekt schon geöffnet.',
  'git.main.worktree.folderGone': 'Der Ordner {folder} ist nicht mehr da.',
  'git.main.worktree.notOpened': 'Der Ordner {folder} ließ sich nicht öffnen.',
  'git.main.worktree.notVerified':
    'Der Ordner {folder} steht in den Git-Daten des Projekts, verweist aber nicht auf dieses Repository zurück. Öffne ihn über „Ordner öffnen“, wenn du ihn meinst.',

  // Merging the branch of a session's copy back (IDE-194).
  'git.main.copyMerge.noRepository': 'Das Projekt hat kein Git-Repository.',
  'git.main.copyMerge.unknownCopy': 'Die Kopie „{name}“ gehört nicht zu diesem Projekt.',
  'git.main.copyMerge.noTarget':
    'Von welchem Zweig die Kopie „{name}“ abgezweigt wurde, ist nicht festgehalten. Merge ihren Zweig im Terminal.',
  'git.main.copyMerge.inProgress':
    'Im Projekt läuft gerade ein Merge, ein Rebase oder Ähnliches. Beende es zuerst, in der Änderungsliste oder im Terminal.',
  'git.main.copyMerge.wrongBranch':
    'Im Projekt ist nicht „{target}“ ausgecheckt. Wechsle dorthin, um „{branch}“ zu mergen.',
  'git.main.copyMerge.alreadyMerged': 'Der Zweig „{branch}“ ist schon in „{target}“.',
  'git.main.copyMerge.branchGone': 'Der Zweig „{branch}“ oder „{target}“ ist nicht mehr da.',
  'git.main.copyMerge.failed':
    'git hat den Merge von „{branch}“ in „{target}“ abgelehnt, es wurde nichts verändert.\n{detail}',
  'git.main.copyMerge.unavailable': 'Das Projekt ist gerade nicht erreichbar.',

  // The question before something is discarded (native dialog).
  'git.main.discard.confirm': 'Verwerfen',
  'git.main.discard.cancel': 'Abbrechen',
  'git.main.discard.restore.title': 'Änderungen an „{name}“ verwerfen?',
  'git.main.discard.restore.detail':
    '{path}\n\nDie Datei, wie sie jetzt ist, kommt in den Papierkorb und lässt sich von dort zurückholen. Dann wird sie auf den Stand des letzten Commits zurückgesetzt. Was nur vorgemerkt war, geht verloren, und das lässt sich nicht rückgängig machen.',
  'git.main.discard.undelete.title': 'Löschen von „{name}“ verwerfen?',
  'git.main.discard.undelete.detail':
    '{path}\n\nDie Datei wird aus dem letzten Commit wiederhergestellt. Vorgemerkte Änderungen an ihr gehen verloren.',
  'git.main.discard.replace.title': 'Änderungen an „{name}“ verwerfen?',
  'git.main.discard.replace.detail':
    '{path}\n\nDie Datei, die jetzt dort liegt, kommt in den Papierkorb. Dann wird der Stand des letzten Commits wiederhergestellt.',
  'git.main.discard.trash.title': 'Neue Datei „{name}“ verwerfen?',
  'git.main.discard.trash.detail':
    '{path}\n\nDie Datei kommt in den Papierkorb und lässt sich von dort zurückholen.',
  'git.main.discard.unstage.title': 'Vormerkung von „{name}“ verwerfen?',
  'git.main.discard.unstage.detail':
    '{path}\n\nDie Datei wurde vorgemerkt und danach gelöscht. Der vorgemerkte Inhalt wird verworfen. Das lässt sich nicht rückgängig machen.',
  'git.main.discard.rename.title': 'Umbenennung zu „{name}“ verwerfen?',
  'git.main.discard.rename.detail':
    '{originalPath} → {path}\n\n„{originalPath}“ wird aus dem letzten Commit wiederhergestellt. Was unter dem neuen Namen liegt, kommt mit allen Änderungen in den Papierkorb.',

  // Discarding a folder or a selection: one question for all of it (native dialog).
  'git.main.discardMany.title': { one: '{count} Datei verwerfen?', other: '{count} Dateien verwerfen?' },
  'git.main.discardMany.more': 'und {count} weitere',
  'git.main.discardMany.trashed': {
    one: 'Der geänderte Inhalt von {count} Datei kommt in den Papierkorb und lässt sich von dort zurückholen.',
    other:
      'Der geänderte Inhalt von {count} Dateien kommt in den Papierkorb und lässt sich von dort zurückholen.',
  },
  'git.main.discardMany.lost': {
    one: 'Bei {count} Datei geht ein Stand verloren, den der Papierkorb nicht aufnimmt (etwa eine Vormerkung ohne Datei).',
    other:
      'Bei {count} Dateien geht ein Stand verloren, den der Papierkorb nicht aufnimmt (etwa eine Vormerkung ohne Datei).',
  },

  // Conflicts: marking a file as resolved, and ending a merge or rebase (native dialog).
  'git.main.activity.merge': 'Merge',
  'git.main.activity.rebase': 'Rebase',
  'git.main.activity.cherryPick': 'Cherry-Pick',
  'git.main.activity.revert': 'Revert',
  'git.main.activity.am': 'git am',
  'git.main.conflict.resolve.title': '„{name}“ als gelöst markieren?',
  'git.main.conflict.resolve.detail':
    '{path}\n\nIn der Datei stehen noch Konfliktmarkierungen (<<<<<<<, =======, >>>>>>>). Markierst du sie als gelöst, kommen sie so in den nächsten Commit.',
  'git.main.conflict.resolve.confirm': 'Trotzdem als gelöst markieren',
  'git.main.conflict.resolve.cancel': 'Abbrechen',
  'git.main.conflict.abort.title': '„{what}“ abbrechen?',
  'git.main.conflict.abort.detail':
    'Alles, was „{what}“ bisher gemacht hat, geht verloren, auch die Konflikte, die du schon gelöst hast. Der Zweig ist danach wieder so, wie er vor „{what}“ war; Änderungen, die dabei geparkt wurden, kommen zurück. Das lässt sich nicht rückgängig machen.',
  'git.main.conflict.abort.confirm': '„{what}“ abbrechen',
  'git.main.conflict.abort.keep': 'Weitermachen',
  'git.main.conflict.nothingToAbort': 'Es läuft nichts, was sich abbrechen ließe.',
  'git.main.conflict.abortChanged':
    'Es läuft jetzt etwas anderes als vorhin: „{what}“. Nichts wurde abgebrochen.',
} as const
