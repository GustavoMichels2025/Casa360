import nodemailer from 'nodemailer'

function recoveryProvider() {
  if (process.env.CASA360_RESEND_API_KEY && process.env.CASA360_RESET_FROM) return 'resend'
  if (process.env.CASA360_GMAIL_USER && process.env.CASA360_GMAIL_APP_PASSWORD) return 'gmail'
  return null
}

export function recoveryEmailConfigured() {
  return Boolean(recoveryProvider())
}

export async function sendRecoveryEmail(email, token) {
  const link = new URL('https://casa360-pxdd.netlify.app/')
  link.hash = new URLSearchParams({redefinir:token}).toString()
  const subject = 'Redefinição de senha do Casa360'
  const text = 'Abra o link para criar uma nova senha no Casa360. Ele expira em 20 minutos.\n\n' +
    link.href + '\n\nSe você não solicitou a alteração, ignore este e-mail.'

  try {
    if (recoveryProvider() === 'gmail') {
      const user = process.env.CASA360_GMAIL_USER.trim()
      const transport = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 8000,
        auth: {user, pass: process.env.CASA360_GMAIL_APP_PASSWORD.replace(/\s/g,'')}
      })
      await transport.sendMail({from:{name:'Casa360',address:user},to:email,subject,text})
      return
    }

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.CASA360_RESEND_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({from:process.env.CASA360_RESET_FROM,to:[email],subject,text}),
      signal: AbortSignal.timeout(8000)
    })
    if (!response.ok) console.warn('Casa360: serviço de recuperação rejeitou o envio', response.status)
  } catch {
    console.warn('Casa360: falha no serviço de e-mail de recuperação')
  }
}
