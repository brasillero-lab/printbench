import { message, type Message } from "@/shared/message"
import { errorMessage } from "../core/messageError"
import type { ChainParams, SofaPartKind, TrayParams } from "../core/params"
import { validateChain, validateTray } from "../core/validation"
import type { PreviewResult } from "../worker/client"
import type { PreviewTarget } from "../worker/protocol"

export interface PreviewSource {
  preview(target: PreviewTarget): Promise<PreviewResult | null>
  cancelQueuedPreview(): void
}

export interface PreviewCommit {
  kind: SofaPartKind
  result: PreviewResult
  /** The caller shows it only while it is still the current part and settings. */
  target: PreviewTarget
}

export interface PreviewCoordinatorCallbacks {
  onCommit: (commit: PreviewCommit) => void
  onError: (message: Message | string, target: PreviewTarget) => void
}

/** Every state change, invalid ones included, advances the generation, so a late reply for a superseded state never commits. */
export class PreviewCoordinator {
  private readonly source: PreviewSource
  private readonly callbacks: PreviewCoordinatorCallbacks
  private generation = 0
  private activeValid = false

  constructor(source: PreviewSource, callbacks: PreviewCoordinatorCallbacks) {
    this.source = source
    this.callbacks = callbacks
  }

  sync(state: { part: SofaPartKind; tray: TrayParams; chain: ChainParams }, target?: PreviewTarget): void {
    const token = ++this.generation
    const valid =
      state.part === "tray"
        ? validateTray(state.tray).length === 0
        : validateChain(state.chain).length === 0
    this.activeValid = valid
    if (!valid) {
      this.source.cancelQueuedPreview()
      return
    }
    this.dispatch(token, state.part, state.tray, state.chain, target)
  }

  invalidate(): void {
    this.generation++
    this.activeValid = false
    this.source.cancelQueuedPreview()
  }

  private dispatch(token: number, kind: SofaPartKind, tray: TrayParams, chain: ChainParams, given?: PreviewTarget): void {
    // Replies are matched by identity (App.tsx `sameRequest`).
    const target: PreviewTarget =
      given ?? (kind === "tray" ? { kind: "tray", params: tray } : { kind: "chain", params: chain })
    this.source
      .preview(target)
      .then((res) => {
        if (!res || !this.activeValid || token !== this.generation) return
        this.callbacks.onCommit({ kind, result: res, target })
      })
      .catch((err: unknown) => {
        if (!this.activeValid || token !== this.generation) return
        this.callbacks.onError(errorMessage(err, message("sofa.editor.previewFailed")), target)
      })
  }
}
