export interface TurnSpacerInput {
  viewportHeight: number
  topPadding: number
  bottomPadding: number
  turnContentHeight: number
}

/**
 * Reserves just enough trailing space under the live-sent turn so that scrolling the
 * user's prompt to the top of the viewport is reachable on multi-turn chats, while
 * shrinking smoothly to 0 as soon as the answer grows past the viewport height.
 */
export function computeTurnSpacerHeight({
  viewportHeight,
  topPadding,
  bottomPadding,
  turnContentHeight,
}: TurnSpacerInput): number {
  const usable = Math.max(0, viewportHeight - topPadding - bottomPadding)
  return Math.max(0, Math.ceil(usable - Math.max(0, turnContentHeight)))
}

export interface SendScrollInput {
  scrollHeight: number
  viewportHeight: number
  topPadding: number
  bottomPadding: number
  turnStart: number
  turnEnd: number
}

/**
 * Target scrollTop right after sending a prompt:
 * - When the newly sent turn (user question + loading box) fits within the viewport,
 *   aligns the question cleanly near the top (turnStart - topPadding) so the incoming
 *   answer expands naturally below it without any scroll jump.
 * - When the sent turn itself exceeds the viewport (e.g. tall reference photo in a half sheet),
 *   scrolls down enough to keep the loading indicator visible.
 */
export function computeSendScrollTop({
  scrollHeight,
  viewportHeight,
  topPadding,
  bottomPadding,
  turnStart,
  turnEnd,
}: SendScrollInput): number {
  const maxScroll = Math.max(0, scrollHeight - viewportHeight)
  const idealTop = Math.max(0, turnStart - topPadding)
  const minToShowEnd = Math.max(0, turnEnd + bottomPadding - viewportHeight)
  return Math.min(maxScroll, Math.max(idealTop, minToShowEnd))
}

export interface HistoryOpenScrollInput {
  scrollHeight: number
  viewportHeight: number
  topPadding: number
  /** Top offset of the last assistant message, if the session ends with an assistant reply. */
  lastAssistantTop: number | null
  /** Top offset of the user message immediately preceding the last assistant reply, if any. */
  lastUserTop: number | null
}

/**
 * Maximum fraction of the viewport a user question may occupy above the latest answer
 * when opening a historical session; taller questions (e.g. with reference photos) yield
 * to aligning directly to the start of the assistant answer.
 */
export const MAX_HISTORY_QUESTION_RATIO = 0.35

/**
 * Target scrollTop when opening an existing historical session:
 * - Shows the latest Q&A turn from its beginning rather than jumping past long answers
 *   and outfit cards to the very bottom.
 * - Naturally clamps to maxScroll (bottom) when the latest turn is short.
 * - Falls back to bottom when the session does not end with an assistant reply.
 */
export function computeHistoryOpenScrollTop({
  scrollHeight,
  viewportHeight,
  topPadding,
  lastAssistantTop,
  lastUserTop,
}: HistoryOpenScrollInput): number {
  const maxScroll = Math.max(0, scrollHeight - viewportHeight)
  if (lastAssistantTop === null) return maxScroll

  let anchorTop = lastAssistantTop
  if (lastUserTop !== null && lastUserTop <= lastAssistantTop) {
    const questionSpan = lastAssistantTop - lastUserTop
    if (questionSpan <= viewportHeight * MAX_HISTORY_QUESTION_RATIO) {
      anchorTop = lastUserTop
    }
  }
  return Math.min(maxScroll, Math.max(0, anchorTop - topPadding))
}
