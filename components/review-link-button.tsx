export const SAJUME_REVIEW_FORM_URL = 'https://tally.so/r/GxoakQ'

/** "Submit the review" link. Pass the same className as the neighbouring help button so they look alike. */
export function ReviewLinkButton({ className }: { className: string }) {
  return (
    <a href={SAJUME_REVIEW_FORM_URL} target="_blank" rel="noopener noreferrer" className={className}>
      💌 Submit the review
    </a>
  )
}
