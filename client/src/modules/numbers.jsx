// Grounding check (9 Dec 2026; numeric fact verification, see server/src/numberCheck.js): figures in an answer that the server could not find in the query results Prism
// got. They may be totals added up by hand, misread or made up, so the reader is asked to check them. The
// server decides what is listed (server/src/numberCheck.js); nothing is worked out here.
export default function NumbersBlock({ message }) {
  const numbers = message.extras?.numbers
  if (message.pending || !numbers?.unmatched?.length) return null
  const { unmatched, missing } = numbers
  const more = Math.max(0, (missing || unmatched.length) - unmatched.length)
  return (
    <details className="numcheck">
      <summary>
        <span className="numcheck-mark" aria-hidden="true">!</span>
        <span>
          {unmatched.length === 1 && !more
            ? <>Check <b>{unmatched[0].text}</b>: Prism could not find it in its query results.</>
            : <>Check {unmatched.length + more} figures: Prism could not find them in its query results.</>}
        </span>
      </summary>
      <ul>
        {unmatched.map((u) => <li key={u.text}><b>{u.text}</b> <span>in “{u.context}”</span></li>)}
        {more > 0 && <li>and {more} more</li>}
      </ul>
      <p>A figure like this may have been added up or worked out by Prism rather than read from the records. Check it before you use it.</p>
    </details>
  )
}
