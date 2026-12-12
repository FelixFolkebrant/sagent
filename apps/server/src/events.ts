import type { WorkspaceEvent } from '../../../packages/contracts/index.js'

export class Events {
  private listeners = new Set<(event: WorkspaceEvent) => void>()

  emit = (event: WorkspaceEvent) => {
    for (const listener of this.listeners) listener(event)
  }

  changed = (scope: string, id?: string) => this.emit({ type: 'workspace.changed', scope, id })
  convo = (convoId: string) => this.emit({ type: 'convo.changed', convoId })

  subscribe(listener: (event: WorkspaceEvent) => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}
