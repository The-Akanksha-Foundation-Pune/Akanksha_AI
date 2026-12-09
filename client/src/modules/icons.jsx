// Small line icons for the buttons under an answer (user request, 9 Dec 2026: icons instead of worded buttons,
// to save room). Each carries the class `icon-<name>`, and App.css gives it the colour people know the app by
// (Word blue, Excel green, slides orange, PDF red; user request, 9 Dec 2026). Each button that uses one carries
// its name in `aria-label` and in `data-tip`, which App.css shows as a label on hover or keyboard focus.
const base = { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
const page = 'M5 2.5h6.5L15.5 6.5v11H5z M11.5 2.5v4h4'

const SHAPES = {
  // a page marked W
  word: <><path d={page} /><path d="M7.4 10l1.2 5 1.6-3.6 1.6 3.6 1.2-5" strokeWidth="1.3" /></>,
  // a sheet of cells
  excel: <><rect x="3" y="3.5" width="14" height="13" rx="1.5" /><path d="M3 8h14M3 12.2h14M8 3.5v13M12.5 3.5v13" /></>,
  // a screen on a stand, with a small bar chart on it
  slides: <><rect x="2.5" y="3.5" width="15" height="10" rx="1.2" /><path d="M10 13.5v3M7 17h6M7 10.5V9M10 10.5V6.8M13 10.5V8" /></>,
  // a page marked PDF
  pdf: <><path d={page} /><text x="10.2" y="14.6" textAnchor="middle" fontSize="5.4" fontWeight="700" fontFamily="inherit" fill="currentColor" stroke="none">PDF</text></>,
  // a browser window with a heading and a chart: the web page made from an answer
  page: <><rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M2.5 7h15M5 5.3h.01M7 5.3h.01M5.5 10h6M5.5 14v-1.5M8.5 14v-2.5M11.5 14v-1.8" /></>,
  // three linked dots: share with other people (the Share button in the chat header)
  share: <><circle cx="14.8" cy="4.6" r="2.2" /><circle cx="5.2" cy="10" r="2.2" /><circle cx="14.8" cy="15.4" r="2.2" /><path d="M7.2 9l5.6-3.3M7.2 11l5.6 3.3" /></>,
  // a cog: Settings (the gear in the header and beside the person's name). Drawn on a 24-unit grid, so scaled.
  gear: <g transform="scale(.8333)" strokeWidth="1.8"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></g>,
  // a push pin
  pin: <path d="M12.2 2.8l5 5-2.1.6-2.6 2.6.3 3.6-1.5 1.5-3.2-3.2-4.3 4.3M8.2 12.9L5 9.7l1.5-1.5 3.6.3 2.6-2.6z" />,
  pinned: <path d="M12.2 2.8l5 5-2.1.6-2.6 2.6.3 3.6-1.5 1.5L5 9.7l1.5-1.5 3.6.3 2.6-2.6zM8.2 12.9l-4.4 4.3" fill="currentColor" />,
}

export default function Icon({ name }) {
  return <svg {...base} className={`icon icon-${name}`}>{SHAPES[name]}</svg>
}
