export function recoveryEmailConfigured() {
  return Boolean(process.env.CASA360_RESEND_API_KEY && process.env.CASA360_RESET_FROM)
}

export async function sendRecoveryEmail(email, token) {
  const link = new URL('https://casa360-pxdd.netlify.app/')
  link.hash = new URLSearchParams({redefinir:token}).toString()
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.CASA360_RESEND_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: process.env.CASA360_RESET_FROM,
        to: [email],
        subject: 'Redefinição de senha do Casa360',
        text: 'Abra o link para criar uma nova senha no Casa360. Ele expira em 20 minutos.\n\n' +
          link.href + '\n\nSe você não solicitou a alteração, ignore este e-mail.'
      }),
      signal: AbortSignal.timeout(8000)
    })
    if (!response.ok) console.warn('Casa360: serviço de recuperação rejeitou o envio', response.status)
  } catch {
    console.warn('Casa360: falha no serviço de e-mail de recuperação')
  }
}
