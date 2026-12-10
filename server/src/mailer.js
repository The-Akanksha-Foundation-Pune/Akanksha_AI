// Sending email (user request, 10 Dec 2026: the nightly answer review emails a summary). SMTP through the
// .env keys SMTP_SERVER, SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD (a Google Workspace account with an app
// password); the mail is sent from SMTP_USERNAME as "Prism". Without those keys nothing is sent.
// Nothing else in Prism sends email: add a use only when the user asks for it.
import nodemailer from 'nodemailer';

let transport = null;
export function mailReady() {
  return Boolean(process.env.SMTP_SERVER && process.env.SMTP_USERNAME && process.env.SMTP_PASSWORD);
}
function getTransport() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 587);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_SERVER,
      port,
      secure: port === 465, // 587 starts plain and upgrades with STARTTLS
      requireTLS: port !== 465,
      auth: { user: process.env.SMTP_USERNAME, pass: process.env.SMTP_PASSWORD },
    });
  }
  return transport;
}

// Signs in to the mail server without sending anything. Throws when it cannot.
export async function verifyMail() {
  if (!mailReady()) throw new Error('SMTP_SERVER, SMTP_USERNAME and SMTP_PASSWORD are not all set');
  return getTransport().verify();
}

// Returns true when the mail server accepted the message, false when mail is not set up. Throws on a refusal.
export async function sendMail({ to, subject, text, html }) {
  if (!mailReady() || !to) return false;
  await getTransport().sendMail({ from: { name: 'Prism', address: process.env.SMTP_USERNAME }, to, subject, text, html });
  return true;
}
