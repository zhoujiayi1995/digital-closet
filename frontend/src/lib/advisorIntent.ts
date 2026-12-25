export interface AdvisorAttachment {
  image_id: string
  thumb_url: string
  medium_url: string
}

/** What an entry point wants the advisor to start with. Empty means "just open it". */
export interface AdvisorIntent {
  item?: string
  prompt?: string
  attachment?: AdvisorAttachment
  session?: string
  openSessions?: boolean
}

/** Shape stored in the history entry, so the back button closes the sheet. */
export interface AdvisorLocationState {
  advisor?: AdvisorIntent
}

/** Maps links to the former /assistant page onto a sheet intent. */
export function advisorIntentFromParams(params: URLSearchParams): AdvisorIntent {
  const intent: AdvisorIntent = {}
  const item = params.get('item')
  const prompt = params.get('prompt')
  const session = params.get('session')
  const imageId = params.get('attachment')
  const thumb = params.get('attachment_thumb')
  if (item) intent.item = item
  if (prompt) intent.prompt = prompt
  if (session) intent.session = session
  if (imageId && thumb) {
    intent.attachment = {
      image_id: imageId,
      thumb_url: thumb,
      medium_url: params.get('attachment_medium') || thumb,
    }
  }
  return intent
}
