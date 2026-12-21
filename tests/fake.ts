import { createServer, type Server } from 'node:http'
import { once } from 'node:events'

export async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('missing address')
  return 'http://127.0.0.1:' + addr.port
}

export async function fake(replies: (string | number)[]) {
  const requests: {path?: string, token?: string, body: unknown}[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    requests.push({path: req.url, token: req.headers.authorization, body: JSON.parse(raw)})
    const reply = replies.shift() ?? 500
    if (typeof reply === 'number') res.writeHead(reply).end()
    else res.end(JSON.stringify({choices:[{message:{role:'assistant',content:reply}}]}))
  })
  const url = await listen(server)
  return {url, requests, close: () => {server.close(); server.closeAllConnections()}}
}

export const payload = {model:'auto', messages:[{role:'user',content:'Say hello'}]}
export function post(url:string, data:unknown = payload) {
  return fetch(url + '/v1/chat/completions', {
    method:'POST', headers:{'content-type':'application/json', authorization:'Bearer sentinel'},
    body: JSON.stringify(data)
  })
}
