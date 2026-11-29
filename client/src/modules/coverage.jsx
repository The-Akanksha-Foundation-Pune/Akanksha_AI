// The coverage strip (user request, 29 Nov 2026): a small bar under an answer showing how much of what was
// asked the figures cover, so a gap is visible without reading the caveats. The numbers are read from the
// database by the server's coverage module; nothing here is computed in the browser.
export function CoverageStrip({ coverage }) {
  if (!coverage || !(coverage.total > 0)) return null
  const { covered, total, unit, years, note } = coverage
  const pct = Math.max(0, Math.min(100, Math.round((covered / total) * 100)))
  const full = covered >= total
  return (
    <div className={`coverage ${full ? 'full' : 'part'}`} role="img" aria-label={`Covers ${covered} of ${total} ${unit}`}>
      <div className="coverage-line">
        <span className="coverage-text"><b>Covers {covered} of {total} {unit}</b>{years ? ` · ${years}` : ''}</span>
        <span className="coverage-bar"><i style={{ width: `${pct}%` }} /></span>
      </div>
      {note && <div className="coverage-note">{note}</div>}
      {!full && !note && <div className="coverage-note">The rest have no records for this, which is not the same as zero.</div>}
    </div>
  )
}

export default function CoverageBlock({ message }) {
  if (message.pending) return null
  return <CoverageStrip coverage={message.extras?.coverage} />
}
