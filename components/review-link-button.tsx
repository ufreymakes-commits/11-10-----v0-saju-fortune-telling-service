export const SAJUME_REVIEW_FORM_ID = 'GxoakQ'

/** "Submit the review" button. Opens the Tally form as a popup (same widget as the help button).
 *  Pass the same className as the neighbouring help button so they look alike. */
export function ReviewLinkButton({ className }: { className: string }) {
  return (
    <button
      type="button"
      data-tally-open={SAJUME_REVIEW_FORM_ID}
      data-tally-layout="modal"
      data-tally-emoji-text="💌"
      data-tally-emoji-animation="wave"
      className={className}
    >
      💌 Submit the review
    </button>
  )
}
