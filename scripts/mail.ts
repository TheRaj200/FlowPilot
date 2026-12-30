import { brevoMailer, MailError } from '../apps/api/src/mail/brevo.ts'

const mailer = brevoMailer(process.env, process.env.APP_ORIGIN || 'http://127.0.0.1:5173')
if (!mailer.verifyMail) {
  console.error('Set BREVO_SENDER_EMAIL and either both SMTP credentials or BREVO_API_KEY in .env.')
  process.exitCode = 1
} else {
  try {
    await mailer.verifyMail()
    console.info(`Brevo ${mailer.channel} check passed. No email was sent.`)
  } catch (error) {
    console.error(error instanceof MailError ? error.message : 'Brevo check failed.')
    process.exitCode = 1
  }
}
