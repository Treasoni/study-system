// Only attached to the bundled address form. No API is exposed to web pages.
const { ipcRenderer } = require('electron')
window.addEventListener('DOMContentLoaded', () => {
  const address = document.querySelector('input')
  const status = document.querySelector('#status')
  const submit = document.querySelector('button[type=submit]')
  document.querySelector('button[type=button]').onclick = () => window.close()
  window.addEventListener('keydown', event => { if (event.key === 'Escape') window.close() })
  document.querySelector('form').onsubmit = event => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = address.disabled = true
    status.className = ''
    status.textContent = '正在检查服务器和协议版本…'
    ipcRenderer.send('study:connect', address.value)
  }
  ipcRenderer.on('study:connection-error', (_event, message) => {
    submit.disabled = address.disabled = false
    status.className = 'error'
    status.textContent = message
    address.focus()
  })
})
