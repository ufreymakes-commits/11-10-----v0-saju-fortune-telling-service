export const SAJUME_AMBASSADOR_FORM_ID = 'J1AMer'

/** "Apply as an Ambassador" button. Opens the Tally application form as a popup.
 *  Pass the same className as the neighbouring help / review buttons so they look alike. */
export function AmbassadorApplyButton({ className }: { className: string }) {
  return (
    <button
      type="button"
      data-tally-open={SAJUME_AMBASSADOR_FORM_ID}
      data-tally-layout="modal"
      data-tally-emoji-text="✨"
      data-tally-emoji-animation="wave"
      className={className}
    >
      ✨ Apply as an Ambassador
    </button>
  )
}
