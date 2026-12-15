import { useEffect, useState } from 'react'

// "What can I ask?": the guide for people who use Prism (user request, 24 Nov 2026). Written for staff who
// are not technical: it names topics and the things recorded about them, never tables, columns or SQL.
// The topics, points and example questions come from the server (`GET /api/modules/guide/topics`, text in
// `server/src/modules/guide/topics.js`), which sends only what the tables this person has access to can answer
// (user request, 15 Dec 2026), so nobody is told about data they cannot reach. Each example is a button that
// asks that question.
const TIPS = [
  ['Say which school, grade and year', 'Without these, Prism has to guess or ask. "Grade 5 at one school in 2026-27" gets a sharper answer than "our students".'],
  ['Say what to measure', 'Average percentage, number of students, change from last year, the top ten. Name the measure you would put in your report.'],
  ['Ask one thing, then follow up', 'Start simple and build on it: "now only girls", "compare with last year", "show it as a table". Prism remembers the conversation.'],
  ['Answer its questions', 'When Prism offers you choices before answering, it is checking which year or measure you mean. Picking one takes a second and avoids a wrong answer.'],
  ['Check how it worked it out', 'Ask "how did you calculate this?" and it will explain in plain words. For anything important, check one figure you already know.'],
  ['Tell it when it is right or wrong', 'The thumbs under each answer teach Prism which answers were good, so it improves for everyone.'],
]

const LIMITS = [
  'It only answers from Akanksha\'s own records. It will say so if you ask about something else, such as general knowledge, news, or help writing a letter.',
  'It cannot add, change or delete anything. It only reads.',
  'It cannot tell you about things nobody recorded. If a school did not enter its data, Prism cannot see it.',
  'It is as up to date as the system the data comes from. Something entered today may not show until that system is next refreshed.',
  'It shows only the data you have been given access to. The topics on this page are the ones you can ask about; if something you need is missing, ask a Prism admin.',
  'Your questions and Prism\'s answers are saved. The people who run Prism can read them, to check answers and to improve it. Messages you send to a colleague in the chat bubble are not part of this.',
  'It can make mistakes, most often by misunderstanding the question. Treat a surprising number as a reason to ask again, not as a fact.',
]

export default function Guide({ onAsk, onClose, onWatchFilm }) {
  const [topics, setTopics] = useState(null) // null = loading
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    fetch('/api/modules/guide/topics')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { if (live) setTopics(d.topics || []) })
      .catch(() => { if (live) { setTopics([]); setFailed(true) } })
    return () => { live = false }
  }, [])
  const loading = topics === null
  const list = topics || []
  const jump = (id) => document.getElementById(`guide-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="guide-page">
      <div className="guide-head">
        <div>
          <h1>What can I ask?</h1>
          <p className="guide-lead">Prism answers questions from Akanksha's own records. Ask in your own words, the way you would ask a colleague who knows the data. Below is what you can ask about with the data you have access to, with questions you can try by clicking them.</p>
        </div>
        <div className="guide-head-actions">
          {onWatchFilm && <button type="button" className="action-btn" onClick={onWatchFilm}>Watch the Prism film</button>}
          <button type="button" className="action-btn" onClick={onClose}>Back to chat</button>
        </div>
      </div>

      <nav className="guide-jump" aria-label="Topics">
        {list.map((t) => <button key={t.id} type="button" className="guide-chip" onClick={() => jump(t.id)}>{t.title}</button>)}
        <button type="button" className="guide-chip" onClick={() => jump('tips')}>Asking well</button>
        <button type="button" className="guide-chip" onClick={() => jump('limits')}>What Prism cannot do</button>
      </nav>

      {loading && <p className="guide-about" role="status">Checking what you have access to…</p>}
      {failed && <p className="guide-about" role="alert">The list of topics could not be loaded. Refresh the page to try again; you can still ask your question in the chat.</p>}
      {!loading && !failed && !list.length && (
        <section className="guide-card wide">
          <h2>No data yet</h2>
          <p className="guide-about">You have not been given access to any of Akanksha's records in Prism yet. Ask a Prism admin to give you access to the data you need.</p>
        </section>
      )}

      <div className="guide-grid">
        {list.map((t) => (
          <section key={t.id} id={`guide-${t.id}`} className="guide-card">
            <h2>{t.title}</h2>
            <p className="guide-about">{t.about}</p>
            <h3>You can ask about</h3>
            <ul>{t.points.map((p) => <li key={p}>{p}</li>)}</ul>
            {t.examples.length > 0 && <>
              <h3>Try asking</h3>
              <div className="guide-examples">
                {t.examples.map((q) => <button key={q} type="button" className="guide-example" onClick={() => onAsk(q)}>{q}</button>)}
              </div>
            </>}
          </section>
        ))}
      </div>

      <section id="guide-tips" className="guide-card wide">
        <h2>How to get a good answer</h2>
        <div className="guide-tips">
          {TIPS.map(([title, text]) => <div key={title}><strong>{title}</strong><p>{text}</p></div>)}
        </div>
      </section>

      <section id="guide-limits" className="guide-card wide">
        <h2>What Prism cannot do</h2>
        <ul>{LIMITS.map((l) => <li key={l}>{l}</li>)}</ul>
        <p className="guide-about">If you need something that is not listed here, ask anyway. Prism will tell you plainly when it does not have the data.</p>
      </section>
    </div>
  )
}
