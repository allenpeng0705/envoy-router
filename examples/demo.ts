import { createServer } from 'node:http'
import { gateway } from '../src/router.ts'

const provider = createServer((req,res) => {
  req.resume()
  res.end(JSON.stringify({choices:[{message:{
    role:'assistant',content:'Hello from the simulated local model!'
  }}]}))
})
provider.listen(0,'127.0.0.1',() => {
  const address = provider.address()
  if (!address || typeof address === 'string') throw Error('missing demo address')
  const url = 'http://127.0.0.1:'+address.port
  gateway(url,'demo').listen(Number(process.env.PORT ?? 8787),'127.0.0.1',() => {
    console.log('Demo ready. Run python examples/chat.py in a second terminal.')
  })
})
