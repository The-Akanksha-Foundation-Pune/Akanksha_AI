// New-chat hand-off (user request, 8 Dec 2026): when Prism says a question belongs to records this chat does not
// open, the server's newchat module attaches the question and the database the rules name. This draws a button
// under the answer that opens a new chat on that database and asks the question there, so nobody retypes it.
// Once that chat has started the button is disabled for good (newChat.startedChatId, saved on the server).
export default function NewChatBlock({ message, onNewChat, busy }) {
  const s = message.extras?.newChat
  if (message.pending || !s?.question || !onNewChat) return null
  const started = !!s.startedChatId
  return (
    <div className={`newchat${started ? ' started' : ''}`}>
      <div className="newchat-text">
        <span className="newchat-label">{started ? 'Asked in a new chat' : 'Ask in a new chat'}</span>
        <span className="newchat-question">“{s.question}”</span>
      </div>
      <button
        type="button"
        className="action-btn primary"
        disabled={busy || started}
        title={started ? 'A new chat was already started with this question' : undefined}
        onClick={() => onNewChat(message.id, s.question, s.database)}
      >
        {started ? 'Chat started ✓' : 'New chat →'}
      </button>
    </div>
  )
}
