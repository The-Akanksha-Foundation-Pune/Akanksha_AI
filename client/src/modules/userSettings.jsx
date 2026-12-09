// Settings for the person using Prism (user request, 9 Dec 2026: "most of the things should be in the settings
// gear for the user, e.g. preferences, groups, create group and many more that we have built for the users").
// One page behind the gear, laid out like the Admin page (a side menu and one section at a time), holding what
// a person sets for themselves: how Prism answers them, the theme, their groups, and their own account.
// Admin > Settings (settings.jsx) is a different thing: the switches for the whole app.
//
// App.jsx owns which section is open (`tab`), so other pages can open a section directly: the Team board's
// "Manage groups" button opens Groups.
import { Avatar, quotaLabel } from './auth.jsx'
import PreferencesForm from './preferences.jsx'
import { ThemeChoice } from './theme.jsx'
import GroupsManager from './groups.jsx'

const TABS = [
  { id: 'preferences', label: 'Preferences', about: 'How Prism answers you. It reads these with every question you ask, and nobody else sees them.' },
  { id: 'appearance', label: 'Appearance', about: 'How Prism looks in this browser.' },
  { id: 'groups', label: 'Groups', about: 'A group is a set of colleagues you choose. You can share an answer or a whole chat with one group instead of everyone, and chat with the group from the Chat bubble. A group never lets anyone see data they do not already have access to.' },
  { id: 'account', label: 'Your account', about: 'Who you are signed in as, and what you have left to use.' },
]

function Card({ title, note, children }) {
  return <section className="admin-card"><h2>{title}</h2>{note && <p className="note">{note}</p>}{children}</section>
}

function Account({ user, quota, credits, onWatchFilm, onLogout }) {
  const role = user.isSuperAdmin ? 'super admin' : user.role
  return (
    <div className="admin-grid">
      <Card title="Signed in as">
        <div className="account-who">
          <Avatar user={user} />
          <span className="account-who-text"><strong>{user.name || user.email}</strong><span>{user.email}</span></span>
          <span className={`role-pill ${user.role}`}>{role}</span>
        </div>
        <div><button type="button" className="action-btn" onClick={onLogout}>Sign out</button></div>
      </Card>
      <Card title="What you have left" note="Each question you ask counts as one prompt. Credit is what your questions cost to answer.">
        <dl className="account-list">
          <div><dt>Prompts</dt><dd>{quota ? quotaLabel(quota) : 'No limit on your account'}</dd></div>
          <div><dt>Credit</dt><dd>{credits ? (credits.balance <= 0 ? 'Credits over' : `$${credits.balance.toFixed(2)} left of $${credits.granted.toFixed(2)}`) : 'No credit limit on your account'}</dd></div>
        </dl>
      </Card>
      {onWatchFilm && (
        <Card title="The Prism film" note="The short film that introduces Prism.">
          <div><button type="button" className="action-btn" onClick={onWatchFilm}>Watch the Prism film</button></div>
        </Card>
      )}
    </div>
  )
}

export default function UserSettings({ user, tab, onTab, quota, credits, databases, onWatchFilm, onLogout }) {
  const current = TABS.find((t) => t.id === tab) || TABS[0]
  return (
    <div className="admin-page settings-page">
      <nav className="admin-nav" aria-label="Settings sections">
        <div className="admin-nav-title">Settings</div>
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`admin-nav-btn ${t.id === current.id ? 'on' : ''}`} aria-current={t.id === current.id ? 'page' : undefined} onClick={() => onTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <div className="admin-main" key={current.id}>
        <div className="admin-head">
          <div>
            <h1>{current.label}</h1>
            <p className="admin-about">{current.about}</p>
          </div>
        </div>
        {current.id === 'preferences' && <Card title="Your preferences"><PreferencesForm databases={databases} /></Card>}
        {current.id === 'appearance' && <Card title="Theme" note="Kept in this browser only. The switch at the top of every page changes the same thing."><ThemeChoice /></Card>}
        {current.id === 'groups' && <GroupsManager me={user.id} plain />}
        {current.id === 'account' && <Account user={user} quota={quota} credits={credits} onWatchFilm={onWatchFilm} onLogout={onLogout} />}
      </div>
    </div>
  )
}
